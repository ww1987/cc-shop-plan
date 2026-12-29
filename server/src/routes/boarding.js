const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');
const B = require('../services/boarding');
const C = require('../services/boardingChange');
const R = require('../services/boardingReview');
const D = require('../services/dailyReport');
const { notify } = require('../services/notification');

const router = createRouter();
router.use(authRequired);

const MAX_CONTACT_NAME = 30;
const MAX_CONTACT_PHONE = 20;
const MAX_NOTES = 200;
const MAX_SERVICE_ITEMS = 20;

function normalizeId(value, field) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${field}不合法`);
  return id;
}

function normalizeOptionalText(value, field, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new HttpError(400, `${field}必须是字符串`);
  const text = value.trim();
  if (text.length > max) throw new HttpError(400, `${field}不能超过 ${max} 个字符`);
  return text;
}

function normalizePhone(value) {
  const phone = normalizeOptionalText(value, '联系电话', MAX_CONTACT_PHONE);
  if (phone && !/^1[3-9]\d{9}$/.test(phone)) throw new HttpError(400, '联系电话格式不正确');
  return phone;
}

// 创建预约时严格校验日期（AC-B-02），可订校验接口另行返回软失败原因
function validateStayDates(checkInRaw, checkOutRaw) {
  const checkIn = B.normalizeDate(checkInRaw, '入住日期');
  const checkOut = B.normalizeDate(checkOutRaw, '离店日期');
  const today = B.shanghaiToday();
  if (checkIn < today) throw new HttpError(400, '入住日期不能早于今天');
  if (checkOut <= checkIn) throw new HttpError(400, '离店日期必须晚于入住日期');
  const nights = B.diffDays(checkIn, checkOut);
  if (nights > B.MAX_NIGHTS) throw new HttpError(400, `单次预约最多 ${B.MAX_NIGHTS} 晚`);
  if (B.diffDays(today, checkOut) > B.MAX_ADVANCE_DAYS) {
    throw new HttpError(400, `离店日期超出最大可预约范围（${B.MAX_ADVANCE_DAYS} 天内）`);
  }
  return { checkIn, checkOut, nights };
}

async function loadRoomType(id, tx = db) {
  const roomType = await tx.get(
    `SELECT rt.*, s.name AS store_name, s.status AS store_status
     FROM boarding_room_types rt JOIN stores s ON s.id = rt.store_id
     WHERE rt.id = ?`,
    [id]
  );
  if (!roomType) throw new HttpError(404, '房型不存在');
  return roomType;
}

async function loadOwnPet(petId, userId, tx = db) {
  const pet = await tx.get('SELECT * FROM pets WHERE id = ? AND user_id = ?', [petId, userId]);
  if (!pet) throw new HttpError(404, '宠物不存在');
  return pet;
}

/**
 * 房态与准入评估：预约创建与可订校验共用，保证「校验说可订 -> 创建不因规则失败」。
 * 返回逐晚价格（缺行时用房型默认价展示）与阻断原因列表。
 */
async function evaluateStay({ roomType, checkIn, checkOut, pet }, tx = db) {
  const reasons = [];
  const nightly = [];

  if (roomType.status !== 'active' || roomType.store_status !== 'active') {
    reasons.push({ code: 'ROOM_TYPE_UNAVAILABLE', message: '该房型当前不可预约' });
  }
  if (pet && roomType.pet_species !== 'all' && roomType.pet_species !== pet.species) {
    reasons.push({ code: 'PET_SPECIES_MISMATCH', message: '该房型不适用于所选宠物的物种' });
  }
  if (pet && pet.vaccinated_until < checkOut) {
    reasons.push({
      code: 'PET_VACCINE_EXPIRED',
      message: `疫苗有效期需覆盖整个寄养期间（离店日 ${checkOut}）`,
    });
  }

  for (const date of B.enumerateStayDates(checkIn, checkOut)) {
    const row = await tx.get(
      'SELECT total_count, available_count, price_cents FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?',
      [roomType.id, date]
    );
    if (!row) {
      reasons.push({ code: 'DATE_NOT_OPENED', message: `所选日期未开放预约（${date}）` });
      nightly.push({ date, price_cents: roomType.daily_price_cents });
      continue;
    }
    if (row.available_count < 1) {
      reasons.push({ code: 'DATE_SOLD_OUT', message: `所选日期已满（${date}），请调整日期或房型` });
    }
    nightly.push({ date, price_cents: row.price_cents });
  }

  const roomTotalCents = nightly.reduce((sum, item) => sum + item.price_cents, 0);
  return {
    nightly,
    roomTotalCents,
    depositCents: B.calcDepositCents(roomTotalCents),
    reasons,
  };
}

function genBookingNo() {
  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join('');
  return `BO${stamp}${pad(Math.floor(Math.random() * 1e6), 6)}`;
}

// 预约号唯一约束，极小概率冲突时重试
async function insertBooking(tx, values) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const info = await tx.run(
        `INSERT INTO boarding_bookings
           (booking_no, user_id, pet_id, store_id, room_type_id, store_name, room_type_name,
            pet_name, pet_species, check_in_date, check_out_date, nights, nightly_price_snapshot,
            room_total_cents, services_total_cents, deposit_rate, deposit_cents,
            contact_name, contact_phone, notes, status, pay_deadline_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment',
                 DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE))`,
        [genBookingNo(), ...values, B.PAYMENT_WINDOW_MINUTES]
      );
      return info.insertId;
    } catch (e) {
      if (!db.isDuplicate(e)) throw e;
      if (!String(e.key || '').includes('booking_no')) throw e;
    }
  }
  throw new HttpError(500, '预约号生成失败，请稍后重试');
}

// ---------- 附加服务（B-19） ----------
// 入参 [{ serviceId, quantity }]；同一服务重复提交时按数量合并（仅 per_unit 使用 quantity）
function normalizeServiceSelection(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, '附加服务必须是数组');
  if (value.length > MAX_SERVICE_ITEMS) {
    throw new HttpError(400, `附加服务最多选择 ${MAX_SERVICE_ITEMS} 项`);
  }
  const grouped = new Map();
  for (const item of value) {
    const serviceId = normalizeId(item?.serviceId ?? item?.id, '服务 ID');
    const rawQuantity = item?.quantity;
    const quantity =
      rawQuantity === undefined || rawQuantity === null || rawQuantity === ''
        ? undefined
        : Number(rawQuantity);
    if (grouped.has(serviceId)) {
      const previous = grouped.get(serviceId);
      if (quantity !== undefined) {
        previous.quantity = (previous.quantity === undefined ? 1 : previous.quantity) + quantity;
      }
    } else {
      grouped.set(serviceId, { serviceId, quantity });
    }
  }
  return [...grouped.values()];
}

// 事务内校验服务并按计价方式计算数量与金额
async function resolveServices(rawServices, { nights, pet, tx }) {
  const items = [];
  for (const raw of rawServices) {
    const service = await tx.get('SELECT * FROM boarding_services WHERE id = ?', [raw.serviceId]);
    if (!service || service.status !== 'active') {
      throw new HttpError(400, '附加服务不可用');
    }
    if (service.pet_species !== 'all' && service.pet_species !== pet.species) {
      throw new HttpError(400, '该服务不适用于所选宠物');
    }
    let quantity;
    if (service.pricing_type === 'per_night') {
      quantity = nights;
    } else if (service.pricing_type === 'per_stay') {
      quantity = 1;
    } else {
      quantity = raw.quantity === undefined ? 1 : raw.quantity;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        throw new HttpError(400, '服务数量必须是 1 到 10 之间的整数');
      }
    }
    items.push({
      service,
      quantity,
      amountCents: service.price_cents * quantity,
    });
  }
  return {
    items,
    totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
  };
}

async function insertServiceItems(tx, bookingId, items) {
  for (const item of items) {
    await tx.run(
      `INSERT INTO boarding_order_items
         (booking_id, service_id, service_name, pricing_type, unit_price_cents, quantity, amount_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        bookingId,
        item.service.id,
        item.service.name,
        item.service.pricing_type,
        item.service.price_cents,
        item.quantity,
        item.amountCents,
      ]
    );
  }
}

