const express = require('express');
const db = require('../db');
const { authRequired, adminRequired } = require('../middleware/auth');
const { HttpError, ORDER_STATUSES, getOrderWithItems, changeStatus } = require('../services/order');
const B = require('../services/boarding');
const A = require('../services/afterSale');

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
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, '库存不能为空');
    return undefined;
  }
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
  const stock =
    body.stock === undefined || body.stock === null || body.stock === ''
      ? 0
      : normalizeStock(body.stock);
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
  // 库存为「绝对值设置」：仅显式提交时更新（前端只在管理员改动库存时提交），
  // 未传则不改动，避免编辑其他字段把下单扣减的库存整体回写（AC-O-01 / N-05）
  const stock = body.stock === undefined ? undefined : normalizeStock(body.stock, { required: true });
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

  const updateProduct = db.transaction(() => {
    db.prepare(
      `UPDATE products
       SET name = ?, description = ?, price = ?, image_url = ?, category_id = ?,
           species = ?, stage = ?, brand = ?, shelf_life_days = ?, status = ?
       WHERE id = ?`
    ).run(
      name,
      description,
      price,
      imageUrl,
      categoryId,
      species,
      stage,
      brand,
      shelfLifeDays,
      status,
      product.id
    );

    // 库存为绝对值设置：显式提交即覆盖，不做版本比较
    if (stock !== undefined) {
      db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(stock, product.id);
    }
  });
  updateProduct();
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

// ---------- 门店管理（A-02：基础信息与启停用） ----------
const STORE_STATUSES = ['active', 'inactive'];

function getStoreOr404(id) {
  const store = db.prepare('SELECT * FROM stores WHERE id = ?').get(id);
  if (!store) throw new HttpError(404, '门店不存在');
  return store;
}

// 门店图片仅允许 http/https 绝对链接，避免 javascript:/data: 进入前端 img src（N-09）
function normalizeExternalUrl(value, field) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new HttpError(400, `${field}必须是字符串`);
  const text = value.trim();
  if (!text) return '';
  if (text.length > 500) throw new HttpError(400, `${field}不能超过 500 个字符`);
  let parsed;
  try {
    parsed = new URL(text);
  } catch (e) {
    throw new HttpError(400, `${field}必须是合法的 http/https 链接`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, `${field}必须是合法的 http/https 链接`);
  }
  return text;
}

router.get('/stores', (req, res) => {
  const list = db
    .prepare(
      `SELECT s.*,
         (SELECT COUNT(*) FROM boarding_room_types rt WHERE rt.store_id = s.id) AS room_type_count,
         (SELECT COUNT(*) FROM boarding_room_types rt
           WHERE rt.store_id = s.id AND rt.status = 'active') AS active_room_type_count,
         (SELECT COUNT(*) FROM users u WHERE u.role = 'staff' AND u.store_id = s.id) AS staff_count
       FROM stores s ORDER BY s.id`
    )
    .all();
  res.json({ code: 0, data: list });
});

