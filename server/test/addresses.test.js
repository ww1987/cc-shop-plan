// P-08 地址簿（BE-20）与下单地址快照：AC-O-08 / O-09 / O-12
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const { request, app, auth, login, newUser, createProduct, addToCart } = require('./helpers/api');

// 契约 §4.1：手机号 6~20 位数字/加号/连字符，应用层校验
const PHONE_OK = ['13800138000', '+86-138-0013-8000', '021-63200000'];
const PHONE_BAD = ['12345', '138001380001111111111', '138@0013#8000', ''];

function validAddress(overrides = {}) {
  return {
    receiver: '张三',
    phone: '13800138000',
    province: '上海',
    city: '上海市',
    district: '静安区',
    detail: '测试路 1 号 101 室',
    postalCode: '200000',
    ...overrides,
  };
}

async function createAddress(token, overrides) {
  const res = await request(app).post('/api/addresses').set(auth(token)).send(validAddress(overrides));
  assert.equal(res.status, 200, `创建地址失败: ${res.text}`);
  return res.body.data;
}

test('新建地址：第一条自动为默认，响应字段与契约一致', async () => {
  const { token } = await newUser();
  const data = await createAddress(token);

  assert.ok(data.id > 0);
  assert.equal(data.receiver, '张三');
  assert.equal(data.is_default, true);
  assert.equal(data.postal_code, '200000');
  assert.ok(data.created_at);
  assert.ok(data.updated_at);
});

test('手机号校验：6~20 位数字/加号/连字符，不合法返回 400', async () => {
  const { token } = await newUser();
  for (const phone of PHONE_BAD) {
    const res = await request(app).post('/api/addresses').set(auth(token)).send(validAddress({ phone }));
    assert.equal(res.status, 400, `phone=${phone} 应被拒绝`);
    assert.equal(res.body.message, '手机号格式不正确');
  }
  for (const phone of PHONE_OK) {
    const res = await request(app).post('/api/addresses').set(auth(token)).send(validAddress({ phone }));
    assert.equal(res.status, 200);
  }
});

test('字段校验：收货人/详细地址必填且限长，邮编限 10', async () => {
  const { token } = await newUser();
  const cases = [
    [validAddress({ receiver: '' }), /收货人/],
    [validAddress({ detail: '' }), /详细地址/],
    [validAddress({ detail: '地'.repeat(121) }), /详细地址/],
    [validAddress({ receiver: '张'.repeat(41) }), /收货人/],
    [validAddress({ postalCode: '1'.repeat(11) }), /邮编/],
  ];
  for (const [payload, pattern] of cases) {
    const res = await request(app).post('/api/addresses').set(auth(token)).send(payload);
    assert.equal(res.status, 400);
    assert.match(res.body.message, pattern);
  }
});

test('每人最多 20 条，第 21 条返回 400', async () => {
  const { token } = await newUser();
  for (let i = 0; i < 20; i += 1) {
    await createAddress(token, { detail: `测试路 ${i} 号` });
  }
  const res = await request(app).post('/api/addresses').set(auth(token)).send(validAddress());
  assert.equal(res.status, 400);
  assert.equal(res.body.message, '地址数量已达上限（20 条）');
});

test('列表：默认地址优先，其余按 id DESC；默认唯一', async () => {
  const { token } = await newUser();
  const first = await createAddress(token, { detail: '路 1 号' });
  const second = await createAddress(token, { detail: '路 2 号' });
  const third = await createAddress(token, { detail: '路 3 号' });

  let list = (await request(app).get('/api/addresses').set(auth(token))).body.data;
  assert.equal(list.length, 3);
  // 默认（first）优先，其余 id DESC
  assert.deepEqual(list.map((a) => a.id), [first.id, third.id, second.id]);
  assert.equal(list.filter((a) => a.is_default).length, 1);
  assert.equal(list[0].id, first.id);

  const res = await request(app).post(`/api/addresses/${third.id}/default`).set(auth(token));
  assert.equal(res.status, 200);
  assert.equal(res.body.data.is_default, true);

  // 设默认后再设一次（幂等）与已默认地址重复设默认均 200，且唯一
  await request(app).post(`/api/addresses/${third.id}/default`).set(auth(token));
  list = (await request(app).get('/api/addresses').set(auth(token))).body.data;
  assert.equal(list.filter((a) => a.is_default).length, 1);
  assert.equal(list.find((a) => a.id === third.id).is_default, true);
  assert.equal(list.find((a) => a.id === first.id).is_default, false);
});

