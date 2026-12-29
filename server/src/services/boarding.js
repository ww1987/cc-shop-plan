const db = require('../db');
const { HttpError } = require('./order');

// 寄养业务常量：需求未给定定金比例，v1 固定 30%（契约 §12）
const DEPOSIT_RATE = 0.3;
const PAYMENT_WINDOW_MINUTES = 30;
const MAX_NIGHTS = 30;
const MAX_ADVANCE_DAYS = 60;
const TERMINAL_STATUSES = ['cancelled', 'completed', 'rejected', 'no_show'];
const BOOKING_STATUSES = [
  'pending_payment',
  'confirmed',
  'checked_in',
  'checked_out',
  'completed',
  'cancelled',
  'rejected',
  'no_show',
];
// 占用房态、未结束的预约状态（删除宠物时据此拦截）
const UNFINISHED_STATUSES = ['pending_payment', 'confirmed', 'checked_in', 'checked_out'];

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- 日期工具（统一按 Asia/Shanghai 的日历日处理，避免依赖进程时区） ----------
function isValidDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function normalizeDate(value, field) {
  if (!isValidDateString(value)) {
    throw new HttpError(400, `${field}格式不正确，应为合法日期（YYYY-MM-DD）`);
  }
  return value;
}

function shanghaiToday(nowMs = Date.now()) {
  return new Date(nowMs + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

function addDays(dateString, days) {
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function diffDays(fromDate, toDate) {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  return Math.round((to - from) / DAY_MS);
}

// 入住晚：含入住日、不含离店日（AC-B-15）
function enumerateStayDates(checkInDate, checkOutDate) {
  const dates = [];
  const nights = diffDays(checkInDate, checkOutDate);
  for (let index = 0; index < nights; index += 1) {
    dates.push(addDays(checkInDate, index));
  }
  return dates;
}

// 入住日 00:00（Asia/Shanghai）对应的时间戳，用于 48 小时分档
function checkInTimestamp(checkInDate) {
  return Date.parse(`${checkInDate}T00:00:00Z`) - SHANGHAI_OFFSET_MS;
}

// ---------- 金额工具：一律用「分」的整数计算 ----------
const toYuan = (cents) => Math.round(cents) / 100;

function calcDepositCents(roomTotalCents) {
  return Math.round(roomTotalCents * DEPOSIT_RATE);
}

// ---------- 预约序列化 ----------
function parseNightly(snapshot) {
  try {
    const list = JSON.parse(snapshot);
    if (!Array.isArray(list)) return [];
    return list.map((item) => ({
      date: item.date,
      price_cents: item.price_cents,
    }));
  } catch (e) {
    return [];
  }
}

function snapshotNightlyPriceCents(booking) {
  const nightly = parseNightly(booking.nightly_price_snapshot);
  return nightly.length ? nightly[nightly.length - 1].price_cents : null;
}

// 状态守卫：pending_payment 可支付/取消；confirmed 可取消；其余终态不可操作
function computeCancelQuote(booking, nowMs = Date.now()) {
  const depositCents = booking.deposit_cents || 0;
  const base = {
    booking_id: booking.id,
    status: booking.status,
    check_in_date: booking.check_in_date,
    deposit_cents: depositCents,
    rules: [
      '距入住时间超过 48 小时取消：全额退还定金',
      '距入住时间不超过 48 小时且非入住当日取消：退还 50% 定金',
      '入住当日取消：定金不退',
    ],
  };

  // 仅待支付与已确认可取消；入住及之后的状态不再允许取消（切片 3 状态机）
  if (!['pending_payment', 'confirmed'].includes(booking.status)) {
    return {
      ...base,
      cancelable: false,
      hours_to_check_in: null,
      tier: 'closed',
      tier_label: '预约已进入履约阶段',
      refund_rate: 0,
      refund_cents: 0,
      deduct_cents: 0,
      message: '当前预约状态不可取消',
    };
  }

  const hours = Math.round(((checkInTimestamp(booking.check_in_date) - nowMs) / 3600000) * 10) / 10;
  const today = shanghaiToday(nowMs);

  if (booking.status === 'pending_payment') {
    return {
      ...base,
      cancelable: true,
      hours_to_check_in: hours,
      tier: 'unpaid',
      tier_label: '待支付预约取消',
      refund_rate: 0,
      refund_cents: 0,
      deduct_cents: 0,
      message: '预约尚未支付定金，取消不产生退款',
    };
  }

  let tier;
  let rate;
  if (booking.check_in_date <= today) {
    tier = 'none';
    rate = 0;
  } else if (hours > 48) {
    tier = 'full';
    rate = 1;
  } else {
    tier = 'half';
    rate = 0.5;
  }
  const refundCents = Math.round(depositCents * rate);
  const labels = {
    full: '距入住超过 48 小时',
    half: '距入住不足 48 小时（非入住当日）',
    none: '入住当日取消',
  };
  const messages = {
    full: `全额退还定金（¥${toYuan(depositCents).toFixed(2)}）`,
    half: `退还 50% 定金（¥${toYuan(refundCents).toFixed(2)}），扣除 ¥${toYuan(depositCents - refundCents).toFixed(2)}`,
    none: '入住当日取消，定金不予退还',
  };
  return {
    ...base,
    cancelable: true,
    hours_to_check_in: hours,
    tier,
    tier_label: labels[tier],
    refund_rate: rate,
    refund_cents: refundCents,
    deduct_cents: depositCents - refundCents,
    message: messages[tier],
  };
}

function serializeBooking(booking, { withNights = true } = {}) {
  const servicesTotalCents = booking.services_total_cents || 0;
  const data = {
    ...booking,
    nightly_price_snapshot: undefined,
    deposit_rate: Number(booking.deposit_rate),
    refund_rate:
      booking.refund_rate === null || booking.refund_rate === undefined ? null : Number(booking.refund_rate),
    // B-19：附加服务计入总额，定金基数 = 房费 + 附加合计
    services_total_cents: servicesTotalCents,
    total_cents: (booking.room_total_cents || 0) + servicesTotalCents,
    cage: booking.cage_id ? { id: booking.cage_id, code: booking.cage_code } : null,
    // 入住及之后不再允许用户自行取消（切片 3 状态机）
    can_pay: booking.status === 'pending_payment',
    can_cancel: booking.status === 'pending_payment' || booking.status === 'confirmed',
    // B-20：仅 confirmed 可改签
    can_change: booking.status === 'confirmed',
  };
  if (withNights) {
    data.nightly = parseNightly(booking.nightly_price_snapshot);
    data.cancel_policy = computeCancelQuote(booking);
  }
  return data;
}

async function getBooking(id, userId, tx = db) {
  const sql =
    userId === undefined
      ? 'SELECT * FROM boarding_bookings WHERE id = ?'
      : 'SELECT * FROM boarding_bookings WHERE id = ? AND user_id = ?';
  const params = userId === undefined ? [id] : [id, userId];
  return tx.get(sql, params);
}

// ---------- 笼位分配（Q-B-01：入住时落到具体笼位，同一笼位在住期不可重叠） ----------
async function activeCageCount(roomTypeId, tx = db) {
  const row = await tx.get(
    "SELECT COUNT(*) AS n FROM boarding_cages WHERE room_type_id = ? AND status = 'active'",
    [roomTypeId]
  );
  return row.n;
}

async function cageHasOverlap(cageId, checkInDate, checkOutDate, excludeBookingId = null, tx = db) {
  const row = await tx.get(
    `SELECT id FROM boarding_cage_assignments
     WHERE cage_id = ? AND status = 'active'
       AND check_in_date < ? AND check_out_date > ?
       AND (? IS NULL OR booking_id != ?)
     LIMIT 1`,
    [cageId, checkOutDate, checkInDate, excludeBookingId, excludeBookingId]
  );
  return Boolean(row);
}

// 冲突第一晚：用于统一文案「该笼位在 {date} 已被占用…」（AC-E-13）
async function findCageConflictDate(cageId, checkInDate, checkOutDate, excludeBookingId = null, tx = db) {
  const row = await tx.get(
    `SELECT check_in_date FROM boarding_cage_assignments
     WHERE cage_id = ? AND status = 'active'
       AND check_in_date < ? AND check_out_date > ?
       AND (? IS NULL OR booking_id != ?)
     ORDER BY check_in_date LIMIT 1`,
    [cageId, checkOutDate, checkInDate, excludeBookingId, excludeBookingId]
  );
  if (!row) return null;
  // 入住日可能早于占用开始日，取两者较晚的一天作为第一处冲突
  return row.check_in_date > checkInDate ? row.check_in_date : checkInDate;
}

function cageConflictMessage(date) {
  return `该笼位在 ${date} 已被占用，请更换笼位或调整日期`;
}

/**
 * 停用/删除笼位前的未来占用日期（AC-E-14）：
 * 以逐晚占用表为准，去重升序；data 最多返回 limit 个，total 为未来占用总天数。
 */
async function listFutureCageOccupiedDates(cageId, tx = db, limit = 10) {
  const today = shanghaiToday();
  const rows = await tx.all(
    `SELECT DISTINCT o.stay_date FROM boarding_cage_occupancy o
     JOIN boarding_cage_assignments a ON a.id = o.assignment_id
     WHERE o.cage_id = ? AND o.stay_date >= ? AND a.status = 'active'
     ORDER BY o.stay_date`,
    [cageId, today]
  );
  const dates = rows.map((row) => row.stay_date);

  // 兜底：历史数据可能缺逐晚占用行，用活跃占用区间给出最近一天
  if (!dates.length) {
    const assignment = await tx.get(
      `SELECT check_in_date FROM boarding_cage_assignments
       WHERE cage_id = ? AND status = 'active' AND check_out_date > ?
       ORDER BY check_in_date LIMIT 1`,
      [cageId, today]
    );
    if (assignment) dates.push(assignment.check_in_date > today ? assignment.check_in_date : today);
  }

  return { dates: dates.slice(0, limit), total: dates.length };
}

// 文案按「列出前 3 个 + 等 N 天」拼装（E-04）
function formatConflictDates(dates, total = dates.length) {
  if (total <= 3) return dates.join('、');
  return `${dates.slice(0, 3).join('、')} 等 ${total} 天`;
}

/**
 * 门店停用前的未来预约占用日期（S2S3-D3）：
 * 只统计未结束（待支付 / 已确认 / 在住）且离店日晚于今天的预约，按逐晚去重升序；
 * data 最多返回 limit 个，total 为未来被占用的总天数。
 */
async function listFutureStoreBookingDates(storeId, tx = db, limit = 10) {
  const today = shanghaiToday();
  const rows = await tx.all(
    `SELECT check_in_date, check_out_date FROM boarding_bookings
     WHERE store_id = ? AND status IN ('pending_payment', 'confirmed', 'checked_in')
       AND check_out_date > ?
     ORDER BY check_in_date`,
    [storeId, today]
  );

  const occupied = new Set();
  for (const row of rows) {
    const from = row.check_in_date > today ? row.check_in_date : today;
    for (const date of enumerateStayDates(from, row.check_out_date)) occupied.add(date);
  }

  const dates = [...occupied].sort();
  return { dates: dates.slice(0, limit), total: dates.length };
}

// 注：入住必须显式指定笼位（AC-B-19），前端通过选笼接口获取空闲笼位

// 写入逐晚占用：UNIQUE(cage_id, stay_date) 冲突即视为该笼位已被占用（BR-11 数据库兜底）
async function insertCageOccupancy(assignmentId, bookingId, cageId, fromDate, toDate, tx = db) {
  for (const date of enumerateStayDates(fromDate, toDate)) {
    try {
      await tx.run(
        `INSERT INTO boarding_cage_occupancy (cage_id, stay_date, booking_id, assignment_id)
         VALUES (?, ?, ?, ?)`,
        [cageId, date, bookingId, assignmentId]
      );
    } catch (e) {
      if (db.isDuplicate(e)) {
        throw new HttpError(409, `该笼位在 ${date} 已被占用，请更换笼位或调整日期`);
      }
      throw e;
    }
  }
}

async function insertCageAssignment(booking, cage, tx = db) {
  const result = await tx.run(
    `INSERT INTO boarding_cage_assignments
       (booking_id, cage_id, room_type_id, check_in_date, check_out_date, status)
     VALUES (?, ?, ?, ?, ?, 'active')`,
    [booking.id, cage.id, booking.room_type_id, booking.check_in_date, booking.check_out_date]
  );
  await insertCageOccupancy(
    result.insertId,
    booking.id,
    cage.id,
    booking.check_in_date,
    booking.check_out_date,
    tx
  );
  await tx.run(
    "UPDATE boarding_bookings SET cage_id = ?, cage_code = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?",
    [cage.id, cage.code, booking.id]
  );
}

/**
 * 超期离店：把当前 active 占用的区间延长到实际离店日。
 * 新增日期逐晚写入笼位占用，并同步扣减房型可售数（保持「可售数 = 空闲笼位数」BR-11）。
 * 任一晚笼位或房态不足都抛 409，由调用方事务整体回滚（AC-B-23/24）。
 */
async function extendCageAssignment(bookingId, newCheckOutDate, tx = db) {
  const assignment = await tx.get(
    `SELECT * FROM boarding_cage_assignments
     WHERE booking_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1`,
    [bookingId]
  );
  if (!assignment) {
    throw new HttpError(409, '该预约没有在住笼位占用，无法登记超期离店，请先换笼');
  }
  if (newCheckOutDate <= assignment.check_out_date) return assignment;

  const extensionDates = enumerateStayDates(assignment.check_out_date, newCheckOutDate);
  await insertCageOccupancy(
    assignment.id,
    bookingId,
    assignment.cage_id,
    assignment.check_out_date,
    newCheckOutDate,
    tx
  );

  const today = shanghaiToday();
  for (const date of extensionDates) {
    const row = await tx.get(
      'SELECT available_count FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?',
      [assignment.room_type_id, date]
    );
    // 该晚未开放房态（历史日期已不可再售）时无需扣减
    if (!row) continue;
    if (date < today) {
      // 历史夜已不可售：尽力扣到 0 即可，绝不阻断合法离店（T-01）
      if (row.available_count > 0) {
        await tx.run(
          `UPDATE boarding_inventory SET available_count = available_count - 1
           WHERE room_type_id = ? AND stay_date = ? AND available_count >= 1`,
          [assignment.room_type_id, date]
        );
      }
      continue;
    }
    // 今天及未来：售满则拒绝超期，由调用方事务整体回滚（AC-B-24）
    if (row.available_count < 1) {
      throw new HttpError(409, `后续日期笼位不足（${date}），请先换笼或调整离店日期`);
    }
    await tx.run(
      `UPDATE boarding_inventory SET available_count = available_count - 1
       WHERE room_type_id = ? AND stay_date = ? AND available_count >= 1`,
      [assignment.room_type_id, date]
    );
  }

  await tx.run('UPDATE boarding_cage_assignments SET check_out_date = ? WHERE id = ?', [
    newCheckOutDate,
    assignment.id,
  ]);
  return { ...assignment, check_out_date: newCheckOutDate };
}

async function releaseCageAssignments(bookingId, reason, tx = db) {
  const info = await tx.run(
    `UPDATE boarding_cage_assignments
     SET status = 'released', released_at = UTC_TIMESTAMP(), released_reason = ?
     WHERE booking_id = ? AND status = 'active'`,
    [reason, bookingId]
  );
  // 释放后删除逐晚占用，历史区间仍由 assignments 保留可追溯
  await tx.run('DELETE FROM boarding_cage_occupancy WHERE booking_id = ?', [bookingId]);
  return info.affectedRows;
}

/**
 * 笼位数量变化时同步未来房态：只调整 total_count 等于原笼位数的日期，
 * 人工设定过更低总数的日期保持不变；下调时保证不低于已占用数。
 */
async function syncInventoryForCageDelta(roomTypeId, oldCount, delta, tx = db) {
  const today = shanghaiToday();
  const rows = await tx.all(
    `SELECT stay_date, total_count, available_count FROM boarding_inventory
     WHERE room_type_id = ? AND stay_date >= ?`,
    [roomTypeId, today]
  );

  let updated = 0;
  for (const row of rows) {
    const occupied = row.total_count - row.available_count;
    if (row.total_count === oldCount) {
      const nextTotal = row.total_count + delta;
      if (nextTotal < occupied) return { ok: false, date: row.stay_date };
      await tx.run(
        'UPDATE boarding_inventory SET total_count = ?, available_count = ? WHERE room_type_id = ? AND stay_date = ?',
        [nextTotal, nextTotal - occupied, roomTypeId, row.stay_date]
      );
      updated += 1;
    } else if (delta < 0 && row.total_count > oldCount + delta) {
      return { ok: false, date: row.stay_date };
    }
  }
  return { ok: true, updated };
}

// 超期单价：优先使用下单快照最后一晚价格，保证历史金额可追溯（AC-B-14）
async function overdueNightlyPriceCents(booking, tx = db) {
  const fromSnapshot = snapshotNightlyPriceCents(booking);
  if (fromSnapshot !== null) return fromSnapshot;
  const roomType = await tx.get('SELECT daily_price_cents FROM boarding_room_types WHERE id = ?', [
    booking.room_type_id,
  ]);
  return roomType ? roomType.daily_price_cents : 0;
}

// 尾款 = 房费 + 附加服务合计 − 已付定金 + 超期加收；同步纯函数，超期单价由调用方取好传入
function computeSettlement(booking, actualCheckOutDate, overduePriceCents) {
  const overdueNights = Math.max(0, diffDays(booking.check_out_date, actualCheckOutDate));
  const priceCents =
    overduePriceCents === undefined ? snapshotNightlyPriceCents(booking) ?? 0 : overduePriceCents;
  const surchargeCents = overdueNights * priceCents;
  const totalCents = (booking.room_total_cents || 0) + (booking.services_total_cents || 0);
  const balanceBaseCents = Math.max(0, totalCents - booking.paid_cents);
  return {
    overdue_nights: overdueNights,
    overdue_price_cents: priceCents,
    surcharge_cents: surchargeCents,
    balance_base_cents: balanceBaseCents,
    balance_cents: balanceBaseCents + surchargeCents,
  };
}

async function listCageHistory(bookingId, tx = db) {
  return tx.all(
    `SELECT a.id, a.cage_id, c.code AS cage_code, a.check_in_date, a.check_out_date,
            a.status, a.assigned_at, a.released_at, a.released_reason
     FROM boarding_cage_assignments a JOIN boarding_cages c ON c.id = a.cage_id
     WHERE a.booking_id = ? ORDER BY a.id`,
    [bookingId]
  );
}

// 附加服务子项（下单项快照），用于预约详情展示
async function listBookingServices(bookingId, tx = db) {
  return tx.all(
    `SELECT id, service_id, service_name, pricing_type, unit_price_cents, quantity, amount_cents
     FROM boarding_order_items WHERE booking_id = ? ORDER BY id`,
    [bookingId]
  );
}

// 释放该单占用的每一晚房态；不超过 total_count，避免管理员调小总数后置为超卖
async function releaseBookingInventory(booking, tx = db) {
  return releaseBookingInventoryRange(booking, booking.check_in_date, tx);
}

// 提前离店（S2S3-D1）：只回补 [实际离店日, 原离店日) 未住的夜晚，
// 与取消/超时释放同源，逐晚 +1 且不超过 total_count
async function releaseBookingInventoryRange(booking, fromDate, tx = db) {
  const dates = enumerateStayDates(fromDate, booking.check_out_date);
  for (const date of dates) {
    await tx.run(
      `UPDATE boarding_inventory SET available_count = available_count + 1
       WHERE room_type_id = ? AND stay_date = ? AND available_count < total_count`,
      [booking.room_type_id, date]
    );
  }
  return dates.length;
}

async function expirePendingWith(tx) {
  const rows = await tx.all(
    `SELECT * FROM boarding_bookings
     WHERE status = 'pending_payment' AND pay_deadline_at <= UTC_TIMESTAMP()`
  );
  const ids = [];
  for (const row of rows) {
    const info = await tx.run(
      `UPDATE boarding_bookings
       SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(), cancel_reason = ?,
           refund_rate = 0, refund_cents = 0, updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'pending_payment'`,
      ['支付超时自动取消', row.id]
    );
    if (!info.affectedRows) continue;
    await releaseBookingInventory(row, tx);
    ids.push(row.id);
  }
  return ids;
}

/**
 * 支付超时取消（AC-B-07）：把所有过期的待支付预约置为 cancelled 并释放房态。
 * v1 无定时任务，由详情/列表/支付访问时惰性触发，管理端也可手动触发。
 * 已处于事务中时传入 tx，避免嵌套事务。
 */
async function expirePendingBookings(tx) {
  if (tx) return expirePendingWith(tx);
  return db.withTransaction((innerTx) => expirePendingWith(innerTx));
}

module.exports = {
  DEPOSIT_RATE,
  PAYMENT_WINDOW_MINUTES,
  MAX_NIGHTS,
  MAX_ADVANCE_DAYS,
  BOOKING_STATUSES,
  TERMINAL_STATUSES,
  UNFINISHED_STATUSES,
  normalizeDate,
  isValidDateString,
  shanghaiToday,
  addDays,
  diffDays,
  enumerateStayDates,
  toYuan,
  calcDepositCents,
  computeCancelQuote,
  serializeBooking,
  getBooking,
  releaseBookingInventory,
  releaseBookingInventoryRange,
  expirePendingBookings,
  activeCageCount,
  cageHasOverlap,
  findCageConflictDate,
  cageConflictMessage,
  listFutureCageOccupiedDates,
  listFutureStoreBookingDates,
  formatConflictDates,
  insertCageAssignment,
  extendCageAssignment,
  releaseCageAssignments,
  syncInventoryForCageDelta,
  overdueNightlyPriceCents,
  computeSettlement,
  listCageHistory,
  listBookingServices,
};
