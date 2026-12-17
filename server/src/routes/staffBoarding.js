const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired, staffRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');
const B = require('../services/boarding');
const D = require('../services/dailyReport');
const { notify } = require('../services/notification');

const router = createRouter();
router.use(authRequired, staffRequired);

const MAX_PAGE_SIZE = 100;
const MAX_REPORT_CONTENT = 500;
const MAX_REPORT_PHOTOS = 3;

function normalizeId(value, field) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${field}不合法`);
  return id;
}

function normalizeText(value, { field, max, required = false }) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${field}不能为空`);
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field}必须是字符串`);
  const text = value.trim();
  if (required && !text) throw new HttpError(400, `${field}不能为空`);
  if (text.length > max) throw new HttpError(400, `${field}不能超过 ${max} 个字符`);
  return text;
}

function normalizeWeight(value) {
  if (value === undefined || value === null || value === '') return null;
  const weight = Number(value);
  if (!Number.isFinite(weight) || weight < 0.1 || weight > 200) {
    throw new HttpError(400, '体重必须是 0.1 到 200 之间的数字（kg）');
  }
  return Math.round(weight * 100) / 100;
}

// 元 → 分：最多两位小数且非负（S1-D4，金额类字段统一文案）
function normalizeYuanCents(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new HttpError(400, '金额最多两位小数且不能为负');
  }
  const cents = Math.round(amount * 100);
  if (Math.abs(amount * 100 - cents) > 1e-6) {
    throw new HttpError(400, '金额最多两位小数且不能为负');
  }
  return cents;
}

// admin 不受门店限制；staff 只能看到本人门店（未设置门店时视为无数据）
function storeScope(req) {
  return req.user.role === 'admin' ? undefined : req.user.store_id ?? -1;
}

async function loadBooking(req, tx = db) {
  const booking = await B.getBooking(req.params.id, undefined, tx);
  if (!booking) throw new HttpError(404, '预约不存在');
  const scope = storeScope(req);
  if (scope !== undefined && booking.store_id !== scope) {
    throw new HttpError(404, '预约不存在');
  }
  return booking;
}

async function serializeDetail(booking) {
  const owner = await db.get('SELECT username FROM users WHERE id = ?', [booking.user_id]);
  return {
    ...B.serializeBooking(booking),
    username: owner ? owner.username : null,
    cage_history: await B.listCageHistory(booking.id),
    services: await B.listBookingServices(booking.id),
    daily_reports: await D.listReports(booking.id),
  };
}

// ---------- 日报入参 ----------
function normalizePhotoUrl(value) {
  const text = normalizeText(value, { field: '照片地址', max: 500, required: true });
  let parsed;
  try {
    parsed = new URL(text);
  } catch (e) {
    throw new HttpError(400, '照片地址必须是合法的 http/https 链接');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, '照片地址必须是合法的 http/https 链接');
  }
  return text;
}

function normalizePhotoUrls(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_REPORT_PHOTOS) {
    throw new HttpError(400, `照片地址需为 1 到 ${MAX_REPORT_PHOTOS} 张`);
  }
  return value.map(normalizePhotoUrl);
}

function normalizeOptionalEnum(value, allowed, field) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new HttpError(400, `${field}取值不合法，可选：${allowed.join(' / ')}`);
  }
  return value;
}

const EATING = ['good', 'normal', 'poor', 'refused'];
const DRINKING = ['good', 'normal', 'poor'];
const POOP = ['normal', 'soft', 'hard', 'none'];
const SPIRIT = ['good', 'normal', 'poor'];

async function updateStatus(tx, bookingId, fromStatus, fields, values) {
  const info = await tx.run(
    `UPDATE boarding_bookings SET ${fields}, updated_at = UTC_TIMESTAMP()
     WHERE id = ? AND status = ?`,
    [...values, bookingId, fromStatus]
  );
  if (!info.affectedRows) throw new HttpError(409, '预约状态已被其他操作变更，请刷新后重试');
}

// ---------- 入住选笼：只读查询区间内全空闲的启用笼位 ----------
router.get('/cages', async (req, res) => {
  const roomTypeId = normalizeId(req.query.roomTypeId, '房型 ID');
  const checkIn = B.normalizeDate(req.query.checkIn, '入住日期');
  const checkOut = B.normalizeDate(req.query.checkOut, '离店日期');
  if (checkOut <= checkIn) throw new HttpError(400, '离店日期必须晚于入住日期');

  const roomType = await db.get(
    `SELECT rt.*, s.name AS store_name FROM boarding_room_types rt
     JOIN stores s ON s.id = rt.store_id WHERE rt.id = ?`,
    [roomTypeId]
  );
  if (!roomType) throw new HttpError(404, '房型不存在');
  const scope = storeScope(req);
  if (scope !== undefined && roomType.store_id !== scope) {
    throw new HttpError(404, '房型不存在');
  }

  // 换笼场景排除当前预约自身的占用，避免把「自己住的笼位」判为冲突；
  // 前端换笼选笼时应显式传入 excludeBookingId，入住选笼不传（契约切片 3 §14）
  const excludeBookingId =
    req.query.excludeBookingId === undefined || req.query.excludeBookingId === ''
      ? null
      : normalizeId(req.query.excludeBookingId, '排除预约 ID');

  const cages = await db.all(
    `SELECT id, code, name, status FROM boarding_cages
     WHERE room_type_id = ? AND status = 'active' ORDER BY code, id`,
    [roomType.id]
  );
  const list = [];
  for (const cage of cages) {
    if (!(await B.cageHasOverlap(cage.id, checkIn, checkOut, excludeBookingId))) list.push(cage);
  }

  res.json({
    code: 0,
    data: {
      room_type: {
        id: roomType.id,
        store_id: roomType.store_id,
        store_name: roomType.store_name,
        name: roomType.name,
        status: roomType.status,
      },
      check_in_date: checkIn,
      check_out_date: checkOut,
      list,
    },
  });
});

// ---------- 门店预约列表 ----------
router.get('/bookings', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  await B.expirePendingBookings();

  const where = [];
  const params = [];
  const scope = storeScope(req);
  if (scope !== undefined) {
    where.push('b.store_id = ?');
    params.push(scope);
  }
  const { status, from, to } = req.query;
  if (status !== undefined && status !== '') {
    if (!B.BOOKING_STATUSES.includes(status)) throw new HttpError(400, '未知的预约状态');
    where.push('b.status = ?');
    params.push(status);
  }
  if (from !== undefined && from !== '') {
    if (!B.isValidDateString(from)) throw new HttpError(400, 'from 格式不正确，应为 YYYY-MM-DD');
    where.push('b.check_in_date >= ?');
    params.push(from);
  }
  if (to !== undefined && to !== '') {
    if (!B.isValidDateString(to)) throw new HttpError(400, 'to 格式不正确，应为 YYYY-MM-DD');
    where.push('b.check_in_date <= ?');
    params.push(to);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM boarding_bookings b ${whereSql}`, params);
  const list = (
    await db.all(
      `SELECT b.*, u.username FROM boarding_bookings b JOIN users u ON u.id = b.user_id
       ${whereSql} ORDER BY b.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    )
  ).map((booking) => {
    const data = B.serializeBooking(booking, { withNights: false });
    delete data.notes;
    return data;
  });

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

router.get('/bookings/:id', async (req, res) => {
  await B.expirePendingBookings();
  const booking = await loadBooking(req);
  res.json({ code: 0, data: await serializeDetail(booking) });
});

// ---------- 每日日报（B-17） ----------
router.get('/bookings/:id/daily-reports', async (req, res) => {
  const booking = await loadBooking(req);
  res.json({ code: 0, data: { list: await D.listReports(booking.id) } });
});

router.post('/bookings/:id/daily-reports', async (req, res) => {
  const body = req.body || {};
  const content = normalizeText(body.content, { field: '日报内容', max: MAX_REPORT_CONTENT, required: true });
  const photoUrls = normalizePhotoUrls(body.photoUrls ?? body.photo_urls);
  const eating = normalizeOptionalEnum(body.eating, EATING, '进食情况');
  const drinking = normalizeOptionalEnum(body.drinking, DRINKING, '饮水情况');
  const poop = normalizeOptionalEnum(body.poop, POOP, '排便情况');
  const spirit = normalizeOptionalEnum(body.spirit, SPIRIT, '精神状态');
  const reportDate =
    body.reportDate === undefined || body.reportDate === ''
      ? B.shanghaiToday()
      : B.normalizeDate(body.reportDate, '日报日期');

  const result = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status !== 'checked_in') throw new HttpError(400, '仅入住期间可提交日报');
    const window = D.reportWindow();
    if (reportDate < window.from || reportDate > window.to) {
      throw new HttpError(400, '只能补写最近 3 天的日报');
    }
    if (reportDate < booking.check_in_date || reportDate > booking.check_out_date) {
      throw new HttpError(400, '日报日期需在入住期间内');
    }
    try {
      const info = await tx.run(
        `INSERT INTO boarding_daily_reports
           (booking_id, store_id, report_date, content, photo_urls, eating, drinking, poop, spirit, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          booking.id,
          booking.store_id,
          reportDate,
          content,
          JSON.stringify(photoUrls),
          eating,
          drinking,
          poop,
          spirit,
          req.user.id,
        ]
      );
      return { bookingId: booking.id, reportId: info.insertId };
    } catch (e) {
      if (db.isDuplicate(e)) throw new HttpError(409, '今日日报已提交');
      throw e;
    }
  });

  res.json({ code: 0, data: await D.getReport(result.reportId, result.bookingId) });
});