async function serializeUserDetail(booking) {
  return {
    ...B.serializeBooking(booking),
    services: await B.listBookingServices(booking.id),
    daily_reports: await D.listReports(booking.id),
    // B-20/B-21：改签记录与本人评价（可为 null，包含自己被隐藏的评价）
    changes: await C.listChanges(booking.id),
    review: await R.findReviewByBooking(booking.id),
  };
}

// ---------- 附加服务目录 ----------
router.get('/services', async (req, res) => {
  const { species } = req.query;
  if (species !== undefined && species !== '' && !['dog', 'cat', 'other'].includes(species)) {
    throw new HttpError(400, '适用物种取值不合法，可选：dog / cat / other');
  }
  const params = [];
  let sql = "SELECT * FROM boarding_services WHERE status = 'active'";
  if (species) {
    sql += " AND pet_species IN ('all', ?)";
    params.push(species);
  }
  sql += ' ORDER BY id';
  const list = await db.all(sql, params);
  res.json({ code: 0, data: list });
});

// ---------- 可订校验 ----------
router.get('/availability', async (req, res) => {
  const roomTypeId = normalizeId(req.query.roomTypeId, '房型 ID');
  const petId = normalizeId(req.query.petId, '宠物 ID');
  if (!req.query.checkIn || !req.query.checkOut) {
    throw new HttpError(400, '入住日期与离店日期不能为空');
  }
  const checkIn = B.normalizeDate(req.query.checkIn, '入住日期');
  const checkOut = B.normalizeDate(req.query.checkOut, '离店日期');

  const roomType = await loadRoomType(roomTypeId);
  const pet = await loadOwnPet(petId, req.user.id);

  const reasons = [];
  const today = B.shanghaiToday();
  const nights = B.diffDays(checkIn, checkOut);
  if (checkIn < today) reasons.push({ code: 'DATE_IN_PAST', message: '入住日期不能早于今天' });
  if (nights <= 0) reasons.push({ code: 'DATE_RANGE_INVALID', message: '离店日期必须晚于入住日期' });
  if (nights > B.MAX_NIGHTS) {
    reasons.push({ code: 'DATE_TOO_LONG', message: `单次预约最多 ${B.MAX_NIGHTS} 晚` });
  }
  if (B.diffDays(today, checkOut) > B.MAX_ADVANCE_DAYS) {
    reasons.push({
      code: 'DATE_OUT_OF_WINDOW',
      message: `离店日期超出最大可预约范围（${B.MAX_ADVANCE_DAYS} 天内）`,
    });
  }

  // 日期本身不成立时不再查房态，避免出现误导性的「已满」
  if (nights <= 0) {
    return res.json({
      code: 0,
      data: {
        bookable: false,
        room_type_id: roomType.id,
        check_in_date: checkIn,
        check_out_date: checkOut,
        nights: Math.max(0, nights),
        nightly: [],
        room_total_cents: 0,
        deposit_rate: B.DEPOSIT_RATE,
        deposit_cents: 0,
        pet: { id: pet.id, name: pet.name, species: pet.species, vaccinated_until: pet.vaccinated_until },
        reasons,
      },
    });
  }

  const evaluation = await evaluateStay({ roomType, checkIn, checkOut, pet });
  reasons.push(...evaluation.reasons);

  res.json({
    code: 0,
    data: {
      bookable: reasons.length === 0,
      room_type_id: roomType.id,
      room_type_name: roomType.name,
      store_id: roomType.store_id,
      store_name: roomType.store_name,
      check_in_date: checkIn,
      check_out_date: checkOut,
      nights,
      nightly: evaluation.nightly,
      room_total_cents: evaluation.roomTotalCents,
      deposit_rate: B.DEPOSIT_RATE,
      deposit_cents: evaluation.depositCents,
      pet: { id: pet.id, name: pet.name, species: pet.species, vaccinated_until: pet.vaccinated_until },
      reasons,
    },
  });
});

