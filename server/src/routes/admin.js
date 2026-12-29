const db = require('../db');
const bcrypt = require('bcryptjs');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired, adminRequired } = require('../middleware/auth');
const { HttpError, ORDER_STATUSES, getOrderWithItems, changeStatus } = require('../services/order');
const S = require('../services/shipment');
const BR = require('../services/boardingReview');
const B = require('../services/boarding');
const A = require('../services/afterSale');
const N = require('../services/notification');
const F = require('../services/freight');

const router = createRouter();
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

// 请求体金额仍以「元」提交，最多两位小数；返回整数分。
// field 用于区分「价格」（商品/房型/房态）与「金额」（退款等），保证文案准确（S1-D4）
function normalizePriceCents(value, { required = false, field = '价格' } = {}) {
  const message = `${field}最多两位小数且不能为负`;
  if (value === undefined || value === null || value === '') {
    if (!required) return undefined;
    // 空值、负数、超过两位小数统一文案（契约 v2 §5）
    throw new HttpError(400, message);
  }
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0) {
    throw new HttpError(400, message);
  }
  const cents = Math.round(price * 100);
  if (Math.abs(price * 100 - cents) > 1e-6) {
    throw new HttpError(400, message);
  }
  if (price > 9999999) throw new HttpError(400, `${field}不能超过 9999999 元`);
  return cents;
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

// P-11：单品低库存覆盖阈值；null/空表示使用全局默认
function normalizeLowStockThreshold(value) {
  if (value === undefined || value === null || value === '') return null;
  const threshold = Number(value);
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 1000000) {
    throw new HttpError(400, '低库存阈值必须是 0 到 1000000 之间的整数');
  }
  return threshold;
}

// P-08：按重量计费的重量来源（克）
function normalizeWeightG(value) {
  if (value === undefined || value === null || value === '') return 0;
  const weight = Number(value);
  if (!Number.isInteger(weight) || weight < 0 || weight > 1000000) {
    throw new HttpError(400, '商品重量必须是 0 到 1000000 之间的整数（克）');
  }
  return weight;
}

async function normalizeCategoryId(value) {
  if (value === undefined || value === null || value === '') return null;
  const categoryId = Number(value);
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    throw new HttpError(400, '分类 ID 不合法');
  }
  const exists = await db.get('SELECT id FROM categories WHERE id = ?', [categoryId]);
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
  return db.get(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = ?`,
    [id]
  );
}

function isUniqueError(e) {
  return db.isDuplicate(e);
}

// ---------- 商品管理 ----------
router.get('/products', async (req, res) => {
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

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM products p ${whereSql}`, params);
  const list = await db.all(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     ${whereSql} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

router.post('/products', async (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '商品名称', max: 120, required: true });
  const priceCents = normalizePriceCents(body.price, { required: true });
  const stock =
    body.stock === undefined || body.stock === null || body.stock === ''
      ? 0
      : normalizeStock(body.stock);
  const description = body.description === undefined ? '' : normalizeText(body.description, { field: '商品描述', max: 2000 });
  const imageUrl = body.image_url === undefined ? '' : normalizeText(body.image_url, { field: '图片地址', max: 500 });
  const categoryId = await normalizeCategoryId(body.category_id);
  const species = body.species === undefined ? 'all' : normalizeEnum(body.species, SPECIES, '适用物种');
  const stage = body.stage === undefined ? 'all' : normalizeEnum(body.stage, STAGES, '适用阶段');
  const brand = body.brand === undefined ? '' : normalizeText(body.brand, { field: '品牌', max: 50 });
  const shelfLifeDays = normalizeShelfLifeDays(body.shelf_life_days);
  const lowStockThreshold = normalizeLowStockThreshold(body.low_stock_threshold);
  const weightG = normalizeWeightG(body.weight_g);
  const status = body.status === undefined ? 'on_sale' : normalizeEnum(body.status, SELLABLE_STATUSES, '商品状态');

  const info = await db.run(
    `INSERT INTO products
       (name, description, price_cents, stock, low_stock_threshold, image_url, category_id, species, stage,
        brand, shelf_life_days, weight_g, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      name,
      description,
      priceCents,
      stock,
      lowStockThreshold,
      imageUrl,
      categoryId,
      species,
      stage,
      brand,
      shelfLifeDays,
      weightG,
      status,
    ]
  );
  res.json({ code: 0, data: await getProduct(info.insertId) });
});

router.put('/products/:id', async (req, res) => {
  const product = await db.get('SELECT * FROM products WHERE id = ?', [req.params.id]);
  if (!product || product.status === 'deleted') {
    return res.status(404).json({ code: 404, message: '商品不存在' });
  }

  const body = req.body || {};
  const name =
    body.name === undefined
      ? product.name
      : normalizeText(body.name, { field: '商品名称', max: 120, required: true });
  const priceCents = normalizePriceCents(body.price) ?? product.price_cents;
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
    body.category_id === undefined ? product.category_id : await normalizeCategoryId(body.category_id);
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
  const lowStockThreshold =
    body.low_stock_threshold === undefined
      ? product.low_stock_threshold
      : normalizeLowStockThreshold(body.low_stock_threshold);
  const weightG =
    body.weight_g === undefined ? product.weight_g : normalizeWeightG(body.weight_g);
  const status =
    body.status === undefined ? product.status : normalizeEnum(body.status, SELLABLE_STATUSES, '商品状态');

  await db.withTransaction(async (tx) => {
    await tx.run(
      `UPDATE products
       SET name = ?, description = ?, price_cents = ?, image_url = ?, category_id = ?,
           species = ?, stage = ?, brand = ?, shelf_life_days = ?, low_stock_threshold = ?,
           weight_g = ?, status = ?
       WHERE id = ?`,
      [
        name,
        description,
        priceCents,
        imageUrl,
        categoryId,
        species,
        stage,
        brand,
        shelfLifeDays,
        lowStockThreshold,
        weightG,
        status,
        product.id,
      ]
    );

    // 库存为绝对值设置：显式提交即覆盖，不做版本比较
    if (stock !== undefined) {
      await tx.run('UPDATE products SET stock = ? WHERE id = ?', [stock, product.id]);
    }
  });
  res.json({ code: 0, data: await getProduct(product.id) });
});

// 软删除：仅置状态，保留历史订单快照与购物车引用
router.delete('/products/:id', async (req, res) => {
  const info = await db.run("UPDATE products SET status = 'deleted' WHERE id = ? AND status != 'deleted'", [
    req.params.id,
  ]);
  if (!info.affectedRows) return res.status(404).json({ code: 404, message: '商品不存在' });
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

router.post('/categories', async (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '分类名称', max: 50, required: true });
  const slug = normalizeSlug(body.slug ?? '');
  try {
    const info = await db.run('INSERT INTO categories (name, slug) VALUES (?, ?)', [name, slug]);
    res.json({ code: 0, data: await db.get('SELECT * FROM categories WHERE id = ?', [info.insertId]) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '分类名称或标识已存在');
    throw e;
  }
});

router.put('/categories/:id', async (req, res) => {
  const category = await db.get('SELECT * FROM categories WHERE id = ?', [req.params.id]);
  if (!category) return res.status(404).json({ code: 404, message: '分类不存在' });

  const body = req.body || {};
  const name =
    body.name === undefined
      ? category.name
      : normalizeText(body.name, { field: '分类名称', max: 50, required: true });
  const slug = body.slug === undefined ? category.slug : normalizeSlug(body.slug);
  try {
    await db.run('UPDATE categories SET name = ?, slug = ? WHERE id = ?', [name, slug, category.id]);
    res.json({ code: 0, data: await db.get('SELECT * FROM categories WHERE id = ?', [category.id]) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '分类名称或标识已存在');
    throw e;
  }
});

router.delete('/categories/:id', async (req, res) => {
  const category = await db.get('SELECT id FROM categories WHERE id = ?', [req.params.id]);
  if (!category) return res.status(404).json({ code: 404, message: '分类不存在' });

  // 有未删除商品的分类不允许删除，避免商品变成"未分类"
  const used = await db.get(
    "SELECT COUNT(*) AS n FROM products WHERE category_id = ? AND status != 'deleted'",
    [category.id]
  );
  if (used.n > 0) throw new HttpError(409, '该分类下仍有商品，无法删除');

  await db.run('DELETE FROM categories WHERE id = ?', [category.id]);
  res.json({ code: 0, data: true });
});

// ---------- 门店管理（A-02：基础信息与启停用） ----------
const STORE_STATUSES = ['active', 'inactive'];

async function getStoreOr404(id) {
  const store = await db.get('SELECT * FROM stores WHERE id = ?', [id]);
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

// 门店地址必填（E-02）：新增与局部更新显式传空串都要拦截
function normalizeAddress(value) {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new HttpError(400, '门店地址必须是字符串');
  }
  const address = value === undefined || value === null ? '' : value.trim();
  if (!address) throw new HttpError(400, '请填写门店地址');
  if (address.length > 200) throw new HttpError(400, '门店地址不能超过 200 个字符');
  return address;
}

router.get('/stores', async (req, res) => {
  const list = await db.all(
    `SELECT s.*,
       (SELECT COUNT(*) FROM boarding_room_types rt WHERE rt.store_id = s.id) AS room_type_count,
       (SELECT COUNT(*) FROM boarding_room_types rt
         WHERE rt.store_id = s.id AND rt.status = 'active') AS active_room_type_count,
       (SELECT COUNT(*) FROM users u WHERE u.role = 'staff' AND u.store_id = s.id) AS staff_count
     FROM stores s ORDER BY s.id`
  );
  res.json({ code: 0, data: list });
});

router.post('/stores', async (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '门店名称', max: 60, required: true });
  const address = normalizeAddress(body.address);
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
    const info = await db.run(
      `INSERT INTO stores (name, address, phone, business_hours, description, image_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [name, address, phone, businessHours, description, imageUrl, status]
    );
    res.json({ code: 0, data: await getStoreOr404(info.insertId) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '门店名称已存在');
    throw e;
  }
});

