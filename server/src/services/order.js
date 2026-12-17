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
  constructor(status, message, data) {
    super(message);
    this.status = status;
    if (data !== undefined) this.data = data;
  }
}

async function getOrderWithItems(orderId, tx = db) {
  const order = await tx.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return null;
  order.items = await tx.all('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
  // P-08：运费单列，商品金额 = 总额 − 运费（退款不退运费）
  order.goods_cents = order.total_cents - (order.freight_cents || 0);
  order.freight_cents = order.freight_cents || 0;
  return order;
}

async function findOrder(orderId, userId, tx = db) {
  if (userId === undefined) {
    return tx.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  }
  return tx.get('SELECT * FROM orders WHERE id = ? AND user_id = ?', [orderId, userId]);
}

// 回补订单占用的库存，只能在取消事务内调用一次
async function restoreStock(orderId, tx = db) {
  const items = await tx.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);
  for (const item of items) {
    if (item.product_id) {
      await tx.run('UPDATE products SET stock = stock + ? WHERE id = ?', [item.quantity, item.product_id]);
    }
  }
}

/**
 * 统一的订单状态流转入口：用户支付/取消与管理端流转共用。
 * userId 传入时按用户隔离（用户侧），不传时按管理员视角查询。
 * 流转到 cancelled 时在同一事务内回补库存。
 */
async function changeStatus(orderId, nextStatus, { userId } = {}) {
  if (!ORDER_STATUSES.includes(nextStatus)) {
    throw new HttpError(400, `未知的订单状态：${nextStatus}`);
  }

  return db.withTransaction(async (tx) => {
    const order = await findOrder(orderId, userId, tx);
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
        ? 'UPDATE orders SET status = ?, completed_at = UTC_TIMESTAMP() WHERE id = ? AND status = ?'
        : 'UPDATE orders SET status = ? WHERE id = ? AND status = ?';
    const info = await tx.run(updateSql, [nextStatus, order.id, order.status]);
    if (!info.affectedRows) {
      throw new HttpError(409, '订单状态已被其他操作变更，请刷新后重试');
    }

    if (nextStatus === 'cancelled') await restoreStock(order.id, tx);
    return order.id;
  });
}

module.exports = {
  HttpError,
  ORDER_STATUSES,
  TRANSITIONS,
  getOrderWithItems,
  changeStatus,
};