router.put('/bookings/:id/daily-reports/:reportId', async (req, res) => {
  const body = req.body || {};

  const result = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status !== 'checked_in') throw new HttpError(400, '仅入住期间可修改日报');
    const report = await tx.get(
      'SELECT * FROM boarding_daily_reports WHERE id = ? AND booking_id = ?',
      [req.params.reportId, booking.id]
    );
    if (!report) throw new HttpError(404, '日报不存在');
    const window = D.reportWindow();
    if (report.report_date < window.from || report.report_date > window.to) {
      throw new HttpError(400, '只能修改最近 3 天的日报');
    }

    const content =
      body.content === undefined
        ? report.content
        : normalizeText(body.content, { field: '日报内容', max: MAX_REPORT_CONTENT, required: true });
    const photoUrls =
      body.photoUrls === undefined && body.photo_urls === undefined
        ? D.parsePhotoUrls(report.photo_urls)
        : normalizePhotoUrls(body.photoUrls ?? body.photo_urls);
    const eating =
      body.eating === undefined ? report.eating : normalizeOptionalEnum(body.eating, EATING, '进食情况');
    const drinking =
      body.drinking === undefined
        ? report.drinking
        : normalizeOptionalEnum(body.drinking, DRINKING, '饮水情况');
    const poop = body.poop === undefined ? report.poop : normalizeOptionalEnum(body.poop, POOP, '排便情况');
    const spirit =
      body.spirit === undefined ? report.spirit : normalizeOptionalEnum(body.spirit, SPIRIT, '精神状态');

    await tx.run(
      `UPDATE boarding_daily_reports
       SET content = ?, photo_urls = ?, eating = ?, drinking = ?, poop = ?, spirit = ?,
           updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND booking_id = ?`,
      [content, JSON.stringify(photoUrls), eating, drinking, poop, spirit, report.id, booking.id]
    );
    return { bookingId: booking.id, reportId: report.id };
  });

  res.json({ code: 0, data: await D.getReport(result.reportId, result.bookingId) });
});