router.post('/stores', (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '门店名称', max: 60, required: true });
  const address =
    body.address === undefined ? '' : normalizeText(body.address, { field: '门店地址', max: 200 });
  const phone = body.phone === undefined ? '' : normalizeText(body.phone, { field: '联系电话', max: 30 });
  const businessHours =
    body.business_hours === undefined
      ? ''
      : normalizeText(body.business_hours, { field: '营业时间', max: 60 });
  const description =
    body.description === undefined
      ? ''
      : normalizeText(body.description, { field: '门店介绍', max: 1000 });
  const imageUrl =
    body.image_url === undefined ? '' : normalizeExternalUrl(body.image_url, '门店图片');
  const status =
    body.status === undefined ? 'active' : normalizeEnum(body.status, STORE_STATUSES, '门店状态');

  try {
    const info = db
      .prepare(
        `INSERT INTO stores (name, address, phone, business_hours, description, image_url, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(name, address, phone, businessHours, description, imageUrl, status);
    res.json({ code: 0, data: getStoreOr404(info.lastInsertRowid) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '门店名称已存在');
    throw e;
  }
});

router.put('/stores/:id', (req, res) => {
  const store = getStoreOr404(req.params.id);
  const body = req.body || {};

  const name =
    body.name === undefined
      ? store.name
      : normalizeText(body.name, { field: '门店名称', max: 60, required: true });
  const address =
    body.address === undefined
      ? store.address
      : normalizeText(body.address, { field: '门店地址', max: 200 });
  const phone =
    body.phone === undefined ? store.phone : normalizeText(body.phone, { field: '联系电话', max: 30 });
  const businessHours =
    body.business_hours === undefined
      ? store.business_hours
      : normalizeText(body.business_hours, { field: '营业时间', max: 60 });
  const description =
    body.description === undefined
      ? store.description
      : normalizeText(body.description, { field: '门店介绍', max: 1000 });
  const imageUrl =
    body.image_url === undefined
      ? store.image_url
      : normalizeExternalUrl(body.image_url, '门店图片');
  const status =
    body.status === undefined
      ? store.status
      : normalizeEnum(body.status, STORE_STATUSES, '门店状态');

  try {
    db.prepare(
      `UPDATE stores
       SET name = ?, address = ?, phone = ?, business_hours = ?, description = ?, image_url = ?, status = ?
       WHERE id = ?`
    ).run(name, address, phone, businessHours, description, imageUrl, status, store.id);
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '门店名称已存在');
    throw e;
  }
  res.json({ code: 0, data: getStoreOr404(store.id) });
});

// 删除门店：存在房型（含笼位/房态）或预约时不允许，避免级联丢数据
router.delete('/stores/:id', (req, res) => {
  const store = getStoreOr404(req.params.id);

  const roomTypeCount = db
    .prepare('SELECT COUNT(*) AS n FROM boarding_room_types WHERE store_id = ?')
    .get(store.id).n;
  if (roomTypeCount > 0) {
    throw new HttpError(400, `该门店仍有 ${roomTypeCount} 个房型，请先停用或删除房型后再删除门店`);
  }
  const bookingCount = db
    .prepare('SELECT COUNT(*) AS n FROM boarding_bookings WHERE store_id = ?')
    .get(store.id).n;
  if (bookingCount > 0) {
    throw new HttpError(400, `该门店存在 ${bookingCount} 条寄养预约，无法删除，请改为停用`);
  }
  const staffCount = db
    .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'staff' AND store_id = ?")
    .get(store.id).n;
  if (staffCount > 0) {
    throw new HttpError(400, '该门店仍有店员账号归属，无法删除，请先调整店员门店');
  }

  db.prepare('DELETE FROM stores WHERE id = ?').run(store.id);
  res.json({ code: 0, data: { id: store.id, deleted: true } });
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
  // 区分「未传」与「0」：缺参不能把区间房态误关闭（G-11）
  if (value === undefined || value === null || value === '') {
    throw new HttpError(400, '可售总数不能为空');
  }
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
         (SELECT COUNT(*) FROM boarding_cages c
           WHERE c.room_type_id = rt.id AND c.status = 'active') AS cage_count,
         (SELECT COUNT(*) FROM boarding_bookings b
           WHERE b.room_type_id = rt.id
             AND b.status IN ('pending_payment', 'confirmed', 'checked_in', 'checked_out')) AS active_bookings,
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
        // 后台价格日历需要知道可售总数上限（A-03/B-03）
        cage_count: B.activeCageCount(roomType.id),
        max_total_count: B.activeCageCount(roomType.id),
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
    // Q-B-01：房态总数不得超过该房型可用笼位数，保证入住时一定能分到具体笼位
    const cageCount = B.activeCageCount(roomType.id);
    if (cageCount === 0) throw new HttpError(400, '请先维护房型笼位');
    if (totalCount > cageCount) {
      throw new HttpError(400, `可售总数不能超过该房型可用笼位数（${cageCount}）`);
    }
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

// ---------- 寄养：房型维护 ----------
const ROOM_SPECIES = ['dog', 'cat', 'other', 'all'];

function normalizeCapacity(value, { required = false } = {}) {
  if ((value === undefined || value === null || value === '') && !required) return undefined;
  const capacity = Number(value);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10) {
    throw new HttpError(400, '可容纳宠物数必须是 1 到 10 之间的整数');
  }
  return capacity;
}

function normalizeCageCount(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > 99) {
    throw new HttpError(400, '笼位数量必须是 1 到 99 之间的整数');
  }
  return count;
}

function normalizeArea(value) {
  if (value === undefined || value === null || value === '') return null;
  const area = Number(value);
  if (!Number.isFinite(area) || area < 0 || area > 1000) {
    throw new HttpError(400, '面积必须是 0 到 1000 之间的数字');
  }
  return Math.round(area * 100) / 100;
}

function isWeekendNight(date) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 5 || weekday === 6;
}

router.post('/boarding/room-types', (req, res) => {
  const body = req.body || {};
  const storeId = normalizeId(body.storeId, '门店 ID');
  const store = db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId);
  if (!store) throw new HttpError(400, '门店不存在');

  const name = normalizeText(body.name ?? '', { field: '房型名称', max: 60, required: true });
  const description =
    body.description === undefined
      ? ''
      : normalizeText(body.description, { field: '房型描述', max: 1000 });
  const petSpecies =
    body.petSpecies === undefined
      ? 'all'
      : normalizeEnum(body.petSpecies, ROOM_SPECIES, '适用物种');
  const capacity = body.capacity === undefined ? 1 : normalizeCapacity(body.capacity, { required: true });
  const priceCents = Math.round(normalizePrice(body.dailyPrice, { required: true }) * 100);
  const cageCount = normalizeCageCount(body.cageCount);
  const openDays =
    body.openDays === undefined || body.openDays === ''
      ? 60
      : Number(body.openDays);
  if (!Number.isInteger(openDays) || openDays < 0 || openDays > 60) {
    throw new HttpError(400, '开放天数必须是 0 到 60 之间的整数');
  }
  const areaSqm = normalizeArea(body.areaSqm);
  const facilities =
    body.facilities === undefined
      ? ''
      : normalizeText(body.facilities, { field: '设施', max: 300 });
  const imageUrl =
    body.imageUrl === undefined ? '' : normalizeText(body.imageUrl, { field: '图片地址', max: 500 });

  const run = db.transaction(() => {
    let roomTypeId;
    try {
      roomTypeId = db
        .prepare(
          `INSERT INTO boarding_room_types
             (store_id, name, description, pet_species, capacity, daily_price_cents, area_sqm, facilities, image_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(storeId, name, description, petSpecies, capacity, priceCents, areaSqm, facilities, imageUrl)
        .lastInsertRowid;
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '该门店下房型名称已存在');
      throw e;
    }

    const insertCage = db.prepare(
      "INSERT INTO boarding_cages (room_type_id, code, name, status) VALUES (?, ?, ?, 'active')"
    );
    for (let index = 1; index <= cageCount; index += 1) {
      const code = String(index).padStart(2, '0');
      insertCage.run(roomTypeId, code, code);
    }

    const today = B.shanghaiToday();
    const insertInventory = db.prepare(
      `INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents)
       VALUES (?, ?, ?, ?, ?) ON CONFLICT(room_type_id, stay_date) DO NOTHING`
    );
    for (let offset = 0; offset < openDays; offset += 1) {
      const date = B.addDays(today, offset);
      const price = isWeekendNight(date) ? Math.round(priceCents * 1.2) : priceCents;
      insertInventory.run(roomTypeId, date, cageCount, cageCount, price);
    }
    return roomTypeId;
  });

  const roomTypeId = run();
  const roomType = getAdminRoomType(roomTypeId);
  res.json({
    code: 0,
    data: {
      ...roomType,
      daily_price: B.toYuan(roomType.daily_price_cents),
      cage_count: B.activeCageCount(roomType.id),
      opened_days: openDays,
    },
  });
});