// ---------- 创建预约 ----------
router.post('/bookings', async (req, res) => {
  const body = req.body || {};
  const roomTypeId = normalizeId(body.roomTypeId, '房型 ID');
  const petId = normalizeId(body.petId, '宠物 ID');
  const { checkIn, checkOut, nights } = validateStayDates(body.checkInDate, body.checkOutDate);
  const contactName = normalizeOptionalText(body.contactName, '联系人', MAX_CONTACT_NAME);
  const contactPhone = normalizePhone(body.contactPhone);
  const notes = normalizeOptionalText(body.notes, '备注', MAX_NOTES);
  const rawServices = normalizeServiceSelection(body.services);

  const bookingId = await db.withTransaction(async (tx) => {
    await B.expirePendingBookings(tx);

    // S2S3-D4：先对门店行加共享锁，与门店停用的 FOR UPDATE 串行。
    // 停用已提交时这里会读到最新 status（锁读不做快照），从而 400；
    // 预约先持锁时停用会等待，随后守卫看到本单并 409。
    const roomTypeRef = await tx.get('SELECT store_id FROM boarding_room_types WHERE id = ?', [
      roomTypeId,
    ]);
    if (!roomTypeRef) throw new HttpError(404, '房型不存在');
    const store = await tx.get('SELECT id, status FROM stores WHERE id = ? FOR SHARE', [
      roomTypeRef.store_id,
    ]);
    if (!store) throw new HttpError(404, '房型不存在');

    const roomType = await loadRoomType(roomTypeId, tx);
    if (roomType.status !== 'active' || store.status !== 'active') {
      throw new HttpError(400, '该房型当前不可预约');
    }
    const pet = await loadOwnPet(petId, req.user.id, tx);
    if (roomType.pet_species !== 'all' && roomType.pet_species !== pet.species) {
      throw new HttpError(400, '该房型不适用于所选宠物的物种');
    }
    if (pet.vaccinated_until < checkOut) {
      throw new HttpError(400, `疫苗有效期需覆盖整个寄养期间（离店日 ${checkOut}）`);
    }

    // 事务内逐晚条件扣减：禁止先查后扣，affectedRows 为 0 即视为该晚已满（AC-B-01）
    const nightly = [];
    for (const date of B.enumerateStayDates(checkIn, checkOut)) {
      const row = await tx.get(
        'SELECT price_cents FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?',
        [roomType.id, date]
      );
      if (!row) throw new HttpError(400, `所选日期未开放预约（${date}）`);
      const info = await tx.run(
        `UPDATE boarding_inventory SET available_count = available_count - 1
         WHERE room_type_id = ? AND stay_date = ? AND available_count >= 1`,
        [roomType.id, date]
      );
      if (!info.affectedRows) {
        throw new HttpError(400, `所选日期已满（${date}），请调整日期或房型`);
      }
      nightly.push({ date, price_cents: row.price_cents });
    }

    const roomTotalCents = nightly.reduce((sum, item) => sum + item.price_cents, 0);
    const resolved = await resolveServices(rawServices, { nights, pet, tx });
    const servicesTotalCents = resolved.totalCents;
    // D-19：定金基数 = 房费 + 附加服务合计
    const depositCents = B.calcDepositCents(roomTotalCents + servicesTotalCents);

    const bookingId = await insertBooking(tx, [
      req.user.id,
      pet.id,
      roomType.store_id,
      roomType.id,
      roomType.store_name,
      roomType.name,
      pet.name,
      pet.species,
      checkIn,
      checkOut,
      nights,
      JSON.stringify(nightly),
      roomTotalCents,
      servicesTotalCents,
      B.DEPOSIT_RATE,
      depositCents,
      contactName,
      contactPhone,
      notes,
    ]);
    await insertServiceItems(tx, bookingId, resolved.items);
    return bookingId;
  });

  res.json({ code: 0, data: await serializeUserDetail(await B.getBooking(bookingId)) });
});

