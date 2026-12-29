const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired } = require('../middleware/auth');
const { HttpError, ORDER_STATUSES, getOrderWithItems, changeStatus } = require('../services/order');
const { latestAfterSaleForItem } = require('../services/afterSale');
const F = require('../services/freight');
const S = require('../services/shipment');

const router = createRouter();
router.use(authRequired);

const MAX_PAGE_SIZE = 50;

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
async function insertOrder(
  tx,
  userId,
  totalCents,
  address,
  { freightCents = 0, province = '', receiverName = '', receiverPhone = '', addressId = null } = {}
) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const info = await tx.run(
        `INSERT INTO orders (order_no, user_id, status, total_cents, freight_cents, address, province,
                             receiver_name, receiver_phone, address_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [genOrderNo(), userId, 'pending', totalCents, freightCents, address, province,
          receiverName, receiverPhone, addressId]
      );
      return info.insertId;
    } catch (e) {
      if (!db.isDuplicate(e)) throw e;
      if (!String(e.key || '').includes('order_no')) throw e;
    }
  }
  throw new HttpError(500, '订单号生成失败，请稍后重试');
}

// P-08：解析下单地址。addressId 与手填 address 二选一（BC-05，同时传 400）；
// 都未传时回退默认地址；都没有则报错。
async function resolveOrderAddress(tx, body, userId) {
  const addressId = body?.addressId;
  // Z-3：互斥按字段存在判定——address 键存在（含空白字符串）即视为手填，与 addressId 冲突 400
  const hasAddressField = body?.address !== undefined && body?.address !== null;
  const manualAddress = typeof body?.address === 'string' ? body.address.trim() : '';

  if (addressId !== undefined && addressId !== null && hasAddressField) {
    throw new HttpError(400, 'addressId 与 address 不能同时传');
  }

  if (addressId !== undefined && addressId !== null) {
    if (!Number.isInteger(addressId)) throw new HttpError(400, 'addressId 不合法');
    const row = await tx.get(
      'SELECT * FROM user_addresses WHERE id = ? AND user_id = ?',
      [addressId, userId]
    );
    // 跨用户/不存在统一报错，不暴露他人地址
    if (!row) throw new HttpError(400, '收货地址不存在');
    return {
      address: `${row.province}${row.city}${row.district}${row.detail}`,
      province: row.province,
      receiverName: row.receiver,
      receiverPhone: row.phone,
      addressId: row.id,
    };
  }

  if (manualAddress) {
    if (manualAddress.length > 200) {
      throw new HttpError(400, '收货地址不能超过 200 个字符');
    }
    const province = typeof body?.province === 'string' ? body.province.trim() : '';
    if (province.length > 40) throw new HttpError(400, '省份不能超过 40 个字符');
    return { address: manualAddress, province, receiverName: '', receiverPhone: '', addressId: null };
  }

  const fallback = await tx.get(
    'SELECT * FROM user_addresses WHERE user_id = ? AND is_default = 1 LIMIT 1',
    [userId]
  );
  if (!fallback) throw new HttpError(400, '请填写收货地址');
  return {
    address: `${fallback.province}${fallback.city}${fallback.district}${fallback.detail}`,
    province: fallback.province,
    receiverName: fallback.receiver,
    receiverPhone: fallback.phone,
    addressId: fallback.id,
  };
}

router.post('/', async (req, res) => {
  const orderId = await db.withTransaction(async (tx) => {
    const shipping = await resolveOrderAddress(tx, req.body, req.user.id);
    const { address, province } = shipping;

    const cart = await tx.all(
      `SELECT ci.product_id, ci.quantity, p.name, p.price_cents, p.stock, p.status, p.weight_g
       FROM cart_items ci JOIN products p ON p.id = ci.product_id
       WHERE ci.user_id = ?
       ORDER BY ci.product_id`,
      [req.user.id]
    );
    if (!cart.length) throw new HttpError(400, '购物车为空');

    const goodsCents = cart.reduce((sum, item) => sum + item.price_cents * item.quantity, 0);
    const pieceCount = cart.reduce((sum, item) => sum + item.quantity, 0);
    const weightGrams = cart.reduce((sum, item) => sum + (item.weight_g || 0) * item.quantity, 0);

    // P-08：按当前启用模板计算运费；无模板时保持 v2 的 0 运费
    const template = await F.getActiveTemplate(tx);
    const freightCents = F.computeFreightCents(template, {
      goodsCents,
      pieceCount,
      weightGrams,
      province,
    });
    const totalCents = goodsCents + freightCents;

    const newOrderId = await insertOrder(tx, req.user.id, totalCents, address, {
      freightCents,
      province,
      receiverName: shipping.receiverName,
      receiverPhone: shipping.receiverPhone,
      addressId: shipping.addressId,
    });

    for (const item of cart) {
      if (item.status !== 'on_sale') throw new HttpError(400, `「${item.name}」已下架`);
      const info = await tx.run('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?', [
        item.quantity,
        item.product_id,
        item.quantity,
      ]);
      if (!info.affectedRows) throw new HttpError(400, `「${item.name}」库存不足`);
      await tx.run(
        'INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity) VALUES (?, ?, ?, ?, ?)',
        [newOrderId, item.product_id, item.name, item.price_cents, item.quantity]
      );
    }
    await tx.run('DELETE FROM cart_items WHERE user_id = ?', [req.user.id]);
    return newOrderId;
  });

  res.json({ code: 0, data: await getOrderWithItems(orderId) });
});

router.get('/', async (req, res) => {
  const { page, pageSize } = parsePaging(req.query);
  const status = parseStatusFilter(req.query.status);

  const where = ['user_id = ?'];
  const params = [req.user.id];
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM orders ${whereSql}`, params);
  const list = await db.all(`SELECT * FROM orders ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, [
    ...params,
    pageSize,
    (page - 1) * pageSize,
  ]);
  for (const order of list) {
    order.items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    order.goods_cents = order.total_cents - (order.freight_cents || 0);
    order.freight_cents = order.freight_cents || 0;
  }

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

router.get('/:id', async (req, res) => {
  const order = await db.get('SELECT * FROM orders WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id,
  ]);
  if (!order) return res.status(404).json({ code: 404, message: '订单不存在' });
  order.items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
  order.goods_cents = order.total_cents - (order.freight_cents || 0);
  order.freight_cents = order.freight_cents || 0;
  // P-09：物流节点按 event_time DESC, id DESC 倒序；未发货时空数组
  await S.attachShipment(order);
  // 订单详情携带每个商品行的最新售后摘要，便于前端展示入口与进度
  for (const item of order.items) {
    item.after_sale = await latestAfterSaleForItem(item.id);
  }
  res.json({ code: 0, data: order });
});

router.post('/:id/pay', async (req, res) => {
  const orderId = await changeStatus(req.params.id, 'paid', { userId: req.user.id });
  res.json({ code: 0, data: await getOrderWithItems(orderId) });
});

router.post('/:id/cancel', async (req, res) => {
  const orderId = await changeStatus(req.params.id, 'cancelled', { userId: req.user.id });
  res.json({ code: 0, data: await getOrderWithItems(orderId) });
});

module.exports = router;
