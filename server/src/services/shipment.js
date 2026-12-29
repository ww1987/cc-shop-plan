const db = require('../db');
const { HttpError } = require('./order');

// P-09 口径（契约 §7）：快递公司 ≤50、运单号 6~32 位字母数字；每单最多 50 条节点，由应用控制
const MAX_CARRIER_LENGTH = 50;
const MAX_DESCRIPTION_LENGTH = 200;
const MAX_EVENTS_PER_ORDER = 50;

function normalizeCarrier(value) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '快递公司不能为空');
  const carrier = value.trim();
  if (carrier.length > MAX_CARRIER_LENGTH) {
    throw new HttpError(400, `快递公司不能超过 ${MAX_CARRIER_LENGTH} 个字符`);
  }
  return carrier;
}

function normalizeTrackingNo(value) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '运单号不能为空');
  const trackingNo = value.trim();
  if (!/^[A-Za-z0-9]{6,32}$/.test(trackingNo)) {
    throw new HttpError(400, '运单号必须是 6~32 位字母数字');
  }
  return trackingNo;
}

// eventTime 可选；传值时必须是 'YYYY-MM-DD HH:mm:ss' 且为真实存在的时间（拒绝 2026-02-31、非法时分秒）
function normalizeEventTime(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    throw new HttpError(400, '节点时间格式不正确，应为 YYYY-MM-DD HH:mm:ss');
  }
  const [datePart, timePart] = value.split(' ');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute, second] = timePart.split(':').map(Number);
  const roundTrip = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  const isReal =
    roundTrip.getUTCFullYear() === year &&
    roundTrip.getUTCMonth() === month - 1 &&
    roundTrip.getUTCDate() === day &&
    roundTrip.getUTCHours() === hour &&
    roundTrip.getUTCMinutes() === minute &&
    roundTrip.getUTCSeconds() === second;
  if (!isReal) throw new HttpError(400, '节点时间不是真实存在的日期时间');
  return value;
}

function normalizeDescription(value) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '节点描述不能为空');
  const description = value.trim();
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new HttpError(400, `节点描述不能超过 ${MAX_DESCRIPTION_LENGTH} 个字符`);
  }
  return description;
}

// 每单最多 50 条由应用控制；展示按 event_time DESC, id DESC 倒序
async function listShipmentEvents(orderId, tx = db) {
  return tx.all(
    `SELECT id, event_time, description, created_at FROM order_shipment_events
     WHERE order_id = ? ORDER BY event_time DESC, id DESC`,
    [orderId]
  );
}

async function insertShipmentEvent(tx, orderId, { eventTime, description, createdBy }) {
  const countRow = await tx.get('SELECT COUNT(*) AS n FROM order_shipment_events WHERE order_id = ?', [
    orderId,
  ]);
  if (countRow.n >= MAX_EVENTS_PER_ORDER) {
    throw new HttpError(409, '物流节点已达上限 50 条');
  }
  await tx.run(
    `INSERT INTO order_shipment_events (order_id, event_time, description, created_by)
     VALUES (?, COALESCE(?, UTC_TIMESTAMP()), ?, ?)`,
    [orderId, eventTime, description, createdBy ?? null]
  );
}

/**
 * 发货（BC-06）：仅 paid 可发货；同一事务内置 shipped、写 carrier/tracking_no/shipped_at，
 * 可选写首条节点。userId 传入时按用户隔离（预留），管理端不传。
 */
async function shipOrder(orderId, { carrier, trackingNo, eventTime, description, createdBy } = {}) {
  const carrierText = normalizeCarrier(carrier);
  const trackingNoText = normalizeTrackingNo(trackingNo);
  const time = normalizeEventTime(eventTime);
  const descriptionText = description === undefined || description === null || description === ''
    ? null
    : normalizeDescription(description);

  return db.withTransaction(async (tx) => {
    const order = await tx.get('SELECT id, status FROM orders WHERE id = ?', [orderId]);
    if (!order) throw new HttpError(404, '订单不存在');
    if (order.status === 'shipped' || order.status === 'completed') {
      throw new HttpError(400, '订单已发货，请勿重复发货');
    }
    if (order.status !== 'paid') throw new HttpError(400, '当前订单状态不可发货');

    const info = await tx.run(
      `UPDATE orders SET status = 'shipped', carrier = ?, tracking_no = ?, shipped_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'paid'`,
      [carrierText, trackingNoText, order.id]
    );
    if (!info.affectedRows) throw new HttpError(409, '订单状态已被其他操作变更，请刷新后重试');

    if (descriptionText) {
      await insertShipmentEvent(tx, order.id, {
        eventTime: time,
        description: descriptionText,
        createdBy,
      });
    }
    return order.id;
  });
}

// 追加物流节点：仅 shipped/completed 可追加；eventTime 可选，默认当前 UTC
async function addShipmentEvent(orderId, { eventTime, description, createdBy } = {}) {
  const time = normalizeEventTime(eventTime);
  const descriptionText = normalizeDescription(description);

  return db.withTransaction(async (tx) => {
    const order = await tx.get('SELECT id, status FROM orders WHERE id = ?', [orderId]);
    if (!order) throw new HttpError(404, '订单不存在');
    if (!['shipped', 'completed'].includes(order.status)) {
      throw new HttpError(400, '当前订单状态不可追加物流节点');
    }
    await insertShipmentEvent(tx, order.id, { eventTime: time, description: descriptionText, createdBy });
    return order.id;
  });
}

// 订单详情出参：未发货时 carrier/tracking_no/shipped_at 为 null（列默认）、节点为空数组
async function attachShipment(order, tx = db) {
  order.shipment_events = await listShipmentEvents(order.id, tx);
  return order;
}

module.exports = {
  MAX_EVENTS_PER_ORDER,
  normalizeCarrier,
  normalizeTrackingNo,
  normalizeEventTime,
  normalizeDescription,
  listShipmentEvents,
  insertShipmentEvent,
  shipOrder,
  addShipmentEvent,
  attachShipment,
};
