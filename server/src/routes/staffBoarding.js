const express = require('express');
const db = require('../db');
const { authRequired, staffRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');
const B = require('../services/boarding');

const router = express.Router();
router.use(authRequired, staffRequired);

const MAX_PAGE_SIZE = 100;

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

// admin 不受门店限制；staff 只能看到本人门店（未设置门店时视为无数据）
function storeScope(req) {
  return req.user.role === 'admin' ? undefined : req.user.store_id ?? -1;
}

function loadBooking(req) {
  const booking = B.getBooking(req.params.id);
  if (!booking) throw new HttpError(404, '预约不存在');
  const scope = storeScope(req);
  if (scope !== undefined && booking.store_id !== scope) {
    throw new HttpError(404, '预约不存在');
  }
  return booking;
}

function serializeDetail(booking) {
  const username = db
    .prepare('SELECT username FROM users WHERE id = ?')
    .get(booking.user_id)?.username;
  return {
    ...B.serializeBooking(booking),
    username,
    cage_history: B.listCageHistory(booking.id),
  };
}

function updateStatus(bookingId, fromStatus, fields, values) {
  const info = db
    .prepare(
      `UPDATE boarding_bookings SET ${fields}, updated_at = datetime('now')
       WHERE id = ? AND status = ?`
    )
    .run(...values, bookingId, fromStatus);
  if (!info.changes) throw new HttpError(409, '预约状态已被其他操作变更，请刷新后重试');
}

// ---------- 入住选笼：只读查询区间内全空闲的启用笼位 ----------
router.get('/cages', (req, res) => {
  const roomTypeId = normalizeId(req.query.roomTypeId, '房型 ID');
  const checkIn = B.normalizeDate(req.query.checkIn, '入住日期');
  const checkOut = B.normalizeDate(req.query.checkOut, '离店日期');
  if (checkOut <= checkIn) throw new HttpError(400, '离店日期必须晚于入住日期');

  const roomType = db
    .prepare(
      `SELECT rt.*, s.name AS store_name FROM boarding_room_types rt
       JOIN stores s ON s.id = rt.store_id WHERE rt.id = ?`
    )
    .get(roomTypeId);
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

  const list = db
    .prepare(
      `SELECT id, code, name, status FROM boarding_cages
       WHERE room_type_id = ? AND status = 'active' ORDER BY code, id`
    )
    .all(roomType.id)
    .filter((cage) => !B.cageHasOverlap(cage.id, checkIn, checkOut, excludeBookingId));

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
router.get('/bookings', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  B.expirePendingBookings();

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

  const total = db
    .prepare(`SELECT COUNT(*) AS n FROM boarding_bookings b ${whereSql}`)
    .get(...params).n;
  const list = db
    .prepare(
      `SELECT b.*, u.username FROM boarding_bookings b JOIN users u ON u.id = b.user_id
       ${whereSql} ORDER BY b.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize)
    .map((booking) => {
      const data = B.serializeBooking(booking, { withNights: false });
      delete data.notes;
      return data;
    });

  res.json({ code: 0, data: { list, total, page, pageSize } });
});

router.get('/bookings/:id', (req, res) => {
  B.expirePendingBookings();
  const booking = loadBooking(req);
  res.json({ code: 0, data: serializeDetail(booking) });
});

// ---------- 门店接单确认（不改变状态） ----------
router.post('/bookings/:id/confirm', (req, res) => {
  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (booking.status === 'pending_payment') throw new HttpError(400, '请先完成定金支付');
    if (booking.status !== 'confirmed') throw new HttpError(400, '当前预约状态不可确认');
    if (booking.store_confirmed_at) throw new HttpError(400, '该预约已由门店确认');
    updateStatus(
      booking.id,
      'confirmed',
      'store_confirmed_at = datetime(\'now\'), store_confirmed_by = ?',
      [req.user.id]
    );
    return booking.id;
  });
  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

// ---------- 拒单：必填原因，释放房态并全额退定金 ----------
router.post('/bookings/:id/reject', (req, res) => {
  const reason = normalizeText(req.body?.reason, { field: '拒单原因', max: 200, required: true });

  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new HttpError(400, '当前预约状态不可拒单');
    }
    const refundCents = booking.status === 'confirmed' ? booking.paid_cents : 0;
    updateStatus(
      booking.id,
      booking.status,
      `status = 'rejected', reject_reason = ?, rejected_at = datetime('now'),
       refund_rate = ?, refund_cents = ?`,
      [reason, refundCents > 0 ? 1 : 0, refundCents]
    );
    B.releaseBookingInventory(booking);
    B.releaseCageAssignments(booking.id, 'reject');
    return booking.id;
  });

  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

// ---------- 入住登记：校验疫苗并分配具体笼位 ----------
router.post('/bookings/:id/check-in', (req, res) => {
  const body = req.body || {};
  // AC-B-19：必须显式指定笼位，由前端先调用选笼接口
  if (body.cageId === undefined || body.cageId === null || body.cageId === '') {
    throw new HttpError(400, '请先分配笼位');
  }
  const cageId = normalizeId(body.cageId, '笼位 ID');
  const weight = normalizeWeight(body.weightKg);
  const health = normalizeText(body.healthNotes, { field: '健康备注', max: 500 });
  const belongings = normalizeText(body.belongings, { field: '随身物品', max: 500 });

  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (booking.status === 'pending_payment') throw new HttpError(400, '请先完成定金支付');
    if (booking.status !== 'confirmed') throw new HttpError(400, '当前预约状态不可入住');
    // 日期守卫：允许同日提前入住，不允许提前数天占用笼位（Q-B-10）
    if (B.shanghaiToday() < booking.check_in_date) {
      throw new HttpError(400, `未到入住日（${booking.check_in_date}），不能办理入住`);
    }

    // 入住前再次校验疫苗，避免预约后档案被改为过期
    const pet = booking.pet_id
      ? db.prepare('SELECT * FROM pets WHERE id = ?').get(booking.pet_id)
      : null;
    if (!pet) throw new HttpError(400, '宠物档案不存在，无法办理入住');
    if (pet.vaccinated_until < booking.check_out_date) {
      throw new HttpError(
        400,
        `疫苗有效期需覆盖整个寄养期间（离店日 ${booking.check_out_date}）`
      );
    }

    const cage = db.prepare('SELECT * FROM boarding_cages WHERE id = ?').get(cageId);
    if (!cage) throw new HttpError(404, '笼位不存在');
    if (cage.room_type_id !== booking.room_type_id) {
      throw new HttpError(400, '笼位不属于该房型');
    }
    if (cage.status !== 'active') throw new HttpError(400, '笼位当前不可用');
    if (B.cageHasOverlap(cage.id, booking.check_in_date, booking.check_out_date)) {
      throw new HttpError(409, '该笼位在所选入住期间已被占用');
    }

    updateStatus(
      booking.id,
      'confirmed',
      `status = 'checked_in', checkin_at = datetime('now'), checkin_weight_kg = ?,
       checkin_health = ?, checkin_belongings = ?`,
      [weight, health, belongings]
    );
    B.insertCageAssignment(booking, cage);
    return booking.id;
  });

  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

// ---------- 换笼 ----------
router.post('/bookings/:id/change-cage', (req, res) => {
  const body = req.body || {};
  const cageId = normalizeId(body.cageId, '笼位 ID');
  const reason = normalizeText(body.reason, { field: '换笼原因', max: 200 });

  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (booking.status !== 'checked_in') throw new HttpError(400, '当前预约状态不可换笼');
    if (booking.cage_id === cageId) throw new HttpError(400, '该预约已在所选笼位');

    const cage = db.prepare('SELECT * FROM boarding_cages WHERE id = ?').get(cageId);
    if (!cage) throw new HttpError(404, '笼位不存在');
    if (cage.room_type_id !== booking.room_type_id) {
      throw new HttpError(400, '笼位不属于该房型');
    }
    if (cage.status !== 'active') throw new HttpError(400, '笼位当前不可用');
    if (B.cageHasOverlap(cage.id, booking.check_in_date, booking.check_out_date, booking.id)) {
      throw new HttpError(409, '该笼位在所选入住期间已被占用');
    }

    B.releaseCageAssignments(booking.id, reason ? `change_cage：${reason}` : 'change_cage');
    B.insertCageAssignment(booking, cage);
    return booking.id;
  });

  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

// ---------- 离店登记与尾款计算 ----------
router.post('/bookings/:id/check-out', (req, res) => {
  const body = req.body || {};
  const actualDate =
    body.actualCheckOutDate === undefined || body.actualCheckOutDate === ''
      ? B.shanghaiToday()
      : B.normalizeDate(body.actualCheckOutDate, '实际离店日期');

  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (booking.status !== 'checked_in') throw new HttpError(400, '当前预约状态不可办理离店');
    if (actualDate < booking.check_in_date) {
      throw new HttpError(400, '实际离店日期不能早于入住日期');
    }
    // 不能提前登记未来离店：否则会提前释放笼位与房态（N-03）
    if (actualDate > B.shanghaiToday()) {
      throw new HttpError(400, '实际离店日期不能晚于今天');
    }

    const settlement = B.computeSettlement(booking, actualDate);
    // AC-B-23/24：超期离店先延长笼位占用并校验后续日期冲突，冲突则 409 且不改变状态
    if (settlement.overdue_nights > 0) {
      B.extendCageAssignment(booking.id, actualDate);
    }
    updateStatus(
      booking.id,
      'checked_in',
      `status = 'checked_out', checkout_at = datetime('now'), actual_check_out_date = ?,
       overdue_nights = ?, surcharge_cents = ?, balance_cents = ?`,
      [actualDate, settlement.overdue_nights, settlement.surcharge_cents, settlement.balance_cents]
    );
    B.releaseCageAssignments(booking.id, 'check_out');
    return booking.id;
  });

  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

// ---------- 尾款结清（模拟支付） ----------
router.post('/bookings/:id/settle-balance', (req, res) => {
  const body = req.body || {};

  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (booking.status !== 'checked_out') {
      throw new HttpError(400, '仅已离店预约可结清尾款');
    }
    if (booking.balance_paid_cents >= booking.balance_cents) {
      throw new HttpError(400, '尾款已结清');
    }
    const dueCents = booking.balance_cents - booking.balance_paid_cents;

    if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
      const amountCents = Math.round(Number(body.amount) * 100);
      if (!Number.isFinite(amountCents) || amountCents !== dueCents) {
        throw new HttpError(400, `尾款金额为 ¥${B.toYuan(dueCents).toFixed(2)}，请一次性结清`);
      }
    }

    updateStatus(
      booking.id,
      'checked_out',
      `balance_paid_cents = balance_cents, settled_at = datetime('now')`,
      []
    );
    return booking.id;
  });

  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

// ---------- 完成（尾款结清后） ----------
router.post('/bookings/:id/complete', (req, res) => {
  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (booking.status !== 'checked_out') {
      throw new HttpError(400, '当前预约状态不可完成');
    }
    if (booking.balance_paid_cents < booking.balance_cents) {
      const due = booking.balance_cents - booking.balance_paid_cents;
      throw new HttpError(400, `请先结清尾款（待结 ¥${B.toYuan(due).toFixed(2)}）`);
    }
    updateStatus(booking.id, 'checked_out', `status = 'completed', completed_at = datetime('now')`, []);
    return booking.id;
  });

  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

// ---------- 未到店：房态不返还、定金不退 ----------
router.post('/bookings/:id/no-show', (req, res) => {
  const reason = normalizeText(req.body?.reason, { field: '备注', max: 200 });

  const run = db.transaction(() => {
    const booking = loadBooking(req);
    if (booking.status !== 'confirmed') throw new HttpError(400, '当前预约状态不可标记未到店');
    // 日期守卫：未到入住日不得提前标记未到店
    if (B.shanghaiToday() < booking.check_in_date) {
      throw new HttpError(400, `未到入住日（${booking.check_in_date}），不可标记未到店`);
    }
    updateStatus(
      booking.id,
      'confirmed',
      `status = 'no_show', no_show_at = datetime('now'), cancel_reason = ?,
       refund_rate = 0, refund_cents = 0`,
      [reason || '未到店']
    );
    B.releaseCageAssignments(booking.id, 'no_show');
    return booking.id;
  });

  const bookingId = run();
  res.json({ code: 0, data: serializeDetail(B.getBooking(bookingId)) });
});

module.exports = router;