test('PUT：字段选填；isDefault=true 切换默认，isDefault=false 不取消当前默认', async () => {
  const { token } = await newUser();
  const first = await createAddress(token, { detail: '路 1 号' });
  const second = await createAddress(token, { detail: '路 2 号' });
  assert.equal(first.is_default, true);

  // 仅改电话，其余保持
  let res = await request(app).put(`/api/addresses/${second.id}`).set(auth(token))
    .send({ phone: '021-63200000' });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.phone, '021-63200000');
  assert.equal(res.body.data.detail, '路 2 号');
  assert.equal(res.body.data.is_default, false);

  // isDefault=true 切换默认
  res = await request(app).put(`/api/addresses/${second.id}`).set(auth(token)).send({ isDefault: true });
  assert.equal(res.body.data.is_default, true);
  const list = (await request(app).get('/api/addresses').set(auth(token))).body.data;
  assert.equal(list.find((a) => a.id === first.id).is_default, false);

  // isDefault=false 不取消当前默认
  res = await request(app).put(`/api/addresses/${second.id}`).set(auth(token)).send({ isDefault: false });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.is_default, true);
});

test('删除默认地址：回退到剩余 id 最大的一条；删除最后一条无默认', async () => {
  const { token } = await newUser();
  const first = await createAddress(token, { detail: '路 1 号' });
  const second = await createAddress(token, { detail: '路 2 号' });
  const third = await createAddress(token, { detail: '路 3 号' });

  // 删除默认（first），回退到 id 最大的 third
  let res = await request(app).delete(`/api/addresses/${first.id}`).set(auth(token));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { id: first.id, deleted: true, default_id: third.id });

  let list = (await request(app).get('/api/addresses').set(auth(token))).body.data;
  assert.equal(list.filter((a) => a.is_default).length, 1);
  assert.equal(list.find((a) => a.id === third.id).is_default, true);

  // 删除非默认地址：默认不变
  res = await request(app).delete(`/api/addresses/${second.id}`).set(auth(token));
  assert.equal(res.body.data.default_id, third.id);

  // 删除最后一条：default_id 为 null
  res = await request(app).delete(`/api/addresses/${third.id}`).set(auth(token));
  assert.equal(res.body.data.default_id, null);
  list = (await request(app).get('/api/addresses').set(auth(token))).body.data;
  assert.equal(list.length, 0);
});

test('跨用户访问统一 404；删除不存在地址 404；未登录 401', async () => {
  const alice = await newUser();
  const bob = await newUser();
  const addr = await createAddress(alice.token);

  let res = await request(app).put(`/api/addresses/${addr.id}`).set(auth(bob.token)).send({ phone: '13800138000' });
  assert.equal(res.status, 404);
  res = await request(app).post(`/api/addresses/${addr.id}/default`).set(auth(bob.token));
  assert.equal(res.status, 404);
  res = await request(app).delete(`/api/addresses/${addr.id}`).set(auth(bob.token));
  assert.equal(res.status, 404);
  // bob 删除自己不存在（或已删）的地址同样 404
  res = await request(app).delete('/api/addresses/999999').set(auth(bob.token));
  assert.equal(res.status, 404);
  // alice 的地址未被 bob 操作破坏
  res = await request(app).get('/api/addresses').set(auth(alice.token));
  assert.equal(res.body.data.length, 1);

  res = await request(app).get('/api/addresses');
  assert.equal(res.status, 401);
});

