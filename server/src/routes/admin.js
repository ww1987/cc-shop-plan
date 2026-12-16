const express = require('express');
const db = require('../db');
const { authRequired, adminRequired } = require('../middleware/auth');
const { HttpError, ORDER_STATUSES, getOrderWithItems, changeStatus } = require('../services/order');
const B = require('../services/boarding');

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

// ---------- 寄养：房型与房态日历 ----------
function normalizeId(value, field) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${field}不合法`);
  return id;
}

function normalizeTotalCount(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0 || count > 999) {
    throw new HttpError(400, '可售总数必须是 0 到 999 之间的整数');
  }
  return count;
}

function getAdminRoomType(id) {
  const roomType = db
    .prepare(
      `SELECT rt.*, s.name AS store_name FROM boarding_room_types rt
       JOIN stores s ON s.id = rt.store_id WHERE rt.id = ?`
    )
    .get(id);
  if (!roomType) throw new HttpError(404, '房型不存在');
  return roomType;
}

router.get('/boarding/room-types', (req, res) => {
  const where = [];
  const params = [];
  if (req.query.storeId !== undefined && req.query.storeId !== '') {
    where.push('rt.store_id = ?');
    params.push(normalizeId(req.query.storeId, '门店 ID'));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const list = db
    .prepare(
      `SELECT rt.*, s.name AS store_name,
         (SELECT MIN(available_count) FROM boarding_inventory i
           WHERE i.room_type_id = rt.id AND i.stay_date >= ? AND i.stay_date <= ?) AS min_available_next7
       FROM boarding_room_types rt JOIN stores s ON s.id = rt.store_id
       ${whereSql} ORDER BY rt.store_id, rt.id`
    )
    .all(B.shanghaiToday(), B.addDays(B.shanghaiToday(), 6), ...params)
    .map((roomType) => ({ ...roomType, daily_price: B.toYuan(roomType.daily_price_cents) }));
  res.json({ code: 0, data: list });
});

router.get('/boarding/inventory', (req, res) => {
  const roomTypeId = normalizeId(req.query.roomTypeId, '房型 ID');
  const roomType = getAdminRoomType(roomTypeId);

  const today = B.shanghaiToday();
  const from = req.query.from === undefined || req.query.from === '' ? today : req.query.from;
  const to = req.query.to === undefined || req.query.to === '' ? B.addDays(from, 29) : req.query.to;
  if (!B.isValidDateString(from)) throw new HttpError(400, 'from 格式不正确，应为 YYYY-MM-DD');
  if (!B.isValidDateString(to)) throw new HttpError(400, 'to 格式不正确，应为 YYYY-MM-DD');
  const span = B.diffDays(from, to) + 1;
  if (span <= 0) throw new HttpError(400, 'to 必须不早于 from');
  if (span > 90) throw new HttpError(400, '房态区间最多 90 天');

  const rows = db
    .prepare(
      `SELECT stay_date, total_count, available_count, price_cents FROM boarding_inventory
       WHERE room_type_id = ? AND stay_date >= ? AND stay_date <= ?`
    )
    .all(roomTypeId, from, to);
  const byDate = new Map(rows.map((row) => [row.stay_date, row]));

  const days = [];
  for (let index = 0; index < span; index += 1) {
    const date = B.addDays(from, index);
    const row = byDate.get(date);
    const priceCents = row ? row.price_cents : roomType.daily_price_cents;
    days.push({
      date,
      opened: Boolean(row),
      total_count: row ? row.total_count : 0,
      available_count: row ? row.available_count : 0,
      occupied_count: row ? row.total_count - row.available_count : 0,
      price_cents: priceCents,
      price: B.toYuan(priceCents),
    });
  }

  res.json({
    code: 0,
    data: {
      room_type: {
        id: roomType.id,
        store_id: roomType.store_id,
        store_name: roomType.store_name,
        name: roomType.name,
      },
      from,
      to,
      days,
    },
  });
});

// 按区间批量设置可售总数与单晚价格（房间 × 日期，闭区间）
router.put('/boarding/inventory', (req, res) => {
  const body = req.body || {};
  const roomTypeId = normalizeId(body.roomTypeId, '房型 ID');
  const startDate = B.normalizeDate(body.startDate, '开始日期');
  const endDate = B.normalizeDate(body.endDate, '结束日期');
  const totalCount = normalizeTotalCount(body.totalCount);
  const priceCents =
    body.price === undefined || body.price === null || body.price === ''
      ? null
      : Math.round(normalizePrice(body.price, { required: true }) * 100);

  const today = B.shanghaiToday();
  if (startDate < today) throw new HttpError(400, '开始日期不能早于今天');
  if (endDate < startDate) throw new HttpError(400, '结束日期不能早于开始日期');
  const span = B.diffDays(startDate, endDate) + 1;
  if (span > 60) throw new HttpError(400, '单次最多维护 60 天的房态');

  const run = db.transaction(() => {
    const roomType = getAdminRoomType(roomTypeId);
    const getRow = db.prepare(
      'SELECT total_count, available_count, price_cents FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?'
    );
    const updateRow = db.prepare(
      `UPDATE boarding_inventory SET total_count = ?, available_count = ?, price_cents = ?
       WHERE room_type_id = ? AND stay_date = ?`
    );
    const insertRow = db.prepare(
      `INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents)
       VALUES (?, ?, ?, ?, ?)`
    );

    const days = [];
    for (let index = 0; index < span; index += 1) {
      const date = B.addDays(startDate, index);
      const row = getRow.get(roomType.id, date);
      const occupied = row ? row.total_count - row.available_count : 0;
      if (totalCount < occupied) {
        throw new HttpError(400, `${date} 已有 ${occupied} 个预约占用，可售总数不能小于已占用数`);
      }
      const price = priceCents === null ? (row ? row.price_cents : roomType.daily_price_cents) : priceCents;
      const available = totalCount - occupied;
      if (row) {
        updateRow.run(totalCount, available, price, roomType.id, date);
      } else {
        insertRow.run(roomType.id, date, totalCount, available, price);
      }
      days.push({
        date,
        total_count: totalCount,
        available_count: available,
        occupied_count: occupied,
        price_cents: price,
        price: B.toYuan(price),
      });
    }
    return { room_type_id: roomType.id, updated: days.length, days };
  });

  res.json({ code: 0, data: run() });
});

// ---------- 寄养：预约列表与超时处理 ----------
router.get('/boarding/bookings', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  B.expirePendingBookings();

  const where = [];
  const params = [];
  const { status, storeId } = req.query;
  if (status !== undefined && status !== '') {
    if (!B.BOOKING_STATUSES.includes(status)) throw new HttpError(400, '未知的预约状态');
    where.push('b.status = ?');
    params.push(status);
  }
  if (storeId !== undefined && storeId !== '') {
    where.push('b.store_id = ?');
    params.push(normalizeId(storeId, '门店 ID'));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = db
    .prepare(`SELECT COUNT(*) AS n FROM boarding_bookings b ${whereSql}`)
    .get(...params).n;
  const list = db
    .prepare(
      `SELECT b.*, u.username FROM boarding_bookings b JOIN users u ON u.id = b.user_id
       ${whereSql} ORDER BY b.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize)
    .map((booking) => {
      const data = B.serializeBooking(booking, { withNights: false });
      delete data.notes;
      return data;
    });

  res.json({ code: 0, data: { list, total, page, pageSize } });
});

router.post('/boarding/expire-pending', (req, res) => {
  const bookingIds = B.expirePendingBookings();
  res.json({ code: 0, data: { expired: bookingIds.length, booking_ids: bookingIds } });
});

module.exports = router;