router.put('/boarding/room-types/:id', (req, res) => {
  const roomType = getAdminRoomType(req.params.id);
  const body = req.body || {};

  const name =
    body.name === undefined
      ? roomType.name
      : normalizeText(body.name, { field: '房型名称', max: 60, required: true });
  const description =
    body.description === undefined
      ? roomType.description
      : normalizeText(body.description, { field: '房型描述', max: 1000 });
  const petSpecies =
    body.petSpecies === undefined
      ? roomType.pet_species
      : normalizeEnum(body.petSpecies, ROOM_SPECIES, '适用物种');
  const capacity =
    body.capacity === undefined
      ? roomType.capacity
      : normalizeCapacity(body.capacity, { required: true });
  // 改日价只影响后续新房态，历史预约使用下单快照（AC-B-14）
  const priceCents =
    body.dailyPrice === undefined
      ? roomType.daily_price_cents
      : Math.round(normalizePrice(body.dailyPrice, { required: true }) * 100);
  const areaSqm = body.areaSqm === undefined ? roomType.area_sqm : normalizeArea(body.areaSqm);
  const facilities =
    body.facilities === undefined
      ? roomType.facilities
      : normalizeText(body.facilities, { field: '设施', max: 300 });
  const imageUrl =
    body.imageUrl === undefined
      ? roomType.image_url
      : normalizeText(body.imageUrl, { field: '图片地址', max: 500 });
  const status =
    body.status === undefined
      ? roomType.status
      : normalizeEnum(body.status, ['active', 'inactive'], '房型状态');

  try {
    db.prepare(
      `UPDATE boarding_room_types
       SET name = ?, description = ?, pet_species = ?, capacity = ?, daily_price_cents = ?,
           area_sqm = ?, facilities = ?, image_url = ?, status = ?
       WHERE id = ?`
    ).run(
      name,
      description,
      petSpecies,
      capacity,
      priceCents,
      areaSqm,
      facilities,
      imageUrl,
      status,
      roomType.id
    );
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '该门店下房型名称已存在');
    throw e;
  }

  const updated = getAdminRoomType(roomType.id);
  res.json({
    code: 0,
    data: {
      ...updated,
      daily_price: B.toYuan(updated.daily_price_cents),
      cage_count: B.activeCageCount(updated.id),
    },
  });
});