// ---------- 我的预约列表 ----------
router.get('/bookings', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(50, Math.max(1, parseInt(req.query.pageSize, 10) || 10));

  await B.expirePendingBookings();

  const where = ['user_id = ?'];
  const params = [req.user.id];
  const { status } = req.query;
  if (status !== undefined && status !== '') {
    if (!B.BOOKING_STATUSES.includes(status)) throw new HttpError(400, '未知的预约状态');
    where.push('status = ?');
    params.push(status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM boarding_bookings ${whereSql}`, params);
  const list = (
    await db.all(`SELECT * FROM boarding_bookings ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, [
      ...params,
      pageSize,
      (page - 1) * pageSize,
    ])
  ).map((booking) => {
    const data = B.serializeBooking(booking, { withNights: false });
    delete data.notes;
    return data;
  });

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

// ---------- 预约详情 ----------
router.get('/bookings/:id', async (req, res) => {
  await B.expirePendingBookings();
  const booking = await B.getBooking(req.params.id, req.user.id);
  if (!booking) return res.status(404).json({ code: 404, message: '预约不存在' });
  res.json({ code: 0, data: await serializeUserDetail(booking) });
});

// ---------- 日报查看（仅本人预约） ----------
router.get('/bookings/:id/daily-reports', async (req, res) => {
  const booking = await db.get('SELECT id FROM boarding_bookings WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id,
  ]);
  if (!booking) return res.status(404).json({ code: 404, message: '预约不存在' });
  res.json({ code: 0, data: { list: await D.listReports(booking.id) } });
});