router.put('/stores/:id', async (req, res) => {
  const storeId = await db.withTransaction(async (tx) => {
    // G-04：锁定门店行后再做停用守卫与更新，避免「检查后被并发新增预约」绕过
    const store = await tx.get('SELECT * FROM stores WHERE id = ? FOR UPDATE', [req.params.id]);
    if (!store) throw new HttpError(404, '门店不存在');
    const body = req.body || {};

    const name =
      body.name === undefined
        ? store.name
        : normalizeText(body.name, { field: '门店名称', max: 60, required: true });
    const address =
      body.address === undefined ? store.address : normalizeAddress(body.address);
    const phone =
      body.phone === undefined
        ? store.phone
        : normalizeText(body.phone, { field: '联系电话', max: 30 });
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

    // S2S3-D3：停用门店前拦截未来未结束的预约，返回未来占用日期（≤10 + 总数）供前端提示
    if (store.status === 'active' && status !== 'active') {
      const conflict = await B.listFutureStoreBookingDates(store.id, tx);
      if (conflict.total > 0) {
        throw new HttpError(
          409,
          `该门店在未来仍有 ${conflict.total} 天预约（${B.formatConflictDates(conflict.dates, conflict.total)}），请先取消或完成相关预约后再停用`,
          { conflict_dates: conflict.dates, conflict_total: conflict.total }
        );
      }
    }

    try {
      await tx.run(
        `UPDATE stores
         SET name = ?, address = ?, phone = ?, business_hours = ?, description = ?, image_url = ?, status = ?
         WHERE id = ?`,
        [name, address, phone, businessHours, description, imageUrl, status, store.id]
      );
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '门店名称已存在');
      throw e;
    }
    return store.id;
  });

  res.json({ code: 0, data: await getStoreOr404(storeId) });
});

// 删除门店：存在房型（含笼位/房态）或预约时不允许，避免级联丢数据
router.delete('/stores/:id', async (req, res) => {
  const store = await getStoreOr404(req.params.id);

  const roomTypeCount = await db.get('SELECT COUNT(*) AS n FROM boarding_room_types WHERE store_id = ?', [
    store.id,
  ]);
  if (roomTypeCount.n > 0) {
    throw new HttpError(400, `该门店仍有 ${roomTypeCount.n} 个房型，请先停用或删除房型后再删除门店`);
  }
  const bookingCount = await db.get('SELECT COUNT(*) AS n FROM boarding_bookings WHERE store_id = ?', [
    store.id,
  ]);
  if (bookingCount.n > 0) {
    throw new HttpError(400, `该门店存在 ${bookingCount.n} 条寄养预约，无法删除，请改为停用`);
  }
  const staffCount = await db.get(
    "SELECT COUNT(*) AS n FROM users WHERE role = 'staff' AND store_id = ?",
    [store.id]
  );
  if (staffCount.n > 0) {
    throw new HttpError(400, '该门店仍有店员账号归属，无法删除，请先调整店员门店');
  }

  await db.run('DELETE FROM stores WHERE id = ?', [store.id]);
  res.json({ code: 0, data: { id: store.id, deleted: true } });
});

