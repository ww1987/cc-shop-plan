// 不变量：库存不超卖、取消回补、管理端库存为绝对值设置、订单状态机守卫
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { app, auth } = api;

test('下单扣减库存，取消订单回补库存', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const product = await api.createProduct(admin, { name: '库存回补商品', price: 19.9, stock: 10 });

  await api.addToCart(user.token, product.id, 3);
  const created = await api.createOrder(user.token);
  assert.equal(created.status, 200);
  assert.equal(created.body.data.total_cents, 5970);
  assert.equal(created.body.data.status, 'pending');
  assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', [product.id])).stock, 7);

  const cancelled = await api.request(app)
    .post(`/api/orders/${created.body.data.id}/cancel`)
    .set(auth(user.token));
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'cancelled');
  assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', [product.id])).stock, 10);
});

test('库存不足时下单失败且库存不为负，购物车不丢', async () => {
  const admin = await api.login('admin', 'admin123');
  const buyer1 = await api.newUser();
  const buyer2 = await api.newUser();
  const product = await api.createProduct(admin, { name: '超卖守卫商品', price: 10, stock: 2 });

  await api.addToCart(buyer1.token, product.id, 2);
  await api.addToCart(buyer2.token, product.id, 2);

  const first = await api.createOrder(buyer1.token);
  assert.equal(first.status, 200);
  assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', [product.id])).stock, 0);

  const second = await api.createOrder(buyer2.token);
  assert.equal(second.status, 400);
  assert.match(second.body.message, /库存不足/);
  assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', [product.id])).stock, 0);
  assert.equal(
    (await db.get('SELECT COUNT(*) AS n FROM orders WHERE user_id = ?', [buyer2.user.id])).n,
    0
  );
  // 事务回滚后购物车仍保留，便于用户调整
  const cart = await api.request(app).get('/api/cart').set(auth(buyer2.token));
  assert.equal(cart.body.data.length, 1);
});

test('并发下单同一件库存只有一单成功', async () => {
  const admin = await api.login('admin', 'admin123');
  const product = await api.createProduct(admin, { name: '并发抢购商品', price: 10, stock: 1 });
  const buyers = await Promise.all([api.newUser(), api.newUser(), api.newUser(), api.newUser()]);
  for (const buyer of buyers) await api.addToCart(buyer.token, product.id, 1);

  const ordersBefore = (await db.get('SELECT COUNT(*) AS n FROM orders')).n;
  const results = await Promise.all(buyers.map((buyer) => api.createOrder(buyer.token)));
  assert.deepEqual(
    results.map((res) => res.status).sort(),
    [200, 400, 400, 400]
  );
  assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', [product.id])).stock, 0);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM orders')).n, ordersBefore + 1);
});

test('管理端库存按绝对值设置：未传不改、null 拒绝、显式覆盖', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const product = await api.createProduct(admin, { name: '库存绝对值商品', price: 10, stock: 10 });

  await api.addToCart(user.token, product.id, 2);
  assert.equal((await api.createOrder(user.token)).status, 200);
  assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', [product.id])).stock, 8);

  // 只改名称时库存保持被扣减后的值，不会被整体回写
  const renamed = await api
    .request(app)
    .put(`/api/admin/products/${product.id}`)
    .set(auth(admin))
    .send({ name: '库存绝对值商品（改名）' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.data.stock, 8);

  const nullStock = await api
    .request(app)
    .put(`/api/admin/products/${product.id}`)
    .set(auth(admin))
    .send({ stock: null });
  assert.equal(nullStock.status, 400);
  assert.match(nullStock.body.message, /库存不能为空/);

  const negative = await api
    .request(app)
    .put(`/api/admin/products/${product.id}`)
    .set(auth(admin))
    .send({ stock: -1 });
  assert.equal(negative.status, 400);

  const absolute = await api
    .request(app)
    .put(`/api/admin/products/${product.id}`)
    .set(auth(admin))
    .send({ stock: 50 });
  assert.equal(absolute.status, 200);
  assert.equal(absolute.body.data.stock, 50);
});

test('并发加购同一新商品不返回 500，数量合并成功（M-03）', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const product = await api.createProduct(admin, { name: '并发加购商品', price: 10, stock: 100 });

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      api.request(app).post('/api/cart').set(auth(user.token)).send({ productId: product.id, quantity: 1 })
    )
  );
  assert.deepEqual(
    results.map((res) => res.status),
    [200, 200, 200, 200, 200],
    `并发加购不应出现 500：${results.map((res) => res.status).join(',')}`
  );

  const cart = await api.request(app).get('/api/cart').set(auth(user.token));
  assert.equal(cart.body.data.length, 1);
  assert.equal(cart.body.data[0].quantity, 5, '并发加购应合并到同一行');
});

test('订单状态机：只能按 待支付→已支付→已发货→已完成 流转，完成时间落库', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const product = await api.createProduct(admin, { name: '状态机商品', price: 30, stock: 5 });
  await api.addToCart(user.token, product.id, 1);
  const orderId = (await api.createOrder(user.token)).body.data.id;

  const illegal = await api
    .request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF0000000004' });
  assert.equal(illegal.status, 400);

  const paid = await api
    .request(app)
    .put(`/api/admin/orders/${orderId}/status`)
    .set(auth(admin))
    .send({ status: 'paid' });
  assert.equal(paid.status, 200);

  // 已支付订单用户侧不可取消
  const cancelPaid = await api
    .request(app)
    .post(`/api/orders/${orderId}/cancel`)
    .set(auth(user.token));
  assert.equal(cancelPaid.status, 400);

  const shipped = await api
    .request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF0000000005' });
  assert.equal(shipped.status, 200);

  const completed = await api
    .request(app)
    .put(`/api/admin/orders/${orderId}/status`)
    .set(auth(admin))
    .send({ status: 'completed' });
  assert.equal(completed.status, 200);
  assert.ok(completed.body.data.completed_at, '完成时间用于售后 7 天时限');
  assert.equal(completed.body.data.status, 'completed');

  const again = await api
    .request(app)
    .put(`/api/admin/orders/${orderId}/status`)
    .set(auth(admin))
    .send({ status: 'completed' });
  assert.equal(again.status, 400);
});
