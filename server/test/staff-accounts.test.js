// S4 · G-06 店员账号管理（AC-AUTH-06~AUTH-09）
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;

let seq = 0;

async function createStaff(adminToken, overrides = {}) {
  seq += 1;
  const username = `staff${Date.now()}${seq}`.slice(0, 20);
  const res = await request(app)
    .post('/api/admin/staff')
    .set(auth(adminToken))
    .send({
      username,
      email: `${username}@test.local`,
      password: 'staff12345',
      storeId: 1,
      ...overrides,
    });
  return { res, username, password: overrides.password || 'staff12345' };
}

test('AC-AUTH-06 创建店员绑定门店 A 后仅能看到门店 A 的预约', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const created = await createStaff(admin, { storeId: 1 });
  assert.equal(created.res.status, 200, created.res.text);
  assert.equal(created.res.body.data.role, 'staff');
  assert.equal(created.res.body.data.store_id, 1);

  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 100, cageCount: 1 });
  const petA = await api.createPet(user.token, { name: '门店A宠物' });
  const petB = await api.createPet(user.token, { name: '门店B宠物' });
  const bookingA = await api.createPaidBooking(user.token, {
    roomTypeId: roomA.id,
    petId: petA.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  const bookingB = await api.createPaidBooking(user.token, {
    roomTypeId: roomB.id,
    petId: petB.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });

  const staffToken = await api.login(created.username, created.password);
  const list = await request(app)
    .get('/api/staff/boarding/bookings')
    .query({ pageSize: 100 })
    .set(auth(staffToken));
  assert.equal(list.status, 200, list.text);
  const ids = list.body.data.list.map((row) => row.id);
  assert.ok(ids.includes(bookingA.id));
  assert.ok(!ids.includes(bookingB.id));
  assert.ok(list.body.data.list.every((row) => row.store_id === 1));
});

test('AC-AUTH-08 店员调用账号管理接口 403', async () => {
  const admin = await api.login('admin', 'admin123');
  const created = await createStaff(admin, { storeId: 1 });
  assert.equal(created.res.status, 200);
  const staffToken = await api.login(created.username, created.password);

  const list = await request(app).get('/api/admin/staff').set(auth(staffToken));
  assert.equal(list.status, 403);
  const create = await request(app)
    .post('/api/admin/staff')
    .set(auth(staffToken))
    .send({ username: 'hacker01', email: 'h@test.local', password: 'password1', storeId: 1 });
  assert.equal(create.status, 403);
});

test('AC-AUTH-07 停用后旧 token 立即失效，登录被拒', async () => {
  const admin = await api.login('admin', 'admin123');
  const created = await createStaff(admin, { storeId: 1 });
  assert.equal(created.res.status, 200);
  const staffId = created.res.body.data.id;
  const staffToken = await api.login(created.username, created.password);

  const before = await request(app).get('/api/staff/boarding/bookings').set(auth(staffToken));
  assert.equal(before.status, 200);

  const disabled = await request(app).delete(`/api/admin/staff/${staffId}`).set(auth(admin));
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.data.status, 'disabled');

  const after = await request(app).get('/api/staff/boarding/bookings').set(auth(staffToken));
  assert.equal(after.status, 401);
  assert.match(after.body.message, /登录状态已失效/);

  const relogin = await request(app)
    .post('/api/auth/login')
    .send({ username: created.username, password: created.password });
  assert.equal(relogin.status, 401);
});

test('AC-AUTH-09 管理员重置密码后旧密码失效、新密码可登录', async () => {
  const admin = await api.login('admin', 'admin123');
  const created = await createStaff(admin, { storeId: 1 });
  assert.equal(created.res.status, 200);
  const staffId = created.res.body.data.id;

  const reset = await request(app)
    .post(`/api/admin/staff/${staffId}/reset-password`)
    .set(auth(admin))
    .send({ password: 'newpass12345' });
  assert.equal(reset.status, 200, reset.text);

  const oldLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: created.username, password: created.password });
  assert.equal(oldLogin.status, 401);

  const newLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: created.username, password: 'newpass12345' });
  assert.equal(newLogin.status, 200);
  assert.equal(newLogin.body.data.user.role, 'staff');
});

test('店员账号校验：密码至少 8 位、用户名邮箱唯一、仅可操作 staff', async () => {
  const admin = await api.login('admin', 'admin123');

  const shortPassword = await createStaff(admin, { password: 'short' });
  assert.equal(shortPassword.res.status, 400);
  assert.match(shortPassword.res.body.message, /8-72 位/);

  const first = await createStaff(admin, { storeId: 1 });
  assert.equal(first.res.status, 200);
  const duplicate = await request(app)
    .post('/api/admin/staff')
    .set(auth(admin))
    .send({
      username: first.username,
      email: `other${Date.now()}@test.local`,
      password: 'staff12345',
      storeId: 1,
    });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message, /已被占用/);

  // 不能把普通用户当店员修改
  const user = await api.newUser();
  const notStaff = await request(app)
    .put(`/api/admin/staff/${user.user.id}`)
    .set(auth(admin))
    .send({ status: 'disabled' });
  assert.equal(notStaff.status, 404);

  // 修改门店与状态
  const updated = await request(app)
    .put(`/api/admin/staff/${first.res.body.data.id}`)
    .set(auth(admin))
    .send({ storeId: 2, status: 'active' });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(updated.body.data.store_id, 2);
  assert.equal(updated.body.data.store_name, '爪爪寄养·浦东店');
});
