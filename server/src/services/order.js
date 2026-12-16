const db = require('../db');

const ORDER_STATUSES = ['pending', 'paid', 'shipped', 'completed', 'cancelled'];

const TRANSITIONS = {
  pending: ['paid', 'cancelled'],
  paid: ['shipped'],
  shipped: ['completed'],
  completed: [],
  cancelled: [],
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getOrderWithItems(orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return null;
  order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  return order;
}

function findOrder(orderId, userId) {
  if (userId === undefined) {
    return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  }
  return db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(orderId, userId);
}

// 回补订单占用的库存，只能在取消事务内调用一次
function restoreStock(orderId) {
  const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(orderId);
  const restore = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?');
  for (const item of items) {
    if (item.product_id) restore.run(item.quantity, item.product_id);
  }
}

/**
 * 统一的订单状态流转入口：用户支付/取消与管理端流转共用。
 * userId 传入时按用户隔离（用户侧），不传时按管理员视角查询。
 * 流转到 cancelled 时在同一事务内回补库存。
 */
function changeStatus(orderId, nextStatus, { userId } = {}) {
  if (!ORDER_STATUSES.includes(nextStatus)) {
    throw new HttpError(400, `未知的订单状态：${nextStatus}`);
  }

  const run = db.transaction(() => {
    const order = findOrder(orderId, userId);
    if (!order) throw new HttpError(404, '订单不存在');

    if (!(TRANSITIONS[order.status] || []).includes(nextStatus)) {
      const message =
        nextStatus === 'cancelled'
          ? '只有待支付订单可以取消'
          : nextStatus === 'paid'
            ? '当前订单状态不可支付'
            : `订单无法从 ${order.status} 变更为 ${nextStatus}`;
      throw new HttpError(400, message);
    }

    // 完成时间落库，作为售后 7 天时限基准
    const updateSql =
      nextStatus === 'completed'
        ? "UPDATE orders SET status = ?, completed_at = datetime('now') WHERE id = ? AND status = ?"
        : 'UPDATE orders SET status = ? WHERE id = ? AND status = ?';
    const info = db.prepare(updateSql).run(nextStatus, order.id, order.status);
    if (!info.changes) {
      throw new HttpError(409, '订单状态已被其他操作变更，请刷新后重试');
    }

    if (nextStatus === 'cancelled') restoreStock(order.id);
    return order.id;
  });

  return run();
}

module.exports = {
  HttpError,
  ORDER_STATUSES,
  TRANSITIONS,
  getOrderWithItems,
  changeStatus,
};