// ---------- 寄养：笼位维护 ----------
router.get('/boarding/cages', (req, res) => {
  const roomTypeId = normalizeId(req.query.roomTypeId, '房型 ID');
  const roomType = getAdminRoomType(roomTypeId);

  const list = db
    .prepare(
      `SELECT c.*,
         (SELECT b.id FROM boarding_cage_assignments a
            JOIN boarding_bookings b ON b.id = a.booking_id
           WHERE a.cage_id = c.id AND a.status = 'active' ORDER BY a.id LIMIT 1) AS active_booking_id
       FROM boarding_cages c WHERE c.room_type_id = ? ORDER BY c.code, c.id`
    )
    .all(roomType.id)
    .map((cage) => {
      const { active_booking_id: bookingId, ...rest } = cage;
      const booking = bookingId
        ? db
            .prepare('SELECT id, pet_name, check_out_date FROM boarding_bookings WHERE id = ?')
            .get(bookingId)
        : null;
      return { ...rest, current_booking: booking || null };
    });

  res.json({
    code: 0,
    data: {
      room_type: { id: roomType.id, name: roomType.name, cage_count: B.activeCageCount(roomType.id) },
      list,
    },
  });
});

router.post('/boarding/cages', (req, res) => {
  const body = req.body || {};
  const roomTypeId = normalizeId(body.roomTypeId, '房型 ID');
  const roomType = getAdminRoomType(roomTypeId);
  const code = normalizeText(body.code ?? '', { field: '笼位编号', max: 20, required: true });
  const name =
    body.name === undefined ? code : normalizeText(body.name, { field: '笼位名称', max: 40 });
  const note = body.note === undefined ? '' : normalizeText(body.note, { field: '备注', max: 200 });

  const run = db.transaction(() => {
    const oldCount = B.activeCageCount(roomType.id);
    try {
      const info = db
        .prepare("INSERT INTO boarding_cages (room_type_id, code, name, note, status) VALUES (?, ?, ?, ?, 'active')")
        .run(roomType.id, code, name, note);
      const sync = B.syncInventoryForCageDelta(roomType.id, oldCount, 1);
      return { id: info.lastInsertRowid, inventory_updated: sync.updated };
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '该房型下笼位编号已存在');
      throw e;
    }
  });

  const result = run();
  const cage = db.prepare('SELECT * FROM boarding_cages WHERE id = ?').get(result.id);
  res.json({
    code: 0,
    data: { ...cage, cage_count: B.activeCageCount(roomType.id), inventory_updated: result.inventory_updated },
  });
});