// ---------- 门店接单确认（不改变状态） ----------
router.post('/bookings/:id/confirm', async (req, res) => {
  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status === 'pending_payment') throw new HttpError(400, '请先完成定金支付');
    if (booking.status !== 'confirmed') throw new HttpError(400, '当前预约状态不可确认');
    if (booking.store_confirmed_at) throw new HttpError(400, '该预约已由门店确认');
    await updateStatus(
      tx,
      booking.id,
      'confirmed',
      'store_confirmed_at = UTC_TIMESTAMP(), store_confirmed_by = ?',
      [req.user.id]
    );
    return booking.id;
  });
  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

// ---------- 拒单：必填原因，释放房态并全额退定金 ----------
router.post('/bookings/:id/reject', async (req, res) => {
  const reason = normalizeText(req.body?.reason, { field: '拒单原因', max: 200, required: true });

  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new HttpError(400, '当前预约状态不可拒单');
    }
    const refundCents = booking.status === 'confirmed' ? booking.paid_cents : 0;
    await updateStatus(
      tx,
      booking.id,
      booking.status,
      `status = 'rejected', reject_reason = ?, rejected_at = UTC_TIMESTAMP(),
       refund_rate = ?, refund_cents = ?`,
      [reason, refundCents > 0 ? 1 : 0, refundCents]
    );
    await B.releaseBookingInventory(booking, tx);
    await B.releaseCageAssignments(booking.id, 'reject', tx);
    // B-16：拒单通知（复用取消通道）
    await notify(tx, {
      userId: booking.user_id,
      type: 'booking_rejected',
      title: '预约已被拒绝',
      body: `预约 ${booking.booking_no}（${booking.store_name}，${booking.check_in_date} 至 ${booking.check_out_date}）已被门店拒绝：${reason}。${refundCents > 0 ? `定金 ¥${B.toYuan(refundCents).toFixed(2)} 将原路退回。` : ''}`,
      refType: 'boarding_booking',
      refId: booking.id,
      dedupeKey: `booking:${booking.id}:rejected`,
    });
    return booking.id;
  });

  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

