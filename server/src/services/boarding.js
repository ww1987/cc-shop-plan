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
      price: toYuan(item.price_cents),
    }));
  } catch (e) {
    return [];
  }
}

// 状态守卫：pending_payment 可支付/取消；confirmed 可取消；其余终态不可操作
function computeCancelQuote(booking, nowMs = Date.now()) {
  const depositCents = booking.deposit_cents || 0;
  const base = {
    booking_id: booking.id,
    status: booking.status,
    check_in_date: booking.check_in_date,
    deposit_cents: depositCents,
    deposit: toYuan(depositCents),
    rules: [
      '距入住时间超过 48 小时取消：全额退还定金',
      '距入住时间不超过 48 小时且非入住当日取消：退还 50% 定金',
      '入住当日取消：定金不退',
    ],
  };

  if (TERMINAL_STATUSES.includes(booking.status)) {
    return {
      ...base,
      cancelable: false,
      hours_to_check_in: null,
      tier: 'closed',
      tier_label: '预约已结束',
      refund_rate: 0,
      refund_cents: 0,
      refund: 0,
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
      refund: 0,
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
    refund: toYuan(refundCents),
    deduct_cents: depositCents - refundCents,
    message: messages[tier],
  };
}

function serializeBooking(booking, { withNights = true } = {}) {
  const data = {
    ...booking,
    nightly_price_snapshot: undefined,
    room_total: toYuan(booking.room_total_cents),
    deposit: toYuan(booking.deposit_cents),
    paid: toYuan(booking.paid_cents),
    refund: booking.refund_cents === null ? null : toYuan(booking.refund_cents),
    can_pay: booking.status === 'pending_payment',
    can_cancel: !TERMINAL_STATUSES.includes(booking.status),
  };
  if (withNights) {
    data.nightly = parseNightly(booking.nightly_price_snapshot);
    data.cancel_policy = computeCancelQuote(booking);
  }
  return data;
}

function getBooking(id, userId) {
  const sql =
    userId === undefined
      ? 'SELECT * FROM boarding_bookings WHERE id = ?'
      : 'SELECT * FROM boarding_bookings WHERE id = ? AND user_id = ?';
  return userId === undefined ? db.prepare(sql).get(id) : db.prepare(sql).get(id, userId);
}

// 释放该单占用的每一晚房态；不超过 total_count，避免管理员调小总数后置为超卖
function releaseBookingInventory(booking) {
  const dates = enumerateStayDates(booking.check_in_date, booking.check_out_date);
  const release = db.prepare(
    `UPDATE boarding_inventory SET available_count = available_count + 1
     WHERE room_type_id = ? AND stay_date = ? AND available_count < total_count`
  );
  for (const date of dates) release.run(booking.room_type_id, date);
}

/**
 * 支付超时取消（AC-B-07）：把所有过期的待支付预约置为 cancelled 并释放房态。
 * v1 无定时任务，由详情/列表/支付访问时惰性触发，管理端也可手动触发。
 */
function expirePendingBookings() {
  const run = db.transaction(() => {
    const rows = db
      .prepare(
        `SELECT * FROM boarding_bookings
         WHERE status = 'pending_payment' AND pay_deadline_at <= datetime('now')`
      )
      .all();
    const ids = [];
    const update = db.prepare(
      `UPDATE boarding_bookings
       SET status = 'cancelled', cancelled_at = datetime('now'), cancel_reason = ?,
           refund_rate = 0, refund_cents = 0, updated_at = datetime('now')
       WHERE id = ? AND status = 'pending_payment'`
    );
    for (const row of rows) {
      if (!update.run('支付超时自动取消', row.id).changes) continue;
      releaseBookingInventory(row);
      ids.push(row.id);
    }
    return ids;
  });
  return run();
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
  expirePendingBookings,
};