test('下单用 addressId：写入收件人/电话/地址快照，province 取地址省', async () => {
  const user = await newUser();
  const admin = await login('admin', 'admin123');
  const product = await createProduct(admin, { price: 10, stock: 10 });
  await addToCart(user.token, product.id, 2);
  const addr = await createAddress(user.token, {
    province: '广东',
    city: '深圳市',
    district: '南山区',
    detail: '科技园 8 号',
    postalCode: '',
  });

  const res = await request(app).post('/api/orders').set(auth(user.token)).send({ addressId: addr.id });
  assert.equal(res.status, 200, res.text);
  const order = res.body.data;
  assert.equal(order.address_id, addr.id);
  assert.equal(order.receiver_name, '张三');
  assert.equal(order.receiver_phone, '13800138000');
  assert.equal(order.address, '广东深圳市南山区科技园 8 号');
  assert.equal(order.province, '广东');
});

test('下单未传地址：回退默认地址；同时传 addressId 与 address 返回 400', async () => {
  const user = await newUser();
  const admin = await login('admin', 'admin123');
  const product = await createProduct(admin, { price: 10, stock: 10 });
  await addToCart(user.token, product.id, 1);
  const addr = await createAddress(user.token, { detail: '默认路 9 号' });
  await createAddress(user.token, { detail: '非默认路 10 号' });

  const res = await request(app).post('/api/orders').set(auth(user.token)).send({});
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.address_id, addr.id);
  assert.equal(res.body.data.address, '上海上海市静安区默认路 9 号');
  assert.equal(res.body.data.receiver_name, '张三');

  // BC-05：addressId 与 address 互斥
  const conflict = await request(app).post('/api/orders').set(auth(user.token))
    .send({ addressId: addr.id, address: '手填地址' });
  assert.equal(conflict.status, 400);
});

test('下单手填地址仍可用（旧前端兼容），不写收件人快照', async () => {
  const user = await newUser();
  const admin = await login('admin', 'admin123');
  const product = await createProduct(admin, { price: 10, stock: 10 });
  await addToCart(user.token, product.id, 1);
  await createAddress(user.token, { detail: '默认路 11 号' });

  const res = await request(app).post('/api/orders').set(auth(user.token))
    .send({ address: '手填地址 12 号', province: '浙江' });
  assert.equal(res.status, 200, res.text);
  const order = res.body.data;
  assert.equal(order.address, '手填地址 12 号');
  assert.equal(order.province, '浙江');
  assert.equal(order.address_id, null);
  assert.equal(order.receiver_name, '');
  assert.equal(order.receiver_phone, '');
});

test('地址簿修改不影响历史订单快照（AC-O-12）', async () => {
  const user = await newUser();
  const admin = await login('admin', 'admin123');
  const product = await createProduct(admin, { price: 10, stock: 10 });
  await addToCart(user.token, product.id, 1);
  const addr = await createAddress(user.token, { detail: '原始路 1 号' });

  const res = await request(app).post('/api/orders').set(auth(user.token)).send({ addressId: addr.id });
  assert.equal(res.status, 200);
  const orderId = res.body.data.id;

  // 修改并删除地址簿条目，订单快照保持不变
  await request(app).put(`/api/addresses/${addr.id}`).set(auth(user.token)).send({ detail: '修改后的路 2 号' });
  await request(app).delete(`/api/addresses/${addr.id}`).set(auth(user.token));

  const order = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  assert.equal(order.address, '上海上海市静安区原始路 1 号');
  assert.equal(order.receiver_name, '张三');
  assert.equal(order.address_id, null); // ON DELETE SET NULL，文本快照保留

  const after = await request(app).get(`/api/orders/${orderId}`).set(auth(user.token));
  assert.equal(after.body.data.address, '上海上海市静安区原始路 1 号');
});

test('DEF-01 并发回归：19 条时并发 5 个请求，只有 1 个成功且总数不超 20', async () => {
  const { token } = await newUser();
  for (let i = 0; i < 19; i += 1) {
    await createAddress(token, { detail: `测试路 ${i} 号` });
  }

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      request(app).post('/api/addresses').set(auth(token)).send(validAddress())
    )
  );

  const ok = results.filter((r) => r.status === 200);
  const limited = results.filter((r) => r.status === 400);
  assert.equal(ok.length, 1, `应只有 1 个请求成功，实际 ${ok.length} 个`);
  assert.equal(limited.length, 4);
  for (const res of limited) {
    assert.equal(res.body.message, '地址数量已达上限（20 条）');
  }

  const list = (await request(app).get('/api/addresses').set(auth(token))).body.data;
  assert.equal(list.length, 20);
});