// ---------- 入住登记：校验疫苗并分配具体笼位 ----------
router.post('/bookings/:id/check-in', async (req, res) => {
  const body = req.body || {};
  // AC-B-19：必须显式指定笼位，由前端先调用选笼接口
  if (body.cageId === undefined || body.cageId === null || body.cageId === '') {
    throw new HttpError(400, '请先分配笼位');
  }
  const cageId = normalizeId(body.cageId, '笼位 ID');
  const weight = normalizeWeight(body.weightKg);
  const health = normalizeText(body.healthNotes, { field: '健康备注', max: 500 });
  const belongings = normalizeText(body.belongings, { field: '随身物品', max: 500 });

  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status === 'pending_payment') throw new HttpError(400, '请先完成定金支付');
    if (booking.status !== 'confirmed') throw new HttpError(400, '当前预约状态不可入住');
    // 日期守卫：允许同日提前入住，不允许提前数天占用笼位（Q-B-10）
    if (B.shanghaiToday() < booking.check_in_date) {
      throw new HttpError(400, `未到入住日（${booking.check_in_date}），不能办理入住`);
    }

    // 入住前再次校验疫苗，避免预约后档案被改为过期
    const pet = booking.pet_id
      ? await tx.get('SELECT * FROM pets WHERE id = ?', [booking.pet_id])
      : null;
    if (!pet) throw new HttpError(400, '宠物档案不存在，无法办理入住');
    if (pet.vaccinated_until < booking.check_out_date) {
      throw new HttpError(
        400,
        `疫苗有效期需覆盖整个寄养期间（离店日 ${booking.check_out_date}）`
      );
    }

    const cage = await tx.get('SELECT * FROM boarding_cages WHERE id = ?', [cageId]);
    if (!cage) throw new HttpError(404, '笼位不存在');
    if (cage.room_type_id !== booking.room_type_id) {
      throw new HttpError(400, '笼位不属于该房型');
    }
    if (cage.status !== 'active') throw new HttpError(400, '笼位当前不可用');
    const conflictDate = await B.findCageConflictDate(
      cage.id,
      booking.check_in_date,
      booking.check_out_date,
      null,
      tx
    );
    if (conflictDate) throw new HttpError(409, B.cageConflictMessage(conflictDate));

    await updateStatus(
      tx,
      booking.id,
      'confirmed',
      `status = 'checked_in', checkin_at = UTC_TIMESTAMP(), checkin_weight_kg = ?,
       checkin_health = ?, checkin_belongings = ?`,
      [weight, health, belongings]
    );
    await B.insertCageAssignment(booking, cage, tx);
    // B-16：入住通知含门店、笼位编号、预计离店日（AC-N-02）
    await notify(tx, {
      userId: booking.user_id,
      type: 'booking_checked_in',
      title: '宠物已入住',
      body: `「${booking.pet_name}」已入住${booking.store_name}，笼位 ${cage.code}，预计 ${booking.check_out_date} 离店。`,
      refType: 'boarding_booking',
      refId: booking.id,
      dedupeKey: `booking:${booking.id}:checked_in`,
    });
    return booking.id;
  });

  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