router.put('/boarding/cages/:id', (req, res) => {
  const cage = db.prepare('SELECT * FROM boarding_cages WHERE id = ?').get(req.params.id);
  if (!cage) return res.status(404).json({ code: 404, message: '笼位不存在' });

  const body = req.body || {};
  const code = body.code === undefined ? cage.code : normalizeText(body.code, { field: '笼位编号', max: 20, required: true });
  const name = body.name === undefined ? cage.name : normalizeText(body.name, { field: '笼位名称', max: 40 });
  const note = body.note === undefined ? cage.note : normalizeText(body.note, { field: '备注', max: 200 });
  const status =
    body.status === undefined
      ? cage.status
      : normalizeEnum(body.status, ['active', 'maintenance', 'inactive'], '笼位状态');

  const run = db.transaction(() => {
    let inventoryUpdated = 0;
    if (status !== cage.status) {
      const oldCount = B.activeCageCount(cage.room_type_id);
      if (cage.status === 'active' && status !== 'active') {
        const inUse = db
          .prepare("SELECT COUNT(*) AS n FROM boarding_cage_assignments WHERE cage_id = ? AND status = 'active'")
          .get(cage.id).n;
        if (inUse > 0) throw new HttpError(409, '该笼位有在住预约，无法停用');
        const sync = B.syncInventoryForCageDelta(cage.room_type_id, oldCount, -1);
        if (!sync.ok) {
          throw new HttpError(409, `${sync.date} 房态总数已超过可用笼位数，无法停用该笼位`);
        }
        inventoryUpdated = sync.updated;
      } else if (cage.status !== 'active' && status === 'active') {
        inventoryUpdated = B.syncInventoryForCageDelta(cage.room_type_id, oldCount, 1).updated;
      }
    }

    try {
      db.prepare('UPDATE boarding_cages SET code = ?, name = ?, note = ?, status = ? WHERE id = ?').run(
        code,
        name,
        note,
        status,
        cage.id
      );
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '该房型下笼位编号已存在');
      throw e;
    }
    return inventoryUpdated;
  });

  const inventoryUpdated = run();
  const updated = db.prepare('SELECT * FROM boarding_cages WHERE id = ?').get(cage.id);
  res.json({
    code: 0,
    data: {
      ...updated,
      cage_count: B.activeCageCount(cage.room_type_id),
      inventory_updated: inventoryUpdated,
    },
  });
});

router.delete('/boarding/cages/:id', (req, res) => {
  const cage = db.prepare('SELECT * FROM boarding_cages WHERE id = ?').get(req.params.id);
  if (!cage) return res.status(404).json({ code: 404, message: '笼位不存在' });

  const used = db
    .prepare('SELECT COUNT(*) AS n FROM boarding_cage_assignments WHERE cage_id = ?')
    .get(cage.id).n;
  if (used > 0) throw new HttpError(409, '该笼位存在历史占用记录，请改为停用');

  const run = db.transaction(() => {
    if (cage.status === 'active') {
      const oldCount = B.activeCageCount(cage.room_type_id);
      const sync = B.syncInventoryForCageDelta(cage.room_type_id, oldCount, -1);
      if (!sync.ok) {
        throw new HttpError(409, `${sync.date} 房态总数已超过可用笼位数，无法删除该笼位`);
      }
    }
    db.prepare('DELETE FROM boarding_cages WHERE id = ?').run(cage.id);
  });
  run();

  res.json({ code: 0, data: { id: cage.id, deleted: true, cage_count: B.activeCageCount(cage.room_type_id) } });
});

