// S4 · P-08 运费模板与 P-11 低库存预警（AC-O-10/11、AC-P-10~13）
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth } = api;

async function createTemplate(adminToken, body) {
  const res = await request(app)
    .post('/api/admin/freight-templates')
    .set(auth(adminToken))
    .send(body);
  assert.equal(res.status, 200, res.text);
  return res.body.data;
}

async function createOrderWithProvince(token, province, address = '上海市静安区测试路 1 号') {
  return request(app).post('/api/orders').set(auth(token)).send({ address, province });
}

test('AC-O-10 按件运费：首件 8 元 + 续件 3 元，3 件运费 14 元；偏远加价', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const template = await createTemplate(admin, {
    name: '默认按件运费',
    calcType: 'by_piece',
    firstUnit: 1,
    additionalStep: 1,
    firstUnitPrice: 8,
    additionalUnitPrice: 3,
    isDefault: true,
    remoteRegions: [{ province: '新疆', surchargeCents: 800 }],
  });
  assert.equal(template.calc_type, 'by_piece');
  assert.equal(template.first_unit_cents, 800);
  assert.equal(template.regions[0].province, '新疆');

  const product = await api.createProduct(admin, { name: '运费按件商品', price: 10, stock: 50 });
  await api.addToCart(user.token, product.id, 3);
  const order = (await createOrderWithProvince(user.token, '上海')).body.data;
  assert.equal(order.goods_cents, 3000);
  assert.equal(order.freight_cents, 1400);
  assert.equal(order.total_cents, 4400);

  // 偏远区域加价：首件 8 + 加价 8 = 16 元
  await api.addToCart(user.token, product.id, 1);
  const remote = (await createOrderWithProvince(user.token, '新疆', '新疆乌鲁木齐市测试路 1 号')).body.data;
  assert.equal(remote.goods_cents, 1000);
  assert.equal(remote.freight_cents, 1600);
  assert.equal(remote.total_cents, 2600);
});

test('AC-O-11 满额包邮边界：等于阈值包邮，低于阈值收运费', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const template = await createTemplate(admin, {
    name: '满额包邮模板',
    calcType: 'free_over',
    firstUnit: 1,
    additionalStep: 1,
    firstUnitPrice: 8,
    additionalUnitPrice: 0,
    freeOverAmount: 99,
    isDefault: true,
  });

  const atThreshold = await api.createProduct(admin, { name: '刚好 99 元商品', price: 99, stock: 10 });
  await api.addToCart(user.token, atThreshold.id, 1);
  const freeOrder = (await createOrderWithProvince(user.token, '上海')).body.data;
  assert.equal(freeOrder.goods_cents, 9900);
  assert.equal(freeOrder.freight_cents, 0);
  assert.equal(freeOrder.total_cents, 9900);

  const belowThreshold = await api.createProduct(admin, { name: '差一分钱商品', price: 98.99, stock: 10 });
  await api.addToCart(user.token, belowThreshold.id, 1);
  const paidOrder = (await createOrderWithProvince(user.token, '上海')).body.data;
  assert.equal(paidOrder.goods_cents, 9899);
  assert.equal(paidOrder.freight_cents, 800);
  assert.equal(paidOrder.total_cents, 10699);

  // 切换为按重量：首重 1kg 10 元 + 续重 0.5kg 4 元，1.5kg = 14 元
  const updated = await request(app)
    .put(`/api/admin/freight-templates/${template.id}`)
    .set(auth(admin))
    .send({
      calcType: 'by_weight',
      firstUnit: 1,
      additionalStep: 0.5,
      firstUnitPrice: 10,
      additionalUnitPrice: 4,
    });
  assert.equal(updated.status, 200, updated.text);

  const weighted = await api.createProduct(admin, {
    name: '称重商品',
    price: 10,
    stock: 10,
    weight_g: 500,
  });
  await api.addToCart(user.token, weighted.id, 3);
  const weightOrder = (await createOrderWithProvince(user.token, '上海')).body.data;
  assert.equal(weightOrder.goods_cents, 3000);
  assert.equal(weightOrder.freight_cents, 1400);
});

test('AC-P-10/P-11/P-12 低库存等于阈值预警、补货移出、下架过滤、单品覆盖', async () => {
  const admin = await api.login('admin', 'admin123');
  const alerts = async () => {
    const res = await request(app)
      .get('/api/admin/stock-alerts')
      .query({ pageSize: 100 })
      .set(auth(admin));
    assert.equal(res.status, 200, res.text);
    return res.body.data;
  };

  const product = await api.createProduct(admin, { name: '低库存商品', price: 10, stock: 10 });
  let data = await alerts();
  let row = data.list.find((item) => item.id === product.id);
  assert.ok(row, '库存等于阈值应进入预警');
  assert.equal(row.threshold, 10);
  assert.equal(row.shortage, 0);

  // 补货到 11 → 自动移出
  assert.equal(
    (await request(app).put(`/api/admin/products/${product.id}`).set(auth(admin)).send({ stock: 11 })).status,
    200
  );
  data = await alerts();
  assert.ok(!data.list.some((item) => item.id === product.id));

  // 下架商品不计入
  const offShelf = await api.createProduct(admin, { name: '下架低库存', price: 10, stock: 1 });
  assert.equal(
    (
      await request(app)
        .put(`/api/admin/products/${offShelf.id}`)
        .set(auth(admin))
        .send({ status: 'off_shelf' })
    ).status,
    200
  );
  data = await alerts();
  assert.ok(!data.list.some((item) => item.id === offShelf.id));

  // 单品覆盖阈值：库存 20、阈值 25 → 预警且缺口 5
  const overridden = await api.createProduct(admin, {
    name: '单品阈值商品',
    price: 10,
    stock: 20,
    low_stock_threshold: 25,
  });
  data = await alerts();
  row = data.list.find((item) => item.id === overridden.id);
  assert.ok(row);
  assert.equal(row.threshold, 25);
  assert.equal(row.shortage, 5);

  const summary = await request(app).get('/api/admin/stock-alerts/summary').set(auth(admin));
  assert.equal(summary.status, 200);
  assert.equal(summary.body.data.count, data.total);
});

test('AC-P-13 同一天管理员多次进入仅 1 条低库存汇总提醒', async () => {
  const admin = await api.login('admin', 'admin123');
  await db.run("DELETE FROM notifications WHERE type = 'low_stock_digest'");

  await api.createProduct(admin, { name: '汇总提醒商品', price: 10, stock: 5 });
  assert.equal((await request(app).get('/api/admin/stock-alerts').set(auth(admin))).status, 200);
  assert.equal((await request(app).get('/api/admin/stock-alerts').set(auth(admin))).status, 200);

  const list = await request(app)
    .get('/api/notifications')
    .query({ pageSize: 50 })
    .set(auth(admin));
  assert.equal(list.status, 200);
  const digests = list.body.data.list.filter((item) => item.type === 'low_stock_digest');
  assert.equal(digests.length, 1);
  assert.match(digests[0].body, /低库存|库存低于阈值/);
});
