const express = require('express');
const db = require('../db');
const { authRequired } = require('../middleware/auth');
const { HttpError, ORDER_STATUSES, getOrderWithItems, changeStatus } = require('../services/order');
const { latestAfterSaleForItem } = require('../services/afterSale');

const router = express.Router();
router.use(authRequired);

const MAX_PAGE_SIZE = 50;
const MAX_ADDRESS_LENGTH = 200;

const toCents = (value) => Math.round(Number(value) * 100);

function parsePaging(query, defaultPageSize = 10) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, parseInt(query.pageSize, 10) || defaultPageSize)
  );
  return { page, pageSize };
}

function parseStatusFilter(status) {
  if (status === undefined || status === '') return null;
  if (!ORDER_STATUSES.includes(status)) throw new HttpError(400, '未知的订单状态');
  return status;
}

function genOrderNo() {
  const now = new Date();
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
  return `SO${stamp}${pad(Math.floor(Math.random() * 1e6), 6)}`;
}

// 订单号带唯一约束，极小概率冲突时重新生成，避免把 500 抛给用户
function insertOrder(userId, totalAmount, address) {
  const insert = db.prepare(
    'INSERT INTO orders (order_no, user_id, status, total_amount, address) VALUES (?, ?, ?, ?, ?)'
  );
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return insert.run(genOrderNo(), userId, 'pending', totalAmount, address).lastInsertRowid;
    } catch (e) {
      if (e.code !== 'SQLITE_CONSTRAINT_UNIQUE') throw e;
    }
  }
  throw new HttpError(500, '订单号生成失败，请稍后重试');
}

router.post('/', (req, res) => {
  const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
  if (!address) throw new HttpError(400, '请填写收货地址');
  if (address.length > MAX_ADDRESS_LENGTH) {
    throw new HttpError(400, `收货地址不能超过 ${MAX_ADDRESS_LENGTH} 个字符`);
  }

  const createOrder = db.transaction(() => {
    const cart = db
      .prepare(
        `SELECT ci.product_id, ci.quantity, p.name, p.price, p.stock, p.status
         FROM cart_items ci JOIN products p ON p.id = ci.product_id
         WHERE ci.user_id = ?`
      )
      .all(req.user.id);
    if (!cart.length) throw new HttpError(400, '购物车为空');

    const totalCents = cart.reduce((sum, item) => sum + toCents(item.price) * item.quantity, 0);
    const orderId = insertOrder(req.user.id, totalCents / 100, address);

    const insertItem = db.prepare(
      'INSERT INTO order_items (order_id, product_id, product_name, price, quantity) VALUES (?, ?, ?, ?, ?)'
    );
    const decStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?');
    for (const item of cart) {
      if (item.status !== 'on_sale') throw new HttpError(400, `「${item.name}」已下架`);
      const info = decStock.run(item.quantity, item.product_id, item.quantity);
      if (!info.changes) throw new HttpError(400, `「${item.name}」库存不足`);
      insertItem.run(orderId, item.product_id, item.name, toCents(item.price) / 100, item.quantity);
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(req.user.id);
    return orderId;
  });

  const orderId = createOrder();
  res.json({ code: 0, data: getOrderWithItems(orderId) });
});

router.get('/', (req, res) => {
  const { page, pageSize } = parsePaging(req.query);
  const status = parseStatusFilter(req.query.status);

  const where = ['user_id = ?'];
  const params = [req.user.id];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const total = db.prepare(`SELECT COUNT(*) AS n FROM orders ${whereSql}`).get(...params).n;
  const list = db
    .prepare(`SELECT * FROM orders ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  for (const order of list) {
    order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  }

  res.json({ code: 0, data: { list, total, page, pageSize } });
});

router.get('/:id', (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });
  order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  // 订单详情携带每个商品行的最新售后摘要，便于前端展示入口与进度
  for (const item of order.items) {
    item.after_sale = latestAfterSaleForItem(item.id);
  }
  res.json({ code: 0, data: order });
});

router.post('/:id/pay', (req, res) => {
  const orderId = changeStatus(req.params.id, 'paid', { userId: req.user.id });
  res.json({ code: 0, data: getOrderWithItems(orderId) });
});

router.post('/:id/cancel', (req, res) => {
  const orderId = changeStatus(req.params.id, 'cancelled', { userId: req.user.id });
  res.json({ code: 0, data: getOrderWithItems(orderId) });
});

module.exports = router;