// ---------- 换笼 ----------
router.post('/bookings/:id/change-cage', async (req, res) => {
  const body = req.body || {};
  const cageId = normalizeId(body.cageId, '笼位 ID');
  const reason = normalizeText(body.reason, { field: '换笼原因', max: 200 });

  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status !== 'checked_in') throw new HttpError(400, '当前预约状态不可换笼');
    if (booking.cage_id === cageId) throw new HttpError(400, '该预约已在所选笼位');

    const cage = await tx.get('SELECT * FROM boarding_cages WHERE id = ?', [cageId]);
    if (!cage) throw new HttpError(404, '笼位不存在');
    if (cage.room_type_id !== booking.room_type_id) {
      throw new HttpError(400, '笼位不属于该房型');
    }
    if (cage.status !== 'active') throw new HttpError(400, '笼位当前不可用');
    const conflictDate = await B.findCageConflictDate(
      cage.id,
      booking.check_in_date,
      booking.check_out_date,
      booking.id,
      tx
    );
    if (conflictDate) throw new HttpError(409, B.cageConflictMessage(conflictDate));

    await B.releaseCageAssignments(booking.id, reason ? `change_cage：${reason}` : 'change_cage', tx);
    await B.insertCageAssignment(booking, cage, tx);
    return booking.id;
  });

  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

// ---------- 离店登记与尾款计算 ----------
router.post('/bookings/:id/check-out', async (req, res) => {
  const body = req.body || {};
  const actualDate =
    body.actualCheckOutDate === undefined || body.actualCheckOutDate === ''
      ? B.shanghaiToday()
      : B.normalizeDate(body.actualCheckOutDate, '实际离店日期');

  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status !== 'checked_in') throw new HttpError(400, '当前预约状态不可办理离店');
    if (actualDate < booking.check_in_date) {
      throw new HttpError(400, '实际离店日期不能早于入住日期');
    }
    // 不能提前登记未来离店：否则会提前释放笼位与房态（N-03）
    if (actualDate > B.shanghaiToday()) {
      throw new HttpError(400, '实际离店日期不能晚于今天');
    }

    const overduePriceCents = await B.overdueNightlyPriceCents(booking, tx);
    const settlement = B.computeSettlement(booking, actualDate, overduePriceCents);
    // AC-B-23/24：超期离店先延长笼位占用并校验后续日期冲突，冲突则 409 且不改变状态
    if (settlement.overdue_nights > 0) {
      await B.extendCageAssignment(booking.id, actualDate, tx);
    }
    await updateStatus(
      tx,
      booking.id,
      'checked_in',
      `status = 'checked_out', checkout_at = UTC_TIMESTAMP(), actual_check_out_date = ?,
       overdue_nights = ?, surcharge_cents = ?, balance_cents = ?`,
      [actualDate, settlement.overdue_nights, settlement.surcharge_cents, settlement.balance_cents]
    );
    await B.releaseCageAssignments(booking.id, 'check_out', tx);
    // S2S3-D1：提前离店需回补 [实际离店日, 原离店日) 未住夜晚的房态，
    // 与笼位释放同事务，避免房源永久少卖；超期离店由 extendCageAssignment 扣减，不在此重复处理
    if (actualDate < booking.check_out_date) {
      await B.releaseBookingInventoryRange(booking, actualDate, tx);
    }
    // B-16：离店通知含尾款金额与支付入口提示；未结清也发送（AC-N-03）
    const balanceDueCents = settlement.balance_cents;
    await notify(tx, {
      userId: booking.user_id,
      type: 'booking_checked_out',
      title: '宠物已离店',
      body:
        balanceDueCents > 0
          ? `「${booking.pet_name}」已于 ${actualDate} 离店，尾款 ¥${B.toYuan(balanceDueCents).toFixed(2)} 待支付，请前往预约详情结算。`
          : `「${booking.pet_name}」已于 ${actualDate} 离店，尾款已结清，感谢您的信任。`,
      refType: 'boarding_booking',
      refId: booking.id,
      dedupeKey: `booking:${booking.id}:checked_out`,
    });
    return booking.id;
  });

  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

