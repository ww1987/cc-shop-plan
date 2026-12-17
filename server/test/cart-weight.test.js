// D-2：购物车行需返回商品重量，供前端汇总重量并按重量模板报价
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth } = api;

test('GET /api/cart 返回商品行 weight_g，取商品表当前值且其余字段不变', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const product = await api.createProduct(admin, {
    name: '称重猫砂 5kg',
    price: 29.9,
    stock: 20,
    weight_g: 500,
  });

  await api.addToCart(user.token, product.id, 2);
  const res = await request(app).get('/api/cart').set(auth(user.token));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.length, 1);
  const [row] = res.body.data;
  assert.equal(row.product_id, product.id);
  assert.equal(row.quantity, 2);
  assert.equal(row.name, '称重猫砂 5kg');
  assert.equal(row.price_cents, 2990);
  assert.equal(row.stock, 20);
  assert.equal(row.weight_g, 500);

  // 管理员调整商品重量后，购物车行返回最新值，数量不受影响
  const updated = await request(app)
    .put(`/api/admin/products/${product.id}`)
    .set(auth(admin))
    .send({ weight_g: 800 });
  assert.equal(updated.status, 200, updated.text);

  const after = (await request(app).get('/api/cart').set(auth(user.token))).body.data;
  assert.equal(after[0].weight_g, 800);
  assert.equal(after[0].quantity, 2);
});

test('商品未配置重量时购物车行 weight_g 为 0（非 null/缺省）', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const product = await api.createProduct(admin, { name: '无重量商品', price: 10, stock: 5 });

  await api.addToCart(user.token, product.id, 1);
  const cart = (await request(app).get('/api/cart').set(auth(user.token))).body.data;
  assert.equal(cart.length, 1);
  assert.equal(cart[0].weight_g, 0);
});
