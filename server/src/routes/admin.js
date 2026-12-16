const express = require('express');
const db = require('../db');
const { authRequired, adminRequired } = require('../middleware/auth');
const { HttpError, ORDER_STATUSES, getOrderWithItems, changeStatus } = require('../services/order');

const router = express.Router();
router.use(authRequired, adminRequired);

const MAX_PAGE_SIZE = 100;

const PRODUCT_STATUSES = ['on_sale', 'off_shelf', 'deleted'];
const SELLABLE_STATUSES = ['on_sale', 'off_shelf'];
const SPECIES = ['dog', 'cat', 'all'];
const STAGES = ['puppy', 'adult', 'senior', 'all'];

// ---------- 入参校验 ----------
function normalizeText(value, { field, max, required = false }) {
  if (typeof value !== 'string') {
    throw new HttpError(400, `${field}必须是字符串`);
  }
  const text = value.trim();
  if (required && !text) throw new HttpError(400, `${field}不能为空`);
  if (text.length > max) throw new HttpError(400, `${field}不能超过 ${max} 个字符`);
  return text;
}

function normalizePrice(value, { required = false } = {}) {
  if ((value === undefined || value === null || value === '') && !required) return undefined;
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0 || price > 9999999) {
    throw new HttpError(400, '价格必须是 0 到 9999999 之间的数字');
  }
  const cents = Math.round(price * 100);
  if (Math.abs(price * 100 - cents) > 1e-6) {
    throw new HttpError(400, '价格最多保留两位小数');
  }
  return cents / 100;
}

function normalizeStock(value, { required = false } = {}) {
  if ((value === undefined || value === null || value === '') && !required) return undefined;
  const stock = Number(value);
  if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) {
    throw new HttpError(400, '库存必须是 0 到 1000000 之间的整数');
  }
  return stock;
}

function normalizeCategoryId(value) {
  if (value === undefined || value === null || value === '') return null;
  const categoryId = Number(value);
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    throw new HttpError(400, '分类 ID 不合法');
  }
  const exists = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
  if (!exists) throw new HttpError(400, '分类不存在');
  return categoryId;
}

function normalizeEnum(value, allowed, field) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new HttpError(400, `${field}取值不合法，可选：${allowed.join(' / ')}`);
  }
  return value;
}

function normalizeShelfLifeDays(value) {
  if (value === undefined || value === null || value === '') return null;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > 36500) {
    throw new HttpError(400, '保质期必须是 1 到 36500 之间的整数（天）');
  }
  return days;
}

function getProduct(id) {
  return db
    .prepare(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM products p LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.id = ?`
    )
    .get(id);
}

function isUniqueError(e) {
  return e && e.code === 'SQLITE_CONSTRAINT_UNIQUE';
}

// ---------- 商品管理 ----------
router.get('/products', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  const where = [];
  const params = [];
  const { status } = req.query;
  if (status !== undefined && status !== '') {
    if (!PRODUCT_STATUSES.includes(status)) throw new HttpError(400, '未知的商品状态');
    where.push('p.status = ?');
    params.push(status);
  } else {
    // 默认不返回已软删除商品，需要时显式传 status=deleted
    where.push("p.status != 'deleted'");
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const total = db.prepare(`SELECT COUNT(*) AS n FROM products p ${whereSql}`).get(...params).n;
  const list = db
    .prepare(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug
       FROM products p LEFT JOIN categories c ON c.id = p.category_id
       ${whereSql} ORDER BY p.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);

  res.json({ code: 0, data: { list, total, page, pageSize } });
});

router.post('/products', (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '商品名称', max: 120, required: true });
  const price = normalizePrice(body.price, { required: true });
  const stock = body.stock === undefined ? 0 : normalizeStock(body.stock);
  const description = body.description === undefined ? '' : normalizeText(body.description, { field: '商品描述', max: 2000 });
  const imageUrl = body.image_url === undefined ? '' : normalizeText(body.image_url, { field: '图片地址', max: 500 });
  const categoryId = normalizeCategoryId(body.category_id);
  const species = body.species === undefined ? 'all' : normalizeEnum(body.species, SPECIES, '适用物种');
  const stage = body.stage === undefined ? 'all' : normalizeEnum(body.stage, STAGES, '适用阶段');
  const brand = body.brand === undefined ? '' : normalizeText(body.brand, { field: '品牌', max: 50 });
  const shelfLifeDays = normalizeShelfLifeDays(body.shelf_life_days);
  const status = body.status === undefined ? 'on_sale' : normalizeEnum(body.status, SELLABLE_STATUSES, '商品状态');

  const info = db
    .prepare(
      `INSERT INTO products
         (name, description, price, stock, image_url, category_id, species, stage, brand, shelf_life_days, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(name, description, price, stock, imageUrl, categoryId, species, stage, brand, shelfLifeDays, status);
  res.json({ code: 0, data: getProduct(info.lastInsertRowid) });
});

router.put('/products/:id', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product || product.status === 'deleted') {
    return res.status(404).json({ code: 404, message: '商品不存在' });
  }

  const body = req.body || {};
  const name =
    body.name === undefined
      ? product.name
      : normalizeText(body.name, { field: '商品名称', max: 120, required: true });
  const price = normalizePrice(body.price) ?? product.price;
  const stock = normalizeStock(body.stock) ?? product.stock;
  const description =
    body.description === undefined
      ? product.description
      : normalizeText(body.description, { field: '商品描述', max: 2000 });
  const imageUrl =
    body.image_url === undefined
      ? product.image_url
      : normalizeText(body.image_url, { field: '图片地址', max: 500 });
  const categoryId =
    body.category_id === undefined ? product.category_id : normalizeCategoryId(body.category_id);
  const species =
    body.species === undefined ? product.species : normalizeEnum(body.species, SPECIES, '适用物种');
  const stage =
    body.stage === undefined ? product.stage : normalizeEnum(body.stage, STAGES, '适用阶段');
  const brand =
    body.brand === undefined ? product.brand : normalizeText(body.brand, { field: '品牌', max: 50 });
  const shelfLifeDays =
    body.shelf_life_days === undefined
      ? product.shelf_life_days
      : normalizeShelfLifeDays(body.shelf_life_days);
  const status =
    body.status === undefined ? product.status : normalizeEnum(body.status, SELLABLE_STATUSES, '商品状态');

  db.prepare(
    `UPDATE products
     SET name = ?, description = ?, price = ?, stock = ?, image_url = ?, category_id = ?,
         species = ?, stage = ?, brand = ?, shelf_life_days = ?, status = ?
     WHERE id = ?`
  ).run(
    name,
    description,
    price,
    stock,
    imageUrl,
    categoryId,
    species,
    stage,
    brand,
    shelfLifeDays,
    status,
    product.id
  );
  res.json({ code: 0, data: getProduct(product.id) });
});