// ---------- 尾款结清（模拟支付） ----------
router.post('/bookings/:id/settle-balance', async (req, res) => {
  const body = req.body || {};

  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status !== 'checked_out') {
      throw new HttpError(400, '仅已离店预约可结清尾款');
    }
    if (booking.balance_paid_cents >= booking.balance_cents) {
      throw new HttpError(400, '尾款已结清');
    }
    const dueCents = booking.balance_cents - booking.balance_paid_cents;

    if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
      const amountCents = normalizeYuanCents(body.amount);
      if (amountCents !== dueCents) {
        throw new HttpError(400, `尾款金额为 ¥${B.toYuan(dueCents).toFixed(2)}，请一次性结清`);
      }
    }

    await updateStatus(
      tx,
      booking.id,
      'checked_out',
      `balance_paid_cents = balance_cents, settled_at = UTC_TIMESTAMP()`,
      []
    );
    return booking.id;
  });

  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

// ---------- 完成（尾款结清后） ----------
router.post('/bookings/:id/complete', async (req, res) => {
  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status !== 'checked_out') {
      throw new HttpError(400, '当前预约状态不可完成');
    }
    if (booking.balance_paid_cents < booking.balance_cents) {
      const due = booking.balance_cents - booking.balance_paid_cents;
      throw new HttpError(400, `请先结清尾款（待结 ¥${B.toYuan(due).toFixed(2)}）`);
    }
    await updateStatus(tx, booking.id, 'checked_out', `status = 'completed', completed_at = UTC_TIMESTAMP()`, []);
    return booking.id;
  });

  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

// ---------- 未到店：房态不返还、定金不退 ----------
router.post('/bookings/:id/no-show', async (req, res) => {
  const reason = normalizeText(req.body?.reason, { field: '备注', max: 200 });

  const bookingId = await db.withTransaction(async (tx) => {
    const booking = await loadBooking(req, tx);
    if (booking.status !== 'confirmed') throw new HttpError(400, '当前预约状态不可标记未到店');
    // 日期守卫：未到入住日不得提前标记未到店
    if (B.shanghaiToday() < booking.check_in_date) {
      throw new HttpError(400, `未到入住日（${booking.check_in_date}），不可标记未到店`);
    }
    await updateStatus(
      tx,
      booking.id,
      'confirmed',
      `status = 'no_show', no_show_at = UTC_TIMESTAMP(), cancel_reason = ?,
       refund_rate = 0, refund_cents = 0`,
      [reason || '未到店']
    );
    await B.releaseCageAssignments(booking.id, 'no_show', tx);
    // B-16：未到店复用取消通知
    await notify(tx, {
      userId: booking.user_id,
      type: 'booking_cancelled',
      title: '预约已标记未到店',
      body: `预约 ${booking.booking_no}（${booking.store_name}，${booking.check_in_date} 至 ${booking.check_out_date}）已标记未到店，定金不予退还。`,
      refType: 'boarding_booking',
      refId: booking.id,
      dedupeKey: `booking:${booking.id}:cancelled`,
    });
    return booking.id;
  });

  res.json({ code: 0, data: await serializeDetail(await B.getBooking(bookingId)) });
});

module.exports = router;
