const db = require('../db');
const { shanghaiToday, addDays, toYuan } = require('./boarding');

const AFTER_SALE_TYPES = ['refund_only', 'return_refund'];
const AFTER_SALE_STATUSES = ['applied', 'approved', 'rejected', 'refunded', 'cancelled'];
// 未关闭的售后：同一订单行不可重复申请（与部分唯一索引保持一致）
const ACTIVE_AFTER_SALE_STATUSES = ['applied', 'approved', 'refunded'];

const TYPE_LABELS = {
  refund_only: '仅退款',
  return_refund: '退货退款',
};

const STATUS_LABELS = {
  applied: '待处理',
  approved: '已同意',
  rejected: '已拒绝',
  refunded: '已退款',
  cancelled: '已撤销',
};

const REFUND_WINDOW_DAYS = 7;

// completed_at 为 SQLite UTC 时间，按 Asia/Shanghai 自然日计算截止日期
function shanghaiDateOf(sqliteDatetime) {
  if (!sqliteDatetime) return null;
  const timestamp = Date.parse(`${String(sqliteDatetime).replace(' ', 'T')}Z`);
  if (Number.isNaN(timestamp)) return null;
  return new Date(timestamp + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function refundDeadline(completedAt) {
  const completedDate = shanghaiDateOf(completedAt);
  return completedDate ? addDays(completedDate, REFUND_WINDOW_DAYS) : null;
}

// 7 天为自然日，含第 7 天：今天 <= 完成日 + 7；完成时间缺失时保守拒绝，不放行无限期申请
function isWithinRefundWindow(order, today = shanghaiToday()) {
  const deadline = refundDeadline(order.completed_at);
  if (!deadline) return false;
  return today <= deadline;
}

function serializeAfterSale(row) {
  const { item_amount_cents: itemAmountCents, refund_cents: refundCents } = row;
  const approver = row.reviewed_by
    ? db.prepare('SELECT username FROM users WHERE id = ?').get(row.reviewed_by)
    : null;
  return {
    ...row,
    item_amount: toYuan(itemAmountCents),
    refund: refundCents === null || refundCents === undefined ? null : toYuan(refundCents),
    approver_name: approver ? approver.username : null,
    type_label: TYPE_LABELS[row.type] || row.type,
    status_label: STATUS_LABELS[row.status] || row.status,
    can_cancel: row.status === 'applied',
  };
}

function getAfterSale(id, userId) {
  const sql =
    userId === undefined
      ? 'SELECT * FROM after_sales WHERE id = ?'
      : 'SELECT * FROM after_sales WHERE id = ? AND user_id = ?';
  return userId === undefined
    ? db.prepare(sql).get(id)
    : db.prepare(sql).get(id, userId);
}

// 订单行最新一条售后摘要（订单详情使用）
function latestAfterSaleForItem(orderItemId) {
  const row = db
    .prepare('SELECT * FROM after_sales WHERE order_item_id = ? ORDER BY id DESC LIMIT 1')
    .get(orderItemId);
  if (!row) return null;
  return {
    id: row.id,
    after_sale_no: row.after_sale_no,
    status: row.status,
    status_label: STATUS_LABELS[row.status] || row.status,
    type: row.type,
    type_label: TYPE_LABELS[row.type] || row.type,
    refund_cents: row.refund_cents,
    refund: row.refund_cents === null ? null : toYuan(row.refund_cents),
    applied_at: row.applied_at,
    refunded_at: row.refunded_at,
  };
}

function findActiveAfterSale(orderItemId) {
  const placeholders = ACTIVE_AFTER_SALE_STATUSES.map(() => '?').join(', ');
  return db
    .prepare(`SELECT * FROM after_sales WHERE order_item_id = ? AND status IN (${placeholders})`)
    .get(orderItemId, ...ACTIVE_AFTER_SALE_STATUSES);
}

function genAfterSaleNo() {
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
  return `AS${stamp}${pad(Math.floor(Math.random() * 1e6), 6)}`;
}

// 售后号唯一，极小概率冲突时重试
function insertAfterSale(values) {
  const insert = db.prepare(
    `INSERT INTO after_sales
       (after_sale_no, order_id, order_item_id, user_id, product_id, product_name, quantity,
        item_amount_cents, type, reason, evidence_url, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'applied')`
  );
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return insert.run(genAfterSaleNo(), ...values).lastInsertRowid;
    } catch (e) {
      if (e.code !== 'SQLITE_CONSTRAINT_UNIQUE') throw e;
      // 同一订单行的部分唯一索引冲突不能重试，交由调用方映射为「售后处理中」
      if (String(e.message).includes('order_item_id')) throw e;
    }
  }
  const error = new Error('售后单号生成失败，请稍后重试');
  error.status = 500;
  throw error;
}

module.exports = {
  AFTER_SALE_TYPES,
  AFTER_SALE_STATUSES,
  ACTIVE_AFTER_SALE_STATUSES,
  TYPE_LABELS,
  STATUS_LABELS,
  REFUND_WINDOW_DAYS,
  refundDeadline,
  isWithinRefundWindow,
  serializeAfterSale,
  getAfterSale,
  latestAfterSaleForItem,
  findActiveAfterSale,
  insertAfterSale,
};