// ---------- 售后管理 ----------
function getAfterSaleOr404(id) {
  const afterSale = A.getAfterSale(id);
  if (!afterSale) throw new HttpError(404, '售后单不存在');
  return afterSale;
}

function afterSaleDetail(row) {
  const order = db.prepare('SELECT order_no FROM orders WHERE id = ?').get(row.order_id);
  return { ...A.serializeAfterSale(row), order_no: order ? order.order_no : null };
}

router.get('/after-sales', (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  const where = [];
  const params = [];
  const { status } = req.query;
  if (status !== undefined && status !== '') {
    if (!A.AFTER_SALE_STATUSES.includes(status)) throw new HttpError(400, '未知的售后状态');
    where.push('a.status = ?');
    params.push(status);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = db.prepare(`SELECT COUNT(*) AS n FROM after_sales a ${whereSql}`).get(...params).n;
  const list = db
    .prepare(
      `SELECT a.*, u.username, o.order_no
       FROM after_sales a
       JOIN users u ON u.id = a.user_id
       JOIN orders o ON o.id = a.order_id
       ${whereSql} ORDER BY a.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize)
    .map((row) => A.serializeAfterSale(row));

  res.json({ code: 0, data: { list, total, page, pageSize } });
});

router.post('/after-sales/:id/approve', (req, res) => {
  const body = req.body || {};
  const refundCents = Math.round(normalizePrice(body.refundAmount, { required: true }) * 100);

  const run = db.transaction(() => {
    const afterSale = getAfterSaleOr404(req.params.id);
    if (afterSale.status !== 'applied') throw new HttpError(400, '当前售后状态不可审批');
    if (refundCents <= 0) throw new HttpError(400, '退款金额必须大于 0');
    if (refundCents > afterSale.item_amount_cents) {
      throw new HttpError(
        400,
        `退款金额不能超过该行实付 ¥${(afterSale.item_amount_cents / 100).toFixed(2)}`
      );
    }
    const info = db
      .prepare(
        `UPDATE after_sales
         SET status = 'approved', refund_cents = ?, reviewed_by = ?, reviewed_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ? AND status = 'applied'`
      )
      .run(refundCents, req.user.id, afterSale.id);
    if (!info.changes) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    return afterSale.id;
  });

  const afterSaleId = run();
  res.json({ code: 0, data: afterSaleDetail(A.getAfterSale(afterSaleId)) });
});

router.post('/after-sales/:id/reject', (req, res) => {
  const reason = normalizeText(req.body?.reason, { field: '拒绝原因', max: 200, required: true });

  const run = db.transaction(() => {
    const afterSale = getAfterSaleOr404(req.params.id);
    if (afterSale.status !== 'applied') throw new HttpError(400, '当前售后状态不可拒绝');
    const info = db
      .prepare(
        `UPDATE after_sales
         SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ? AND status = 'applied'`
      )
      .run(reason, req.user.id, afterSale.id);
    if (!info.changes) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    return afterSale.id;
  });

  const afterSaleId = run();
  res.json({ code: 0, data: afterSaleDetail(A.getAfterSale(afterSaleId)) });
});

router.post('/after-sales/:id/refund', (req, res) => {
  const run = db.transaction(() => {
    const afterSale = getAfterSaleOr404(req.params.id);
    if (afterSale.status !== 'approved') throw new HttpError(400, '当前售后状态不可退款');
    const info = db
      .prepare(
        `UPDATE after_sales
         SET status = 'refunded', refunded_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ? AND status = 'approved'`
      )
      .run(afterSale.id);
    if (!info.changes) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    return afterSale.id;
  });

  const afterSaleId = run();
  res.json({ code: 0, data: afterSaleDetail(A.getAfterSale(afterSaleId)) });
});

module.exports = router;