// ---------- 支付定金 ----------
router.post('/bookings/:id/pay', async (req, res) => {
  await B.expirePendingBookings();

  const result = await db.withTransaction(async (tx) => {
    const booking = await B.getBooking(req.params.id, req.user.id, tx);
    if (!booking) throw new HttpError(404, '预约不存在');
    if (booking.status === 'confirmed') throw new HttpError(400, '定金已支付，请勿重复支付');
    if (booking.status === 'cancelled') {
      // AC-B-07：区分「支付超时被系统取消」与「用户主动取消」
      if (booking.cancel_reason === '支付超时自动取消') {
        throw new HttpError(400, '支付已超时，预约已取消');
      }
      throw new HttpError(400, '预约已取消，无法支付');
    }
    if (booking.status !== 'pending_payment') {
      throw new HttpError(400, '当前预约状态不可支付');
    }

    // 兜住「读取后瞬间到期」的竞态：事务内取消并释放房态，提交后再返回 400
    const nowUtc = new Date().toISOString().slice(0, 19).replace('T', ' ');
    if (booking.pay_deadline_at <= nowUtc) {
      await tx.run(
        `UPDATE boarding_bookings
         SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(), cancel_reason = ?,
             refund_rate = 0, refund_cents = 0, updated_at = UTC_TIMESTAMP()
         WHERE id = ? AND status = 'pending_payment'`,
        ['支付超时自动取消', booking.id]
      );
      await B.releaseBookingInventory(booking, tx);
      return { expired: true, id: booking.id };
    }

    const info = await tx.run(
      `UPDATE boarding_bookings
       SET status = 'confirmed', paid_cents = deposit_cents, paid_at = UTC_TIMESTAMP(),
           updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'pending_payment'`,
      [booking.id]
    );
    if (!info.affectedRows) throw new HttpError(409, '预约状态已被其他操作变更，请刷新后重试');
    // B-16：定金支付成功通知（同事务写入，幂等键防重复支付产生多条）
    await notify(tx, {
      userId: booking.user_id,
      type: 'booking_confirmed',
      title: '预约已确认',
      body: `预约 ${booking.booking_no} 已确认：${booking.store_name} ${booking.room_type_name}，${booking.check_in_date} 至 ${booking.check_out_date}，已支付定金 ¥${B.toYuan(booking.deposit_cents).toFixed(2)}。`,
      refType: 'boarding_booking',
      refId: booking.id,
      dedupeKey: `booking:${booking.id}:confirmed`,
    });
    return { expired: false, id: booking.id };
  });

  if (result.expired) throw new HttpError(400, '支付已超时，预约已取消');
  res.json({ code: 0, data: B.serializeBooking(await B.getBooking(result.id)) });
});

// ---------- 取消前退款预览 ----------
router.get('/bookings/:id/cancel-quote', async (req, res) => {
  await B.expirePendingBookings();
  const booking = await B.getBooking(req.params.id, req.user.id);
  if (!booking) return res.status(404).json({ code: 404, message: '预约不存在' });
  res.json({ code: 0, data: B.computeCancelQuote(booking) });
});

