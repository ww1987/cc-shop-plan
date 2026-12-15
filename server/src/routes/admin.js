const express = require('express');
const db = require('../db');
const { authRequired, adminRequired } = require('../middleware/auth');

const router = express.Router();
router.use(authRequired, adminRequired);

// ---------- 商品管理 ----------
router.post('/products', (req, res) => {
  const { name, description = '', price, stock = 0, image_url = '', category_id = null } = req.body || {};
  if (!name || price === undefined || price === null) {
    return res.status(400).json({ code: 400, message: '商品名称与价格为必填' });
  }
  const info = db
    .prepare(
      'INSERT INTO products (name, description, price, stock, image_url, category_id) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(name, description, Number(price), Number(stock), image_url, category_id || null);
  res.json({ code: 0, data: db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid) });
});

router.put('/products/:id', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ code: 404, message: '商品不存在' });
  const { name, description, price, stock, image_url, category_id } = req.body || {};
  db.prepare(
    `UPDATE products SET name = ?, description = ?, price = ?, stock = ?, image_url = ?, category_id = ?
     WHERE id = ?`
  ).run(
    name ?? product.name,
    description ?? product.description,
    price !== undefined ? Number(price) : product.price,
    stock !== undefined ? Number(stock) : product.stock,
    image_url ?? product.image_url,
    category_id !== undefined ? category_id || null : product.category_id,
    product.id
  );
  res.json({ code: 0, data: db.prepare('SELECT * FROM products WHERE id = ?').get(product.id) });
});

router.delete('/products/:id', (req, res) => {
  const info = db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ code: 404, message: '商品不存在' });
  res.json({ code: 0, data: true });
});

// ---------- 分类管理 ----------
router.post('/categories', (req, res) => {
  const { name, slug } = req.body || {};
  if (!name || !slug) return res.status(400).json({ code: 400, message: '名称与标识为必填' });
  try {
    const info = db.prepare('INSERT INTO categories (name, slug) VALUES (?, ?)').run(name, slug);
    res.json({ code: 0, data: db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid) });
  } catch (e) {
    res.status(409).json({ code: 409, message: '分类名称或标识已存在' });
  }
});

router.put('/categories/:id', (req, res) => {
  const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  if (!category) return res.status(404).json({ code: 404, message: '分类不存在' });
  const { name, slug } = req.body || {};
  try {
    db.prepare('UPDATE categories SET name = ?, slug = ? WHERE id = ?').run(
      name ?? category.name,
      slug ?? category.slug,
      category.id
    );
    res.json({ code: 0, data: db.prepare('SELECT * FROM categories WHERE id = ?').get(category.id) });
  } catch (e) {
    res.status(409).json({ code: 409, message: '分类名称或标识已存在' });
  }
});

router.delete('/categories/:id', (req, res) => {
  const info = db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ code: 404, message: '分类不存在' });
  res.json({ code: 0, data: true });
});

// ---------- 订单管理 ----------
router.get('/orders', (req, res) => {
  const orders = db
    .prepare(
      `SELECT o.*, u.username FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC`
    )
    .all();
  for (const o of orders) {
    o.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id);
  }
  res.json({ code: 0, data: orders });
});

router.put('/orders/:id/status', (req, res) => {
  const { status } = req.body || {};
  const transitions = {
    pending: ['paid', 'cancelled'],
    paid: ['shipped'],
    shipped: ['completed'],
    completed: [],
    cancelled: [],
  };
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });
  if (!transitions[order.status]?.includes(status)) {
    return res.status(400).json({ code: 400, message: `订单无法从 ${order.status} 变更为 ${status}` });
  }
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, order.id);
  res.json({ code: 0, data: db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) });
});

module.exports = router;