// 软删除：仅置状态，保留历史订单快照与购物车引用
router.delete('/products/:id', (req, res) => {
  const info = db
    .prepare("UPDATE products SET status = 'deleted' WHERE id = ? AND status != 'deleted'")
    .run(req.params.id);
  if (!info.changes) return res.status(404).json({ code: 404, message: '商品不存在' });
  res.json({ code: 0, data: { id: Number(req.params.id), status: 'deleted' } });
});

// ---------- 分类管理 ----------
function normalizeSlug(value) {
  const slug = normalizeText(value, { field: '分类标识', max: 50, required: true });
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new HttpError(400, '分类标识只能包含小写字母、数字和连字符');
  }
  return slug;
}

router.post('/categories', (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '分类名称', max: 50, required: true });
  const slug = normalizeSlug(body.slug ?? '');
  try {
    const info = db.prepare('INSERT INTO categories (name, slug) VALUES (?, ?)').run(name, slug);
    res.json({ code: 0, data: db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '分类名称或标识已存在');
    throw e;
  }
});

router.put('/categories/:id', (req, res) => {
  const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  if (!category) return res.status(404).json({ code: 404, message: '分类不存在' });

  const body = req.body || {};
  const name =
    body.name === undefined
      ? category.name
      : normalizeText(body.name, { field: '分类名称', max: 50, required: true });
  const slug = body.slug === undefined ? category.slug : normalizeSlug(body.slug);
  try {
    db.prepare('UPDATE categories SET name = ?, slug = ? WHERE id = ?').run(name, slug, category.id);
    res.json({ code: 0, data: db.prepare('SELECT * FROM categories WHERE id = ?').get(category.id) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '分类名称或标识已存在');
    throw e;
  }
});

router.delete('/categories/:id', (req, res) => {
  const category = db.prepare('SELECT id FROM categories WHERE id = ?').get(req.params.id);
  if (!category) return res.status(404).json({ code: 404, message: '分类不存在' });

  // 有未删除商品的分类不允许删除，避免商品变成"未分类"
  const used = db
    .prepare("SELECT COUNT(*) AS n FROM products WHERE category_id = ? AND status != 'deleted'")
    .get(category.id).n;
  if (used > 0) throw new HttpError(409, '该分类下仍有商品，无法删除');

  db.prepare('DELETE FROM categories WHERE id = ?').run(category.id);
  res.json({ code: 0, data: true });
});

// ---------- 订单管理 ----------
router.get('/orders', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  const where = [];
  const params = [];
  const { status } = req.query;
  if (status !== undefined && status !== '') {
    if (!ORDER_STATUSES.includes(status)) throw new HttpError(400, '未知的订单状态');
    where.push('o.status = ?');
    params.push(status);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = db
    .prepare(`SELECT COUNT(*) AS n FROM orders o ${whereSql}`)
    .get(...params).n;
  const list = db
    .prepare(
      `SELECT o.*, u.username FROM orders o JOIN users u ON u.id = o.user_id
       ${whereSql} ORDER BY o.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  for (const order of list) {
    order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  }

  res.json({ code: 0, data: { list, total, page, pageSize } });
});

router.put('/orders/:id/status', (req, res) => {
  const { status } = req.body || {};
  if (typeof status !== 'string') {
    throw new HttpError(400, '请提供订单状态');
  }
  const orderId = changeStatus(req.params.id, status);
  res.json({ code: 0, data: getOrderWithItems(orderId) });
});

module.exports = router;