// ---------- 取消预约 ----------
router.post('/bookings/:id/cancel', async (req, res) => {
  await B.expirePendingBookings();
  const reason = normalizeOptionalText(req.body?.reason, '取消原因', MAX_NOTES);

  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await B.getBooking(req.params.id, req.user.id, tx);
    if (!booking) throw new HttpError(404, '预约不存在');
    if (booking.status === 'cancelled') throw new HttpError(400, '预约已取消，请勿重复操作');
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new HttpError(400, '当前预约状态不可取消');
    }

    const quote = B.computeCancelQuote(booking);
    const info = await tx.run(
      `UPDATE boarding_bookings
       SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(), cancel_reason = ?,
           refund_rate = ?, refund_cents = ?, updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = ?`,
      [reason || quote.tier_label, quote.refund_rate, quote.refund_cents, booking.id, booking.status]
    );
    if (!info.affectedRows) throw new HttpError(409, '预约状态已被其他操作变更，请刷新后重试');

    await B.releaseBookingInventory(booking, tx);
    // B-16：用户取消通知（refund_cents 为 0 时文案不提退款）
    const refundText =
      quote.refund_cents > 0
        ? `将退还定金 ¥${B.toYuan(quote.refund_cents).toFixed(2)}。`
        : '本次取消不产生退款。';
    await notify(tx, {
      userId: booking.user_id,
      type: 'booking_cancelled',
      title: '预约已取消',
      body: `预约 ${booking.booking_no}（${booking.store_name}，${booking.check_in_date} 至 ${booking.check_out_date}）已取消，${refundText}`,
      refType: 'boarding_booking',
      refId: booking.id,
      dedupeKey: `booking:${booking.id}:cancelled`,
    });
    return booking.id;
  });

  res.json({ code: 0, data: B.serializeBooking(await B.getBooking(bookingId)) });
});

// ---------- 改签报价（B-20，契约 §8.2）：只读，不占用房态 ----------
router.get('/bookings/:id/change-quote', async (req, res) => {
  await B.expirePendingBookings();
  const booking = await B.getBooking(req.params.id, req.user.id);
  if (!booking) return res.status(404).json({ code: 404, message: '预约不存在' });
  const quote = await C.quoteChange(booking, req.query || {});
  res.json({ code: 0, data: quote });
});

// ---------- 提交改签（契约 §8.3）：差价 > 0 建待补差单；≤ 0 同事务直接生效 ----------
router.post('/bookings/:id/change', async (req, res) => {
  await B.expirePendingBookings();
  const body = req.body || {};

  const result = await db.withTransaction(async (tx) => {
    const booking = await B.getBooking(req.params.id, req.user.id, tx);
    if (!booking) throw new HttpError(404, '预约不存在');
    return C.submitChange(booking, body, { createdBy: req.user.id }, tx);
  });

  res.json({ code: 0, data: result });
});

// ---------- 补差支付（契约 §8.4）：成功后同一事务切换占用并置 applied ----------
router.post('/bookings/:id/changes/:changeId/pay', async (req, res) => {
  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await B.getBooking(req.params.id, req.user.id, tx);
    if (!booking) throw new HttpError(404, '预约不存在');
    return C.payChange(booking, C.normalizeId(req.params.changeId, '改签单 ID'), tx);
  });

  res.json({ code: 0, data: await serializeUserDetail(await B.getBooking(bookingId)) });
});

// ---------- 取消待补差单（契约 §8.4）：不改房态与预约 ----------
router.post('/bookings/:id/changes/:changeId/cancel', async (req, res) => {
  const result = await db.withTransaction(async (tx) => {
    const booking = await B.getBooking(req.params.id, req.user.id, tx);
    if (!booking) throw new HttpError(404, '预约不存在');
    return C.cancelChange(booking, C.normalizeId(req.params.changeId, '改签单 ID'), tx);
  });

  res.json({ code: 0, data: result });
});

// ---------- 离店评价（B-21，契约 §9）：仅本人 completed 预约，一单一评、不可修改 ----------
router.post('/bookings/:id/review', async (req, res) => {
  const body = req.body || {};
  const review = await db.withTransaction(async (tx) => {
    const booking = await B.getBooking(req.params.id, req.user.id, tx);
    if (!booking) throw new HttpError(404, '预约不存在');
    return R.createReview(booking, body, tx);
  });

  res.json({ code: 0, data: review });
});

module.exports = router;