// ---------- 订单管理 ----------
router.get('/orders', async (req, res) => {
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

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM orders o ${whereSql}`, params);
  const list = await db.all(
    `SELECT o.*, u.username FROM orders o JOIN users u ON u.id = o.user_id
     ${whereSql} ORDER BY o.id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  for (const order of list) {
    order.items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    await S.attachShipment(order);
  }

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

// P-09 发货（契约 §7.2）：仅 paid 可发货，同一事务置 shipped 并写 carrier/tracking_no/shipped_at
router.post('/orders/:id/ship', async (req, res) => {
  const body = req.body || {};
  const orderId = await S.shipOrder(req.params.id, {
    carrier: body.carrier,
    trackingNo: body.trackingNo,
    eventTime: body.eventTime,
    description: body.description,
    createdBy: req.user.id,
  });
  const order = await getOrderWithItems(orderId);
  await S.attachShipment(order);
  res.json({ code: 0, data: order });
});

// P-09 物流节点：仅 shipped/completed 可追加，每单最多 50 条
router.post('/orders/:id/shipment-events', async (req, res) => {
  const body = req.body || {};
  const orderId = await S.addShipmentEvent(req.params.id, {
    eventTime: body.eventTime,
    description: body.description,
    createdBy: req.user.id,
  });
  const order = await getOrderWithItems(orderId);
  await S.attachShipment(order);
  res.json({ code: 0, data: order });
});

// BC-06：旧状态接口保留，但流转到 shipped 必须带 carrier 与 trackingNo
router.put('/orders/:id/status', async (req, res) => {
  const body = req.body || {};
  const { status } = body;
  if (typeof status !== 'string') {
    throw new HttpError(400, '请提供订单状态');
  }
  if (status === 'shipped') {
    if (body.carrier === undefined || body.trackingNo === undefined) {
      throw new HttpError(400, '请使用发货接口并填写运单号');
    }
    const orderId = await S.shipOrder(req.params.id, {
      carrier: body.carrier,
      trackingNo: body.trackingNo,
      eventTime: body.eventTime,
      description: body.description,
      createdBy: req.user.id,
    });
    const order = await getOrderWithItems(orderId);
    await S.attachShipment(order);
    return res.json({ code: 0, data: order });
  }
  const orderId = await changeStatus(req.params.id, status);
  res.json({ code: 0, data: await getOrderWithItems(orderId) });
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

async function getAdminRoomType(id) {
  const roomType = await db.get(
    `SELECT rt.*, s.name AS store_name FROM boarding_room_types rt
     JOIN stores s ON s.id = rt.store_id WHERE rt.id = ?`,
    [id]
  );
  if (!roomType) throw new HttpError(404, '房型不存在');
  return roomType;
}

router.get('/boarding/room-types', async (req, res) => {
  const where = [];
  const params = [];
  if (req.query.storeId !== undefined && req.query.storeId !== '') {
    where.push('rt.store_id = ?');
    params.push(normalizeId(req.query.storeId, '门店 ID'));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const list = await db.all(
    `SELECT rt.*, s.name AS store_name,
       (SELECT COUNT(*) FROM boarding_cages c
         WHERE c.room_type_id = rt.id AND c.status = 'active') AS cage_count,
       (SELECT COUNT(*) FROM boarding_bookings b
         WHERE b.room_type_id = rt.id
           AND b.status IN ('pending_payment', 'confirmed', 'checked_in', 'checked_out')) AS active_bookings,
       (SELECT MIN(available_count) FROM boarding_inventory i
         WHERE i.room_type_id = rt.id AND i.stay_date >= ? AND i.stay_date <= ?) AS min_available_next7
     FROM boarding_room_types rt JOIN stores s ON s.id = rt.store_id
     ${whereSql} ORDER BY rt.store_id, rt.id`,
    [B.shanghaiToday(), B.addDays(B.shanghaiToday(), 6), ...params]
  );
  res.json({ code: 0, data: list });
});

router.get('/boarding/inventory', async (req, res) => {
  const roomTypeId = normalizeId(req.query.roomTypeId, '房型 ID');
  const roomType = await getAdminRoomType(roomTypeId);

  const today = B.shanghaiToday();
  const from = req.query.from === undefined || req.query.from === '' ? today : req.query.from;
  const to = req.query.to === undefined || req.query.to === '' ? B.addDays(from, 29) : req.query.to;
  if (!B.isValidDateString(from)) throw new HttpError(400, 'from 格式不正确，应为 YYYY-MM-DD');
  if (!B.isValidDateString(to)) throw new HttpError(400, 'to 格式不正确，应为 YYYY-MM-DD');
  const span = B.diffDays(from, to) + 1;
  if (span <= 0) throw new HttpError(400, 'to 必须不早于 from');
  if (span > 90) throw new HttpError(400, '房态区间最多 90 天');

  const rows = await db.all(
    `SELECT stay_date, total_count, available_count, price_cents FROM boarding_inventory
     WHERE room_type_id = ? AND stay_date >= ? AND stay_date <= ?`,
    [roomTypeId, from, to]
  );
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
    });
  }

  const cageCount = await B.activeCageCount(roomType.id);
  res.json({
    code: 0,
    data: {
      room_type: {
        id: roomType.id,
        store_id: roomType.store_id,
        store_name: roomType.store_name,
        name: roomType.name,
        // 后台价格日历需要知道可售总数上限（A-03/B-03）
        cage_count: cageCount,
        max_total_count: cageCount,
      },
      from,
      to,
      days,
    },
  });
});

// 按区间批量设置可售总数与单晚价格（房间 × 日期，闭区间）
router.put('/boarding/inventory', async (req, res) => {
  const body = req.body || {};
  const roomTypeId = normalizeId(body.roomTypeId, '房型 ID');
  const startDate = B.normalizeDate(body.startDate, '开始日期');
  const endDate = B.normalizeDate(body.endDate, '结束日期');
  const totalCount = normalizeTotalCount(body.totalCount);
  const priceCents =
    body.price === undefined || body.price === null || body.price === ''
      ? null
      : normalizePriceCents(body.price, { required: true });

  const today = B.shanghaiToday();
  if (startDate < today) throw new HttpError(400, '开始日期不能早于今天');
  if (endDate < startDate) throw new HttpError(400, '结束日期不能早于开始日期');
  const span = B.diffDays(startDate, endDate) + 1;
  if (span > 60) throw new HttpError(400, '单次最多维护 60 天的房态');

  const result = await db.withTransaction(async (tx) => {
    const roomType = await getAdminRoomType(roomTypeId);
    // Q-B-01：房态总数不得超过该房型可用笼位数，保证入住时一定能分到具体笼位
    const cageCount = await B.activeCageCount(roomType.id, tx);
    if (cageCount === 0) throw new HttpError(400, '请先维护房型笼位');
    if (totalCount > cageCount) {
      throw new HttpError(400, `可售总数不能超过该房型可用笼位数（${cageCount}）`);
    }

    const days = [];
    for (let index = 0; index < span; index += 1) {
      const date = B.addDays(startDate, index);
      const row = await tx.get(
        'SELECT total_count, available_count, price_cents FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?',
        [roomType.id, date]
      );
      const occupied = row ? row.total_count - row.available_count : 0;
      if (totalCount < occupied) {
        throw new HttpError(400, `${date} 已有 ${occupied} 个预约占用，可售总数不能小于已占用数`);
      }
      const price = priceCents === null ? (row ? row.price_cents : roomType.daily_price_cents) : priceCents;
      const available = totalCount - occupied;
      if (row) {
        await tx.run(
          `UPDATE boarding_inventory SET total_count = ?, available_count = ?, price_cents = ?
           WHERE room_type_id = ? AND stay_date = ?`,
          [totalCount, available, price, roomType.id, date]
        );
      } else {
        await tx.run(
          `INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents)
           VALUES (?, ?, ?, ?, ?)`,
          [roomType.id, date, totalCount, available, price]
        );
      }
      days.push({
        date,
        total_count: totalCount,
        available_count: available,
        occupied_count: occupied,
        price_cents: price,
      });
    }
    return { room_type_id: roomType.id, updated: days.length, days };
  });

  res.json({ code: 0, data: result });
});

// ---------- 寄养：预约列表与超时处理 ----------
router.get('/boarding/bookings', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  await B.expirePendingBookings();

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

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM boarding_bookings b ${whereSql}`, params);
  const list = (
    await db.all(
      `SELECT b.*, u.username FROM boarding_bookings b JOIN users u ON u.id = b.user_id
       ${whereSql} ORDER BY b.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    )
  ).map((booking) => {
    const data = B.serializeBooking(booking, { withNights: false });
    delete data.notes;
    return data;
  });

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

router.post('/boarding/expire-pending', async (req, res) => {
  const bookingIds = await B.expirePendingBookings();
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

router.post('/boarding/room-types', async (req, res) => {
  const body = req.body || {};
  const storeId = normalizeId(body.storeId, '门店 ID');
  const store = await db.get('SELECT id FROM stores WHERE id = ?', [storeId]);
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
  const priceCents = normalizePriceCents(body.dailyPrice, { required: true });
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

  const roomTypeId = await db.withTransaction(async (tx) => {
    let newRoomTypeId;
    try {
      const info = await tx.run(
        `INSERT INTO boarding_room_types
           (store_id, name, description, pet_species, capacity, daily_price_cents, area_sqm, facilities, image_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [storeId, name, description, petSpecies, capacity, priceCents, areaSqm, facilities, imageUrl]
      );
      newRoomTypeId = info.insertId;
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '该门店下房型名称已存在');
      throw e;
    }

    for (let index = 1; index <= cageCount; index += 1) {
      const code = String(index).padStart(2, '0');
      await tx.run(
        "INSERT INTO boarding_cages (room_type_id, code, name, status) VALUES (?, ?, ?, 'active')",
        [newRoomTypeId, code, code]
      );
    }

    const today = B.shanghaiToday();
    for (let offset = 0; offset < openDays; offset += 1) {
      const date = B.addDays(today, offset);
      const price = isWeekendNight(date) ? Math.round(priceCents * 1.2) : priceCents;
      await tx.run(
        `INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents)
         VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id`,
        [newRoomTypeId, date, cageCount, cageCount, price]
      );
    }
    return newRoomTypeId;
  });

  const roomType = await getAdminRoomType(roomTypeId);
  res.json({
    code: 0,
    data: {
      ...roomType,
      cage_count: await B.activeCageCount(roomType.id),
      opened_days: openDays,
    },
  });
});

router.put('/boarding/room-types/:id', async (req, res) => {
  const roomType = await getAdminRoomType(req.params.id);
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
      : normalizePriceCents(body.dailyPrice, { required: true });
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
    await db.run(
      `UPDATE boarding_room_types
       SET name = ?, description = ?, pet_species = ?, capacity = ?, daily_price_cents = ?,
           area_sqm = ?, facilities = ?, image_url = ?, status = ?
       WHERE id = ?`,
      [
        name,
        description,
        petSpecies,
        capacity,
        priceCents,
        areaSqm,
        facilities,
        imageUrl,
        status,
        roomType.id,
      ]
    );
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '该门店下房型名称已存在');
    throw e;
  }

  const updated = await getAdminRoomType(roomType.id);
  res.json({
    code: 0,
    data: {
      ...updated,
      cage_count: await B.activeCageCount(updated.id),
    },
  });
});

// ---------- 寄养：笼位维护 ----------
router.get('/boarding/cages', async (req, res) => {
  const roomTypeId = normalizeId(req.query.roomTypeId, '房型 ID');
  const roomType = await getAdminRoomType(roomTypeId);

  const cages = await db.all(
    `SELECT c.*,
       (SELECT b.id FROM boarding_cage_assignments a
          JOIN boarding_bookings b ON b.id = a.booking_id
         WHERE a.cage_id = c.id AND a.status = 'active' ORDER BY a.id LIMIT 1) AS active_booking_id
     FROM boarding_cages c WHERE c.room_type_id = ? ORDER BY c.code, c.id`,
    [roomType.id]
  );
  const list = [];
  for (const cage of cages) {
    const { active_booking_id: bookingId, ...rest } = cage;
    const booking = bookingId
      ? await db.get('SELECT id, pet_name, check_out_date FROM boarding_bookings WHERE id = ?', [bookingId])
      : null;
    list.push({ ...rest, current_booking: booking || null });
  }

  res.json({
    code: 0,
    data: {
      room_type: { id: roomType.id, name: roomType.name, cage_count: await B.activeCageCount(roomType.id) },
      list,
    },
  });
});

router.post('/boarding/cages', async (req, res) => {
  const body = req.body || {};
  const roomTypeId = normalizeId(body.roomTypeId, '房型 ID');
  const roomType = await getAdminRoomType(roomTypeId);
  const code = normalizeText(body.code ?? '', { field: '笼位编号', max: 20, required: true });
  const name =
    body.name === undefined ? code : normalizeText(body.name, { field: '笼位名称', max: 40 });
  const note = body.note === undefined ? '' : normalizeText(body.note, { field: '备注', max: 200 });

  const result = await db.withTransaction(async (tx) => {
    const oldCount = await B.activeCageCount(roomType.id, tx);
    let info;
    try {
      info = await tx.run(
        "INSERT INTO boarding_cages (room_type_id, code, name, note, status) VALUES (?, ?, ?, ?, 'active')",
        [roomType.id, code, name, note]
      );
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '该房型下笼位编号已存在');
      throw e;
    }
    const sync = await B.syncInventoryForCageDelta(roomType.id, oldCount, 1, tx);
    return { id: info.insertId, inventory_updated: sync.updated };
  });

  const cage = await db.get('SELECT * FROM boarding_cages WHERE id = ?', [result.id]);
  res.json({
    code: 0,
    data: { ...cage, cage_count: await B.activeCageCount(roomType.id), inventory_updated: result.inventory_updated },
  });
});

router.put('/boarding/cages/:id', async (req, res) => {
  const cage = await db.get('SELECT * FROM boarding_cages WHERE id = ?', [req.params.id]);
  if (!cage) return res.status(404).json({ code: 404, message: '笼位不存在' });

  const body = req.body || {};
  const code = body.code === undefined ? cage.code : normalizeText(body.code, { field: '笼位编号', max: 20, required: true });
  const name = body.name === undefined ? cage.name : normalizeText(body.name, { field: '笼位名称', max: 40 });
  const note = body.note === undefined ? cage.note : normalizeText(body.note, { field: '备注', max: 200 });
  const status =
    body.status === undefined
      ? cage.status
      : normalizeEnum(body.status, ['active', 'maintenance', 'inactive'], '笼位状态');

  const inventoryUpdated = await db.withTransaction(async (tx) => {
    let updated = 0;
    if (status !== cage.status) {
      const oldCount = await B.activeCageCount(cage.room_type_id, tx);
      if (cage.status === 'active' && status !== 'active') {
        // E-04：停用前检查未来逐晚占用，返回具体日期供前端提示换笼
        const conflict = await B.listFutureCageOccupiedDates(cage.id, tx);
        if (conflict.total > 0) {
          throw new HttpError(
            409,
            `该笼位在未来仍有 ${conflict.total} 天占用（${B.formatConflictDates(conflict.dates, conflict.total)}），请先换笼后再停用`,
            { conflict_dates: conflict.dates, conflict_total: conflict.total }
          );
        }
        const sync = await B.syncInventoryForCageDelta(cage.room_type_id, oldCount, -1, tx);
        if (!sync.ok) {
          throw new HttpError(409, `${sync.date} 房态总数已超过可用笼位数，无法停用该笼位`);
        }
        updated = sync.updated;
      } else if (cage.status !== 'active' && status === 'active') {
        updated = (await B.syncInventoryForCageDelta(cage.room_type_id, oldCount, 1, tx)).updated;
      }
    }

    try {
      await tx.run('UPDATE boarding_cages SET code = ?, name = ?, note = ?, status = ? WHERE id = ?', [
        code,
        name,
        note,
        status,
        cage.id,
      ]);
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '该房型下笼位编号已存在');
      throw e;
    }
    return updated;
  });

  const updated = await db.get('SELECT * FROM boarding_cages WHERE id = ?', [cage.id]);
  res.json({
    code: 0,
    data: {
      ...updated,
      cage_count: await B.activeCageCount(cage.room_type_id),
      inventory_updated: inventoryUpdated,
    },
  });
});

router.delete('/boarding/cages/:id', async (req, res) => {
  const cage = await db.get('SELECT * FROM boarding_cages WHERE id = ?', [req.params.id]);
  if (!cage) return res.status(404).json({ code: 404, message: '笼位不存在' });

  // E-04：未来仍被占用时返回 conflict_dates，便于前端引导换笼
  const conflict = await B.listFutureCageOccupiedDates(cage.id);
  if (conflict.total > 0) {
    throw new HttpError(
      409,
      `该笼位在未来仍有 ${conflict.total} 天占用（${B.formatConflictDates(conflict.dates, conflict.total)}），请先换笼后再删除`,
      { conflict_dates: conflict.dates, conflict_total: conflict.total }
    );
  }

  const used = await db.get(
    'SELECT COUNT(*) AS n FROM boarding_cage_assignments WHERE cage_id = ?',
    [cage.id]
  );
  if (used.n > 0) throw new HttpError(409, '该笼位存在历史占用记录，请改为停用');

  await db.withTransaction(async (tx) => {
    if (cage.status === 'active') {
      const oldCount = await B.activeCageCount(cage.room_type_id, tx);
      const sync = await B.syncInventoryForCageDelta(cage.room_type_id, oldCount, -1, tx);
      if (!sync.ok) {
        throw new HttpError(409, `${sync.date} 房态总数已超过可用笼位数，无法删除该笼位`);
      }
    }
    await tx.run('DELETE FROM boarding_cages WHERE id = ?', [cage.id]);
  });

  res.json({ code: 0, data: { id: cage.id, deleted: true, cage_count: await B.activeCageCount(cage.room_type_id) } });
});

// ---------- 寄养评价审核（B-21，契约 §9.2） ----------
router.get('/boarding/reviews', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
  const result = await BR.listReviewsForAdmin({
    status: req.query.status,
    storeId: req.query.storeId,
    page,
    pageSize,
  });
  res.json({ code: 0, data: result });
});

router.put('/boarding/reviews/:id/visibility', async (req, res) => {
  const body = req.body || {};
  const review = await BR.setReviewVisibility(
    req.params.id,
    body.status,
    body.reason,
    req.user.id
  );
  res.json({ code: 0, data: review });
});

// ---------- 售后管理 ----------
async function getAfterSaleOr404(id, tx = db) {
  const afterSale = await A.getAfterSale(id, undefined, tx);
  if (!afterSale) throw new HttpError(404, '售后单不存在');
  return afterSale;
}

async function afterSaleDetail(row) {
  const order = await db.get('SELECT order_no FROM orders WHERE id = ?', [row.order_id]);
  return { ...(await A.serializeAfterSale(row)), order_no: order ? order.order_no : null };
}

router.get('/after-sales', async (req, res) => {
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

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM after_sales a ${whereSql}`, params);
  const rows = await db.all(
    `SELECT a.*, u.username, o.order_no
     FROM after_sales a
     JOIN users u ON u.id = a.user_id
     JOIN orders o ON o.id = a.order_id
     ${whereSql} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  const list = [];
  for (const row of rows) list.push(await A.serializeAfterSale(row));

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

router.post('/after-sales/:id/approve', async (req, res) => {
  const body = req.body || {};
  const refundCents = normalizePriceCents(body.refundAmount, { required: true, field: '金额' });

  const afterSaleId = await db.withTransaction(async (tx) => {
    const afterSale = await getAfterSaleOr404(req.params.id, tx);
    if (afterSale.status !== 'applied') throw new HttpError(400, '当前售后状态不可审批');
    if (refundCents <= 0) throw new HttpError(400, '退款金额必须大于 0');
    // S4-A1：锁订单行后按「行实付 − 已累计退款」校验，防止并发审批累计超付
    await tx.get('SELECT id FROM order_items WHERE id = ? FOR UPDATE', [afterSale.order_item_id]);
    const refundedCents = await A.sumRefundedCents(afterSale.order_item_id, tx);
    const refundableCents = Math.max(0, afterSale.item_amount_cents - refundedCents);
    if (refundableCents <= 0) {
      throw new HttpError(400, '该商品行已全额退款，不能重复审批');
    }
    if (refundCents > refundableCents) {
      throw new HttpError(
        400,
        `退款金额不能超过该行实付 ¥${(afterSale.item_amount_cents / 100).toFixed(2)} 扣除已退 ¥${(refundedCents / 100).toFixed(2)} 后的剩余可退 ¥${(refundableCents / 100).toFixed(2)}`
      );
    }

    // P-12：仅退款审批通过即自动模拟退款并关闭；退货退款需先填退货物流再确认收货
    const autoRefund = afterSale.type === 'refund_only';
    const info = autoRefund
      ? await tx.run(
          `UPDATE after_sales
           SET status = 'closed', refund_cents = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(),
               refunded_at = UTC_TIMESTAMP(), closed_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
           WHERE id = ? AND status = 'applied'`,
          [refundCents, req.user.id, afterSale.id]
        )
      : await tx.run(
          `UPDATE after_sales
           SET status = 'approved', refund_cents = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(),
               updated_at = UTC_TIMESTAMP()
           WHERE id = ? AND status = 'applied'`,
          [refundCents, req.user.id, afterSale.id]
        );
    if (!info.affectedRows) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');

    await N.notify(tx, {
      userId: afterSale.user_id,
      type: 'after_sale_update',
      title: autoRefund ? '售后已退款并关闭' : '售后申请已通过',
      body: autoRefund
        ? `售后单 ${afterSale.after_sale_no} 已通过并完成退款 ¥${(refundCents / 100).toFixed(2)}（不退运费），本次售后已关闭。`
        : `售后单 ${afterSale.after_sale_no} 已通过，退款金额 ¥${(refundCents / 100).toFixed(2)}。请填写退货物流单号后等待商家确认收货。`,
      refType: 'after_sale',
      refId: afterSale.id,
      dedupeKey: `after_sale:${afterSale.id}:${autoRefund ? 'closed' : 'approved'}`,
    });
    return afterSale.id;
  });

  res.json({ code: 0, data: await afterSaleDetail(await A.getAfterSale(afterSaleId)) });
});

router.post('/after-sales/:id/reject', async (req, res) => {
  const reason = normalizeText(req.body?.reason, { field: '拒绝原因', max: 200, required: true });

  const afterSaleId = await db.withTransaction(async (tx) => {
    const afterSale = await getAfterSaleOr404(req.params.id, tx);
    if (afterSale.status !== 'applied') throw new HttpError(400, '当前售后状态不可拒绝');
    const info = await tx.run(
      `UPDATE after_sales
       SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(),
           updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'applied'`,
      [reason, req.user.id, afterSale.id]
    );
    if (!info.affectedRows) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    await N.notify(tx, {
      userId: afterSale.user_id,
      type: 'after_sale_update',
      title: '售后申请被拒绝',
      body: `售后单 ${afterSale.after_sale_no} 未通过审核：${reason}。如有疑问可重新提交申请。`,
      refType: 'after_sale',
      refId: afterSale.id,
      dedupeKey: `after_sale:${afterSale.id}:rejected`,
    });
    return afterSale.id;
  });

  res.json({ code: 0, data: await afterSaleDetail(await A.getAfterSale(afterSaleId)) });
});

router.post('/after-sales/:id/refund', async (req, res) => {
  const afterSaleId = await db.withTransaction(async (tx) => {
    const afterSale = await getAfterSaleOr404(req.params.id, tx);
    if (afterSale.status !== 'approved') throw new HttpError(400, '当前售后状态不可退款');
    const info = await tx.run(
      `UPDATE after_sales
       SET status = 'refunded', refunded_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'approved'`,
      [afterSale.id]
    );
    if (!info.affectedRows) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    await N.notify(tx, {
      userId: afterSale.user_id,
      type: 'after_sale_update',
      title: '售后退款完成',
      body: `售后单 ${afterSale.after_sale_no} 已完成退款 ¥${((afterSale.refund_cents || 0) / 100).toFixed(2)}（不退运费）。`,
      refType: 'after_sale',
      refId: afterSale.id,
      dedupeKey: `after_sale:${afterSale.id}:refunded`,
    });
    return afterSale.id;
  });

  res.json({ code: 0, data: await afterSaleDetail(await A.getAfterSale(afterSaleId)) });
});

// 退货退款：确认收货后自动退款并关闭
router.post('/after-sales/:id/confirm-receipt', async (req, res) => {
  const afterSaleId = await db.withTransaction(async (tx) => {
    const afterSale = await getAfterSaleOr404(req.params.id, tx);
    if (afterSale.status !== 'approved') throw new HttpError(400, '当前售后状态不可确认收货');
    if (!afterSale.return_tracking_no) {
      throw new HttpError(400, '请先填写退货物流单号');
    }
    const info = await tx.run(
      `UPDATE after_sales
       SET status = 'closed', refunded_at = UTC_TIMESTAMP(), closed_at = UTC_TIMESTAMP(),
           updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'approved'`,
      [afterSale.id]
    );
    if (!info.affectedRows) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    await N.notify(tx, {
      userId: afterSale.user_id,
      type: 'after_sale_update',
      title: '退货已确认，售后关闭',
      body: `售后单 ${afterSale.after_sale_no} 已确认收货并完成退款 ¥${((afterSale.refund_cents || 0) / 100).toFixed(2)}（不退运费），本次售后已关闭。`,
      refType: 'after_sale',
      refId: afterSale.id,
      dedupeKey: `after_sale:${afterSale.id}:closed`,
    });
    return afterSale.id;
  });

  res.json({ code: 0, data: await afterSaleDetail(await A.getAfterSale(afterSaleId)) });
});

// 关闭已退款售后（closed 终态）
router.post('/after-sales/:id/close', async (req, res) => {
  const afterSaleId = await db.withTransaction(async (tx) => {
    const afterSale = await getAfterSaleOr404(req.params.id, tx);
    if (afterSale.status !== 'refunded') throw new HttpError(400, '当前售后状态不可关闭');
    const info = await tx.run(
      `UPDATE after_sales
       SET status = 'closed', closed_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'refunded'`,
      [afterSale.id]
    );
    if (!info.affectedRows) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    await N.notify(tx, {
      userId: afterSale.user_id,
      type: 'after_sale_update',
      title: '售后已关闭',
      body: `售后单 ${afterSale.after_sale_no} 已关闭，如仍有问题可对同一商品重新申请售后。`,
      refType: 'after_sale',
      refId: afterSale.id,
      dedupeKey: `after_sale:${afterSale.id}:closed`,
    });
    return afterSale.id;
  });

  res.json({ code: 0, data: await afterSaleDetail(await A.getAfterSale(afterSaleId)) });
});
const SERVICE_PRICING_TYPES = ['per_stay', 'per_night', 'per_unit'];
const SERVICE_SPECIES = ['dog', 'cat', 'other', 'all'];
const SERVICE_STATUSES = ['active', 'inactive'];

router.get('/boarding/services', async (req, res) => {
  const list = await db.all('SELECT * FROM boarding_services ORDER BY id');
  res.json({ code: 0, data: list });
});

router.post('/boarding/services', async (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '服务名称', max: 60, required: true });
  const description =
    body.description === undefined
      ? ''
      : normalizeText(body.description, { field: '服务说明', max: 500 });
  const pricingType = normalizeEnum(body.pricingType, SERVICE_PRICING_TYPES, '计价方式');
  const priceCents = normalizePriceCents(body.price, { required: true });
  const petSpecies =
    body.petSpecies === undefined ? 'all' : normalizeEnum(body.petSpecies, SERVICE_SPECIES, '适用物种');
  const status =
    body.status === undefined ? 'active' : normalizeEnum(body.status, SERVICE_STATUSES, '服务状态');

  try {
    const info = await db.run(
      `INSERT INTO boarding_services (name, description, pricing_type, price_cents, pet_species, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [name, description, pricingType, priceCents, petSpecies, status]
    );
    res.json({ code: 0, data: await db.get('SELECT * FROM boarding_services WHERE id = ?', [info.insertId]) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '服务名称已存在');
    throw e;
  }
});

router.put('/boarding/services/:id', async (req, res) => {
  const service = await db.get('SELECT * FROM boarding_services WHERE id = ?', [req.params.id]);
  if (!service) throw new HttpError(404, '附加服务不存在');

  const body = req.body || {};
  const name =
    body.name === undefined
      ? service.name
      : normalizeText(body.name, { field: '服务名称', max: 60, required: true });
  const description =
    body.description === undefined
      ? service.description
      : normalizeText(body.description, { field: '服务说明', max: 500 });
  const pricingType =
    body.pricingType === undefined
      ? service.pricing_type
      : normalizeEnum(body.pricingType, SERVICE_PRICING_TYPES, '计价方式');
  const priceCents = normalizePriceCents(body.price) ?? service.price_cents;
  const petSpecies =
    body.petSpecies === undefined
      ? service.pet_species
      : normalizeEnum(body.petSpecies, SERVICE_SPECIES, '适用物种');
  const status =
    body.status === undefined
      ? service.status
      : normalizeEnum(body.status, SERVICE_STATUSES, '服务状态');

  try {
    await db.run(
      `UPDATE boarding_services
       SET name = ?, description = ?, pricing_type = ?, price_cents = ?, pet_species = ?, status = ?
       WHERE id = ?`,
      [name, description, pricingType, priceCents, petSpecies, status, service.id]
    );
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '服务名称已存在');
    throw e;
  }
  res.json({ code: 0, data: await db.get('SELECT * FROM boarding_services WHERE id = ?', [service.id]) });
});

// 软下架：历史预约快照不受影响
router.delete('/boarding/services/:id', async (req, res) => {
  const info = await db.run(
    "UPDATE boarding_services SET status = 'inactive' WHERE id = ? AND status != 'inactive'",
    [req.params.id]
  );
  if (!info.affectedRows) {
    const exists = await db.get('SELECT id FROM boarding_services WHERE id = ?', [req.params.id]);
    if (!exists) throw new HttpError(404, '附加服务不存在');
  }
  res.json({ code: 0, data: { id: Number(req.params.id), status: 'inactive' } });
});

// ---------- 运费模板（P-08 / BE-21） ----------
function normalizePositiveNumber(value, field, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 10000) {
    throw new HttpError(400, `${field}必须是大于 0 且不超过 10000 的数字`);
  }
  return Math.round(number * 100) / 100;
}

function normalizeSurchargeCents(value) {
  const cents = Number(value);
  if (!Number.isInteger(cents) || cents < 0 || cents > 1000000) {
    throw new HttpError(400, '偏远加价必须是不超过 1000000 的整数分');
  }
  return cents;
}

function normalizeRemoteRegions(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new HttpError(400, '偏远区域必须是数组');
  if (value.length > 40) throw new HttpError(400, '偏远区域最多 40 条');
  const seen = new Set();
  return value.map((item) => {
    const province = normalizeText(item?.province, { field: '偏远区域省份', max: 40, required: true });
    if (seen.has(province)) throw new HttpError(400, '偏远区域省份不能重复');
    seen.add(province);
    return { province, surchargeCents: normalizeSurchargeCents(item?.surchargeCents) };
  });
}

async function insertRegions(tx, templateId, regions) {
  for (const region of regions || []) {
    await tx.run(
      'INSERT INTO freight_template_regions (template_id, province, surcharge_cents) VALUES (?, ?, ?)',
      [templateId, region.province, region.surchargeCents]
    );
  }
}

router.get('/freight-templates', async (req, res) => {
  const rows = await db.all('SELECT * FROM freight_templates ORDER BY id');
  const list = [];
  for (const row of rows) {
    list.push(F.serializeTemplate(row, await F.listRegions(row.id)));
  }
  res.json({ code: 0, data: list });
});

router.post('/freight-templates', async (req, res) => {
  const body = req.body || {};
  const name = normalizeText(body.name ?? '', { field: '模板名称', max: 60, required: true });
  const calcType = normalizeEnum(body.calcType, F.CALC_TYPES, '计费方式');
  const firstUnit = normalizePositiveNumber(body.firstUnit, '首件/首重数量', 1);
  const additionalStep = normalizePositiveNumber(body.additionalStep, '续件/续重步长', 1);
  const firstUnitCents = normalizePriceCents(body.firstUnitPrice, { field: '首件/首重运费' }) ?? 0;
  const additionalUnitCents =
    normalizePriceCents(body.additionalUnitPrice, { field: '续件/续重运费' }) ?? 0;
  const freeOverCents = normalizePriceCents(body.freeOverAmount, { field: '包邮门槛' }) ?? 0;
  const isDefault = body.isDefault === true || body.isDefault === 1;
  const status =
    body.status === undefined ? 'active' : normalizeEnum(body.status, F.TEMPLATE_STATUSES, '模板状态');
  const regions = normalizeRemoteRegions(body.remoteRegions) || [];

  if (calcType === 'free_over' && freeOverCents <= 0) {
    throw new HttpError(400, '满额包邮模板需设置大于 0 的包邮门槛');
  }

  const templateId = await db.withTransaction(async (tx) => {
    if (isDefault) {
      await tx.run('UPDATE freight_templates SET is_default = 0 WHERE is_default = 1');
    }
    let info;
    try {
      info = await tx.run(
        `INSERT INTO freight_templates
           (name, calc_type, first_unit, additional_step, first_unit_cents, additional_unit_cents,
            free_over_cents, is_default, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          name,
          calcType,
          firstUnit,
          additionalStep,
          firstUnitCents,
          additionalUnitCents,
          freeOverCents,
          isDefault ? 1 : 0,
          status,
        ]
      );
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '模板名称已存在');
      throw e;
    }
    await insertRegions(tx, info.insertId, regions);
    return info.insertId;
  });

  res.json({ code: 0, data: await F.getTemplate(templateId) });
});

router.put('/freight-templates/:id', async (req, res) => {
  const template = await F.getTemplate(req.params.id);
  if (!template) throw new HttpError(404, '运费模板不存在');

  const body = req.body || {};
  const name =
    body.name === undefined
      ? template.name
      : normalizeText(body.name, { field: '模板名称', max: 60, required: true });
  const calcType =
    body.calcType === undefined ? template.calc_type : normalizeEnum(body.calcType, F.CALC_TYPES, '计费方式');
  const firstUnit =
    body.firstUnit === undefined
      ? template.first_unit
      : normalizePositiveNumber(body.firstUnit, '首件/首重数量', template.first_unit);
  const additionalStep =
    body.additionalStep === undefined
      ? template.additional_step
      : normalizePositiveNumber(body.additionalStep, '续件/续重步长', template.additional_step);
  const firstUnitCents =
    normalizePriceCents(body.firstUnitPrice, { field: '首件/首重运费' }) ?? template.first_unit_cents;
  const additionalUnitCents =
    normalizePriceCents(body.additionalUnitPrice, { field: '续件/续重运费' }) ??
    template.additional_unit_cents;
  const freeOverCents =
    normalizePriceCents(body.freeOverAmount, { field: '包邮门槛' }) ?? template.free_over_cents;
  const isDefault =
    body.isDefault === undefined ? template.is_default : body.isDefault === true || body.isDefault === 1;
  const status =
    body.status === undefined
      ? template.status
      : normalizeEnum(body.status, F.TEMPLATE_STATUSES, '模板状态');
  const regions = normalizeRemoteRegions(body.remoteRegions);

  if (calcType === 'free_over' && freeOverCents <= 0) {
    throw new HttpError(400, '满额包邮模板需设置大于 0 的包邮门槛');
  }

  await db.withTransaction(async (tx) => {
    if (isDefault) {
      await tx.run('UPDATE freight_templates SET is_default = 0 WHERE is_default = 1 AND id != ?', [
        template.id,
      ]);
    }
    try {
      await tx.run(
        `UPDATE freight_templates
         SET name = ?, calc_type = ?, first_unit = ?, additional_step = ?, first_unit_cents = ?,
             additional_unit_cents = ?, free_over_cents = ?, is_default = ?, status = ?
         WHERE id = ?`,
        [
          name,
          calcType,
          firstUnit,
          additionalStep,
          firstUnitCents,
          additionalUnitCents,
          freeOverCents,
          isDefault ? 1 : 0,
          status,
          template.id,
        ]
      );
    } catch (e) {
      if (isUniqueError(e)) throw new HttpError(409, '模板名称已存在');
      throw e;
    }
    if (regions !== undefined) {
      await tx.run('DELETE FROM freight_template_regions WHERE template_id = ?', [template.id]);
      await insertRegions(tx, template.id, regions);
    }
  });

  res.json({ code: 0, data: await F.getTemplate(template.id) });
});

router.delete('/freight-templates/:id', async (req, res) => {
  const info = await db.run(
    "UPDATE freight_templates SET status = 'inactive', is_default = 0 WHERE id = ? AND status != 'inactive'",
    [req.params.id]
  );
  if (!info.affectedRows) {
    const exists = await db.get('SELECT id FROM freight_templates WHERE id = ?', [req.params.id]);
    if (!exists) throw new HttpError(404, '运费模板不存在');
  }
  res.json({ code: 0, data: { id: Number(req.params.id), status: 'inactive' } });
});

// ---------- 低库存预警（P-11 / BE-24） ----------
const LOW_STOCK_DEFAULT = (() => {
  const value = Number(process.env.LOW_STOCK_THRESHOLD ?? 10);
  return Number.isInteger(value) && value >= 0 ? value : 10;
})();

async function stockAlertCount(tx = db) {
  const row = await tx.get(
    `SELECT COUNT(*) AS n FROM products
     WHERE status = 'on_sale' AND stock <= COALESCE(low_stock_threshold, ?)`,
    [LOW_STOCK_DEFAULT]
  );
  return row.n;
}

// 每日首次访问为管理员生成 1 条汇总提醒（幂等键含日期）
async function notifyLowStockDigest(count) {
  if (count <= 0) return;
  try {
    const admins = await db.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'");
    for (const admin of admins) {
      await N.notify(db, {
        userId: admin.id,
        type: 'low_stock_digest',
        title: '低库存预警',
        body: `当前有 ${count} 个在售商品库存低于阈值，请及时补货。`,
        refType: 'stock_alert',
        dedupeKey: `low_stock:digest:${B.shanghaiToday()}`,
      });
    }
  } catch (e) {
    console.error(`[stock-alert] 汇总通知失败：${e.message}`);
  }
}

router.get('/stock-alerts', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));

  const total = await stockAlertCount();
  const list = await db.all(
    `SELECT p.id, p.name, p.stock, COALESCE(p.low_stock_threshold, ?) AS threshold,
            COALESCE(p.low_stock_threshold, ?) - p.stock AS shortage,
            p.low_stock_threshold
     FROM products p
     WHERE p.status = 'on_sale' AND p.stock <= COALESCE(p.low_stock_threshold, ?)
     ORDER BY shortage DESC, p.id
     LIMIT ? OFFSET ?`,
    [LOW_STOCK_DEFAULT, LOW_STOCK_DEFAULT, LOW_STOCK_DEFAULT, pageSize, (page - 1) * pageSize]
  );

  await notifyLowStockDigest(total);

  res.json({
    code: 0,
    data: {
      list,
      total,
      page,
      pageSize,
      alert_count: total,
      threshold_default: LOW_STOCK_DEFAULT,
    },
  });
});

router.get('/stock-alerts/summary', async (req, res) => {
  res.json({
    code: 0,
    data: { count: await stockAlertCount(), threshold_default: LOW_STOCK_DEFAULT },
  });
});

// ---------- 店员账号管理（G-06 / BE-26） ----------
const STAFF_USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const STAFF_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STAFF_STATUSES = ['active', 'disabled'];

function normalizeStaffPassword(value, field = '密码') {
  if (typeof value !== 'string' || value.length < 8 || value.length > 72) {
    throw new HttpError(400, `${field}长度需为 8-72 位`);
  }
  return value;
}

function normalizeStaffEmail(value) {
  const email = normalizeText(value ?? '', { field: '邮箱', max: 120, required: true }).toLowerCase();
  if (!STAFF_EMAIL_PATTERN.test(email)) throw new HttpError(400, '邮箱格式不正确');
  return email;
}

async function normalizeStaffStoreId(value, { required = false } = {}) {
  if (value === undefined) {
    if (required) throw new HttpError(400, '所属门店不能为空');
    return undefined;
  }
  if (value === null || value === '') {
    if (required) throw new HttpError(400, '所属门店不能为空');
    return null;
  }
  const storeId = normalizeId(value, '门店 ID');
  const store = await db.get('SELECT id FROM stores WHERE id = ?', [storeId]);
  if (!store) throw new HttpError(400, '门店不存在');
  return storeId;
}

async function getStaffOr404(id) {
  const staff = await db.get(
    `SELECT u.*, s.name AS store_name FROM users u LEFT JOIN stores s ON s.id = u.store_id
     WHERE u.id = ? AND u.role = 'staff'`,
    [id]
  );
  if (!staff) throw new HttpError(404, '店员不存在');
  return staff;
}

function serializeStaff(staff) {
  return {
    id: staff.id,
    username: staff.username,
    email: staff.email,
    role: staff.role,
    store_id: staff.store_id,
    store_name: staff.store_name ?? null,
    status: staff.status,
    created_at: staff.created_at,
  };
}

router.get('/staff', async (req, res) => {
  const where = ["u.role = 'staff'"];
  const params = [];
  const { status, storeId } = req.query;
  if (status !== undefined && status !== '') {
    if (!STAFF_STATUSES.includes(status)) throw new HttpError(400, '未知的账号状态');
    where.push('u.status = ?');
    params.push(status);
  }
  if (storeId !== undefined && storeId !== '') {
    where.push('u.store_id = ?');
    params.push(normalizeId(storeId, '门店 ID'));
  }
  const rows = await db.all(
    `SELECT u.*, s.name AS store_name FROM users u LEFT JOIN stores s ON s.id = u.store_id
     WHERE ${where.join(' AND ')} ORDER BY u.id`,
    params
  );
  res.json({ code: 0, data: { list: rows.map(serializeStaff) } });
});

router.post('/staff', async (req, res) => {
  const body = req.body || {};
  const username = normalizeText(body.username ?? '', { field: '用户名', max: 20, required: true });
  if (!STAFF_USERNAME_PATTERN.test(username)) {
    throw new HttpError(400, '用户名需为 3-20 位字母、数字或下划线');
  }
  const email = normalizeStaffEmail(body.email);
  const password = normalizeStaffPassword(body.password);
  const storeId = await normalizeStaffStoreId(body.storeId, { required: true });
  const status =
    body.status === undefined ? 'active' : normalizeEnum(body.status, STAFF_STATUSES, '账号状态');

  try {
    const info = await db.run(
      `INSERT INTO users (username, email, password_hash, role, status, store_id)
       VALUES (?, ?, ?, 'staff', ?, ?)`,
      [username, email, bcrypt.hashSync(password, 10), status, storeId]
    );
    res.json({ code: 0, data: serializeStaff(await getStaffOr404(info.insertId)) });
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '用户名或邮箱已被占用');
    throw e;
  }
});

router.put('/staff/:id', async (req, res) => {
  const staff = await getStaffOr404(req.params.id);
  const body = req.body || {};

  const email = body.email === undefined ? staff.email : normalizeStaffEmail(body.email);
  const storeId =
    body.storeId === undefined ? staff.store_id : await normalizeStaffStoreId(body.storeId);
  const status =
    body.status === undefined ? staff.status : normalizeEnum(body.status, STAFF_STATUSES, '账号状态');
  const passwordHash =
    body.password === undefined ? staff.password_hash : bcrypt.hashSync(normalizeStaffPassword(body.password), 10);

  try {
    await db.run(
      'UPDATE users SET email = ?, store_id = ?, status = ?, password_hash = ? WHERE id = ?',
      [email, storeId, status, passwordHash, staff.id]
    );
  } catch (e) {
    if (isUniqueError(e)) throw new HttpError(409, '用户名或邮箱已被占用');
    throw e;
  }
  res.json({ code: 0, data: serializeStaff(await getStaffOr404(staff.id)) });
});

router.post('/staff/:id/reset-password', async (req, res) => {
  const staff = await getStaffOr404(req.params.id);
  const password = normalizeStaffPassword(req.body?.password);
  await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [
    bcrypt.hashSync(password, 10),
    staff.id,
  ]);
  res.json({ code: 0, data: { id: staff.id, reset: true } });
});

// 停用采用软状态，保留历史操作人归属
router.delete('/staff/:id', async (req, res) => {
  const staff = await getStaffOr404(req.params.id);
  await db.run("UPDATE users SET status = 'disabled' WHERE id = ?", [staff.id]);
  res.json({ code: 0, data: serializeStaff(await getStaffOr404(staff.id)) });
});

module.exports = router;