test('DEF-01 并发回归：并发设默认地址，最终仍只有一条默认', async () => {
  const { token } = await newUser();
  const addrs = [];
  for (let i = 0; i < 4; i += 1) addrs.push(await createAddress(token, { detail: `并发路 ${i} 号` }));

  await Promise.all(
    addrs.map((a) => request(app).post(`/api/addresses/${a.id}/default`).set(auth(token)))
  );

  const list = (await request(app).get('/api/addresses').set(auth(token))).body.data;
  assert.equal(list.filter((a) => a.is_default).length, 1);
});

test('Z-2：PUT 刷新 updated_at，切换默认只刷新目标行', async () => {
  const { token } = await newUser();
  const first = await createAddress(token, { detail: '路 1 号' });
  const second = await createAddress(token, { detail: '路 2 号' });

  await new Promise((r) => setTimeout(r, 1100)); // DATETIME 精度为秒，留出可观测的时间差

  let res = await request(app).put(`/api/addresses/${second.id}`).set(auth(token))
    .send({ detail: '路 2 号改' });
  assert.equal(res.status, 200);
  const afterPut = await db.get('SELECT * FROM user_addresses WHERE id = ?', [second.id]);
  assert.ok(afterPut.updated_at > afterPut.created_at, 'PUT 后 updated_at 应晚于 created_at');

  const firstBefore = await db.get('SELECT * FROM user_addresses WHERE id = ?', [first.id]);
  await new Promise((r) => setTimeout(r, 1100)); // 秒级精度：与上一次 PUT 错开 1 秒以上

  res = await request(app).put(`/api/addresses/${second.id}`).set(auth(token)).send({ isDefault: true });
  assert.equal(res.body.data.is_default, true);
  const firstAfter = await db.get('SELECT * FROM user_addresses WHERE id = ?', [first.id]);
  assert.equal(firstAfter.updated_at, firstBefore.updated_at, '失去默认的行不刷 updated_at');

  const secondAfter = await db.get('SELECT * FROM user_addresses WHERE id = ?', [second.id]);
  assert.ok(secondAfter.updated_at > afterPut.updated_at, '新默认行刷新 updated_at');
});

test('Z-1：下单引用不存在/他人的 addressId 统一 400「收货地址不存在」，订单未创建', async () => {
  const user = await newUser();
  const other = await newUser();
  const addr = await createAddress(other.token);

  const admin = await login('admin', 'admin123');
  const product = await createProduct(admin, { price: 10, stock: 10 });
  await addToCart(user.token, product.id, 1);

  let res = await request(app).post('/api/orders').set(auth(user.token)).send({ addressId: 999999 });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, '收货地址不存在');

  res = await request(app).post('/api/orders').set(auth(user.token)).send({ addressId: addr.id });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, '收货地址不存在');

  const countRow = await db.get('SELECT COUNT(*) AS n FROM orders WHERE user_id = ?', [user.user.id]);
  assert.equal(countRow.n, 0, '400 时不应创建订单');
});

test('Z-1：无地址且不传 address 返回 400「请填写收货地址」', async () => {
  const user = await newUser();
  const admin = await login('admin', 'admin123');
  const product = await createProduct(admin, { price: 10, stock: 10 });
  await addToCart(user.token, product.id, 1);

  const res = await request(app).post('/api/orders').set(auth(user.token)).send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.message, '请填写收货地址');
});

test('Z-3：addressId 与空白字符串 address 同时传按字段存在判定 400', async () => {
  const user = await newUser();
  const admin = await login('admin', 'admin123');
  const product = await createProduct(admin, { price: 10, stock: 10 });
  await addToCart(user.token, product.id, 1);
  const addr = await createAddress(user.token);

  const res = await request(app).post('/api/orders').set(auth(user.token))
    .send({ addressId: addr.id, address: '   ' });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'addressId 与 address 不能同时传');
});
