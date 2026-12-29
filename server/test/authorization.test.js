// 不变量：越权访问一律 404，管理端/门店端权限边界不可绕过
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;

test('他人的订单、购物车、宠物、预约、售后一律 404', async () => {
  const admin = await api.login('admin', 'admin123');
  const owner = await api.newUser();
  const stranger = await api.newUser();

  const product = await api.createProduct(admin, { name: '越权测试商品', price: 20, stock: 10 });
  await api.addToCart(owner.token, product.id, 1);

  const orderRes = await api.createOrder(owner.token);
  const order = orderRes.body.data;
  const item = order.items[0];
  await request(app).post(`/api/orders/${order.id}/pay`).set(auth(owner.token));
  await request(app)
    .post(`/api/admin/orders/${order.id}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF0000000003' });
  await request(app)
    .put(`/api/admin/orders/${order.id}/status`)
    .set(auth(admin))
    .send({ status: 'completed' });

  const afterSale = await request(app)
    .post('/api/after-sales')
    .set(auth(owner.token))
    .send({ orderItemId: item.id, type: 'refund_only', reason: '商品破损' });
  assert.equal(afterSale.status, 200);

  await api.addToCart(owner.token, product.id, 1);
  const ownerCart = (await request(app).get('/api/cart').set(auth(owner.token))).body.data;
  const cartItemId = ownerCart[0].id;
  const pet = await api.createPet(owner.token);

  const room = await api.createRoomType(admin, { cageCount: 1, openDays: 10 });
  const booking = await api.createBooking(owner.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(booking.status, 200);
  const bookingId = booking.body.data.id;

  const cases = [
    ['订单详情', request(app).get(`/api/orders/${order.id}`)],
    ['订单支付', request(app).post(`/api/orders/${order.id}/pay`)],
    ['订单取消', request(app).post(`/api/orders/${order.id}/cancel`)],
    ['购物车改数量', request(app).put(`/api/cart/${cartItemId}`).send({ quantity: 2 })],
    ['购物车删除', request(app).delete(`/api/cart/${cartItemId}`)],
    ['宠物详情', request(app).get(`/api/pets/${pet.id}`)],
    ['宠物修改', request(app).put(`/api/pets/${pet.id}`).send({ name: '改名' })],
    ['宠物删除', request(app).delete(`/api/pets/${pet.id}`)],
    ['预约详情', request(app).get(`/api/boarding/bookings/${bookingId}`)],
    ['预约支付', request(app).post(`/api/boarding/bookings/${bookingId}/pay`)],
    ['预约取消', request(app).post(`/api/boarding/bookings/${bookingId}/cancel`)],
    ['售后详情', request(app).get(`/api/after-sales/${afterSale.body.data.id}`)],
    ['售后撤销', request(app).post(`/api/after-sales/${afterSale.body.data.id}/cancel`)],
  ];

  for (const [name, pending] of cases) {
    const res = await pending.set(auth(stranger.token));
    assert.equal(res.status, 404, `${name} 应返回 404，实际 ${res.status}`);
  }

  // 用他人订单行申请售后同样 404，不泄露订单存在性
  const crossApply = await request(app)
    .post('/api/after-sales')
    .set(auth(stranger.token))
    .send({ orderItemId: item.id, type: 'refund_only', reason: '越权申请' });
  assert.equal(crossApply.status, 404);
});

test('普通用户访问管理端 403，访问门店端 403，未登录 401', async () => {
  const user = await api.newUser();
  const staff = await api.login('staff', 'staff123');

  assert.equal((await request(app).get('/api/admin/products').set(auth(user.token))).status, 403);
  assert.equal((await request(app).get('/api/admin/products').set(auth(staff))).status, 403);
  assert.equal(
    (await request(app).post('/api/admin/stores').set(auth(user.token)).send({ name: '越权门店' })).status,
    403
  );
  assert.equal(
    (await request(app).get('/api/admin/after-sales').set(auth(user.token))).status,
    403
  );

  assert.equal((await request(app).get('/api/staff/boarding/bookings').set(auth(user.token))).status, 403);
  assert.equal((await request(app).get('/api/staff/boarding/cages').query({ roomTypeId: 1, checkIn: today(), checkOut: addDays(today(), 1) }).set(auth(user.token))).status, 403);

  assert.equal((await request(app).get('/api/orders')).status, 401);
  assert.equal((await request(app).get('/api/orders').set(auth('invalid-token'))).status, 401);
});

test('staff 只能操作本门店：跨店预约、笼位、入住一律 404', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const pet = await api.createPet(user.token);

  // 门店 2 的房型与预约（staff 归属门店 1）
  const otherRoom = await api.createRoomType(admin, { storeId: 2, cageCount: 1, openDays: 10 });
  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: otherRoom.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });

  const detail = await request(app)
    .get(`/api/staff/boarding/bookings/${booking.id}`)
    .set(auth(staff));
  assert.equal(detail.status, 404);

  const cages = await request(app)
    .get('/api/staff/boarding/cages')
    .query({ roomTypeId: otherRoom.id, checkIn: today(), checkOut: addDays(today(), 2) })
    .set(auth(staff));
  assert.equal(cages.status, 404);

  const [otherCage] = await api.listCages(admin, otherRoom.id);
  const checkIn = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/check-in`)
    .set(auth(staff))
    .send({ cageId: otherCage.id });
  assert.equal(checkIn.status, 404);

  const list = await request(app).get('/api/staff/boarding/bookings').set(auth(staff));
  assert.equal(list.status, 200);
  assert.equal(
    list.body.data.list.some((row) => row.id === booking.id),
    false,
    '跨店预约不应出现在本店列表'
  );

  // admin 不受门店限制
  assert.equal(
    (await request(app).get(`/api/staff/boarding/bookings/${booking.id}`).set(auth(admin))).status,
    200
  );
});
