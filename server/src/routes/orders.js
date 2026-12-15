const express = require('express');
const db = require('../db');
const { authRequired } = require('../middleware/auth');

const router = express.Router();
router.use(authRequired);

function getOrderWithItems(orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return null;
  order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  return order;
}

function genOrderNo() {
  return `SO${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

router.post('/', (req, res) => {
  const address = (req.body.address || '').trim();
  if (!address) return res.status(400).json({ code: 400, message: '请填写收货地址' });

  const cart = db
    .prepare(
      `SELECT ci.product_id, ci.quantity, p.name, p.price, p.stock
       FROM cart_items ci JOIN products p ON p.id = ci.product_id
       WHERE ci.user_id = ?`
    )
    .all(req.user.id);
  if (!cart.length) return res.status(400).json({ code: 400, message: '购物车为空' });

  for (const item of cart) {
    if (item.quantity > item.stock) {
      return res.status(400).json({ code: 400, message: `「${item.name}」库存不足` });
    }
  }

  const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);

  const createOrder = db.transaction(() => {
    const info = db
      .prepare('INSERT INTO orders (order_no, user_id, status, total_amount, address) VALUES (?, ?, ?, ?, ?)')
      .run(genOrderNo(), req.user.id, 'pending', total, address);
    const orderId = info.lastInsertRowid;

    const insertItem = db.prepare(
      'INSERT INTO order_items (order_id, product_id, product_name, price, quantity) VALUES (?, ?, ?, ?, ?)'
    );
    const decStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
    for (const item of cart) {
      insertItem.run(orderId, item.product_id, item.name, item.price, item.quantity);
      decStock.run(item.quantity, item.product_id);
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(req.user.id);
    return orderId;
  });

  const orderId = createOrder();
  res.json({ code: 0, data: getOrderWithItems(orderId) });
});

router.get('/', (req, res) => {
  const orders = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC')
    .all(req.user.id);
  for (const o of orders) {
    o.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id);
  }
  res.json({ code: 0, data: orders });
});

router.get('/:id', (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });
  order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  res.json({ code: 0, data: order });
});

router.post('/:id/pay', (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });
  if (order.status !== 'pending') {
    return res.status(400).json({ code: 400, message: '当前订单状态不可支付' });
  }
  db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").run(order.id);
  res.json({ code: 0, data: getOrderWithItems(order.id) });
});

router.post('/:id/cancel', (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });
  if (order.status !== 'pending') {
    return res.status(400).json({ code: 400, message: '只有待支付订单可以取消' });
  }
  const cancel = db.transaction(() => {
    db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(order.id);
    const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
    const restore = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?');
    for (const item of items) {
      if (item.product_id) restore.run(item.quantity, item.product_id);
    }
  });
  cancel();
  res.json({ code: 0, data: getOrderWithItems(order.id) });
});

module.exports = router;
