const db = require('../db');
const { shanghaiToday, addDays } = require('./boarding');

const AFTER_SALE_TYPES = ['refund_only', 'return_refund'];
const AFTER_SALE_STATUSES = ['applied', 'approved', 'rejected', 'refunded', 'cancelled', 'closed'];
// 未关闭的售后：同一订单行不可重复申请（与生成列唯一键保持一致；closed 不占用唯一键）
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
  closed: '已关闭',
};

const REFUND_WINDOW_DAYS = 7;

// completed_at 为 UTC 时间，按 Asia/Shanghai 自然日计算截止日期
function shanghaiDateOf(utcDatetime) {
  if (!utcDatetime) return null;
  const timestamp = Date.parse(`${String(utcDatetime).replace(' ', 'T')}Z`);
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

// 已实际退款（含关闭）的历史累计：用于重开校验与审批上限
const REFUNDED_STATUSES = ['refunded', 'closed'];

async function sumRefundedCents(orderItemId, tx = db) {
  const row = await tx.get(
    `SELECT COALESCE(SUM(refund_cents), 0) AS refunded
     FROM after_sales
     WHERE order_item_id = ? AND status IN (${REFUNDED_STATUSES.map(() => '?').join(', ')})`,
    [orderItemId, ...REFUNDED_STATUSES]
  );
  return Number(row.refunded) || 0;
}

async function serializeAfterSale(row, tx = db) {
  const { active_item_flag: activeItemFlag, ...rest } = row;
  const approver = row.reviewed_by
    ? await tx.get('SELECT username FROM users WHERE id = ?', [row.reviewed_by])
    : null;
  let evidenceUrls = [];
  if (Array.isArray(row.evidence_urls)) {
    // mysql2 会把 JSON 列自动解析为数组
    evidenceUrls = row.evidence_urls;
  } else {
    try {
      const parsed = JSON.parse(row.evidence_urls || '[]');
      if (Array.isArray(parsed)) evidenceUrls = parsed;
    } catch (e) {
      evidenceUrls = [];
    }
  }
  // 兼容旧字段：单图 evidence_url 仍返回；数组为空时用旧字段兜底
  if (!evidenceUrls.length && row.evidence_url) evidenceUrls = [row.evidence_url];
  // S4-A1：累计退款口径（含 refunded/closed），剩余可退 = 行实付 − 已累计退款
  const itemAmountCents = Number(row.item_amount_cents) || 0;
  const refundedCents = await sumRefundedCents(row.order_item_id, tx);
  return {
    ...rest,
    evidence_urls: evidenceUrls,
    approver_name: approver ? approver.username : null,
    type_label: TYPE_LABELS[row.type] || row.type,
    status_label: STATUS_LABELS[row.status] || row.status,
    can_cancel: row.status === 'applied',
    refunded_cents: refundedCents,
    refundable_cents: Math.max(0, itemAmountCents - refundedCents),
  };
}

async function getAfterSale(id, userId, tx = db) {
  const sql =
    userId === undefined
      ? 'SELECT * FROM after_sales WHERE id = ?'
      : 'SELECT * FROM after_sales WHERE id = ? AND user_id = ?';
  const params = userId === undefined ? [id] : [id, userId];
  return tx.get(sql, params);
}

// 订单行最新一条售后摘要（订单详情使用）
async function latestAfterSaleForItem(orderItemId, tx = db) {
  const row = await tx.get('SELECT * FROM after_sales WHERE order_item_id = ? ORDER BY id DESC LIMIT 1', [
    orderItemId,
  ]);
  if (!row) return null;
  return {
    id: row.id,
    after_sale_no: row.after_sale_no,
    status: row.status,
    status_label: STATUS_LABELS[row.status] || row.status,
    type: row.type,
    type_label: TYPE_LABELS[row.type] || row.type,
    refund_cents: row.refund_cents,
    applied_at: row.applied_at,
    refunded_at: row.refunded_at,
  };
}

async function findActiveAfterSale(orderItemId, tx = db) {
  const placeholders = ACTIVE_AFTER_SALE_STATUSES.map(() => '?').join(', ');
  return tx.get(`SELECT * FROM after_sales WHERE order_item_id = ? AND status IN (${placeholders})`, [
    orderItemId,
    ...ACTIVE_AFTER_SALE_STATUSES,
  ]);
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

// 售后号唯一，极小概率冲突时重试；同一订单行活跃唯一冲突直接抛出
async function insertAfterSale(
  {
    orderId,
    orderItemId,
    userId,
    productId,
    productName,
    quantity,
    itemAmountCents,
    type,
    reason,
    evidenceUrl = '',
    evidenceUrls = [],
  },
  tx = db
) {
  const urls = evidenceUrls.length ? evidenceUrls : evidenceUrl ? [evidenceUrl] : [];
  const legacyEvidenceUrl = evidenceUrl || urls[0] || '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const info = await tx.run(
        `INSERT INTO after_sales
           (after_sale_no, order_id, order_item_id, user_id, product_id, product_name, quantity,
            item_amount_cents, type, reason, evidence_url, evidence_urls, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'applied')`,
        [
          genAfterSaleNo(),
          orderId,
          orderItemId,
          userId,
          productId,
          productName,
          quantity,
          itemAmountCents,
          type,
          reason,
          legacyEvidenceUrl,
          JSON.stringify(urls),
        ]
      );
      return info.insertId;
    } catch (e) {
      if (!db.isDuplicate(e)) throw e;
      // 同一订单行的生成列唯一键冲突不能重试，交由调用方映射为「售后处理中」
      if (String(e.key || '').includes('active_item')) throw e;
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
  REFUNDED_STATUSES,
  TYPE_LABELS,
  STATUS_LABELS,
  REFUND_WINDOW_DAYS,
  refundDeadline,
  isWithinRefundWindow,
  sumRefundedCents,
  serializeAfterSale,
  getAfterSale,
  latestAfterSaleForItem,
  findActiveAfterSale,
  insertAfterSale,
};
