const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');
const B = require('../services/boarding');

const router = createRouter();
router.use(authRequired);

const MAX_CONTACT_NAME = 30;
const MAX_CONTACT_PHONE = 20;
const MAX_NOTES = 200;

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
            room_total_cents, deposit_rate, deposit_cents, contact_name, contact_phone, notes,
            status, pay_deadline_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment',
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
    const depositCents = B.calcDepositCents(roomTotalCents);

    return insertBooking(tx, [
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
      B.DEPOSIT_RATE,
      depositCents,
      contactName,
      contactPhone,
      notes,
    ]);
  });

  res.json({ code: 0, data: B.serializeBooking(await B.getBooking(bookingId)) });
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
  res.json({ code: 0, data: B.serializeBooking(booking) });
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
    return booking.id;
  });

  res.json({ code: 0, data: B.serializeBooking(await B.getBooking(bookingId)) });
});

module.exports = router;
