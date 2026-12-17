// S4 · B-16 站内通知与 B-18 疫苗到期提醒（AC-N-01~N-09）
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;

const notifications = async (token, query = {}) => {
  const res = await request(app).get('/api/notifications').query(query).set(auth(token));
  assert.equal(res.status, 200);
  return res.body.data;
};

const ofType = (data, type) => data.list.filter((item) => item.type === type);

async function setupBooking(userToken, adminToken, { checkIn = today(), checkOut } = {}) {
  const roomType = await api.createRoomType(adminToken, { storeId: 1, price: 100, cageCount: 1, openDays: 30 });
  const pet = await api.createPet(userToken, { name: `通知宠物${Date.now()}` });
  const booking = await api.createPaidBooking(userToken, {
    roomTypeId: roomType.id,
    petId: pet.id,
    checkIn,
    checkOut: checkOut || addDays(checkIn, 2),
  });
  const [cage] = await api.listCages(adminToken, roomType.id);
  return { roomType, pet, booking, cage };
}

test('AC-N-01/N-05 支付定金生成 1 条确认通知，重复支付 400 且不新增', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const { booking } = await setupBooking(user.token, admin);

  let data = await notifications(user.token);
  const confirmed = ofType(data, 'booking_confirmed');
  assert.equal(confirmed.length, 1);
  assert.match(confirmed[0].body, /预约/);
  assert.equal(confirmed[0].ref_type, 'boarding_booking');
  assert.equal(confirmed[0].ref_id, booking.id);

  const payAgain = await api.payBooking(user.token, booking.id);
  assert.equal(payAgain.status, 400);
  data = await notifications(user.token);
  assert.equal(ofType(data, 'booking_confirmed').length, 1);

  // 未读数与已读接口
  const unread = await request(app).get('/api/notifications/unread-count').set(auth(user.token));
  assert.equal(unread.status, 200);
  const before = unread.body.data.unread_count;
  assert.ok(before >= 1);

  const read = await request(app)
    .post(`/api/notifications/${confirmed[0].id}/read`)
    .set(auth(user.token));
  assert.equal(read.status, 200);
  assert.ok(read.body.data.read_at);
  assert.equal(read.body.data.unread_count, before - 1);

  const readAgain = await request(app)
    .post(`/api/notifications/${confirmed[0].id}/read`)
    .set(auth(user.token));
  assert.equal(readAgain.status, 200);

  const readAll = await request(app).post('/api/notifications/read-all').set(auth(user.token));
  assert.equal(readAll.status, 200);
  assert.equal(readAll.body.data.unread_count, 0);
});

test('AC-N-02 入住通知含门店、笼位与预计离店日', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const { booking, cage, roomType } = await setupBooking(user.token, admin);

  const res = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/check-in`)
    .set(auth(staff))
    .send({ cageId: cage.id });
  assert.equal(res.status, 200, res.text);

  const data = await notifications(user.token);
  const checkedIn = ofType(data, 'booking_checked_in');
  assert.equal(checkedIn.length, 1);
  assert.match(checkedIn[0].body, new RegExp(roomType.store_name || '爪爪'));
  assert.match(checkedIn[0].body, new RegExp(`笼位 ${cage.code}`));
  assert.match(checkedIn[0].body, new RegExp(booking.check_out_date));

  // 重复入住 400，不产生第二条
  const again = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/check-in`)
    .set(auth(staff))
    .send({ cageId: cage.id });
  assert.equal(again.status, 400);
  assert.equal(ofType(await notifications(user.token), 'booking_checked_in').length, 1);
});

test('AC-N-03 离店通知含尾款金额与支付入口提示，未结清也发送', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const { booking, cage } = await setupBooking(user.token, admin);

  assert.equal(
    (
      await request(app)
        .post(`/api/staff/boarding/bookings/${booking.id}/check-in`)
        .set(auth(staff))
        .send({ cageId: cage.id })
    ).status,
    200
  );
  const checkout = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/check-out`)
    .set(auth(staff))
    .send({ actualCheckOutDate: today() });
  assert.equal(checkout.status, 200, checkout.text);
  assert.ok(checkout.body.data.balance_cents > 0);

  const data = await notifications(user.token);
  const checkedOut = ofType(data, 'booking_checked_out');
  assert.equal(checkedOut.length, 1);
  assert.match(checkedOut[0].body, /尾款/);
  assert.match(checkedOut[0].body, /¥/);
  assert.match(checkedOut[0].body, /结算/);
});

test('AC-N-04 通知严格按用户隔离：跨用户详情/已读 404，列表不串号', async () => {
  const admin = await api.login('admin', 'admin123');
  const owner = await api.newUser();
  const other = await api.newUser();
  await setupBooking(owner.token, admin);

  const ownerData = await notifications(owner.token);
  assert.ok(ownerData.list.length >= 1);
  const target = ownerData.list[0];

  const detail = await request(app).get(`/api/notifications/${target.id}`).set(auth(other.token));
  assert.equal(detail.status, 404);
  const read = await request(app)
    .post(`/api/notifications/${target.id}/read`)
    .set(auth(other.token));
  assert.equal(read.status, 404);

  const otherData = await notifications(other.token);
  assert.ok(otherData.list.every((item) => item.id !== target.id));
});

test('AC-N-06/N-07 疫苗 30 天提醒幂等，改期后按新日期生成且旧提醒保留', async () => {
  const user = await api.newUser();
  const pet = await api.createPet(user.token, {
    name: '疫苗三十天',
    vaccinated_until: addDays(today(), 30),
  });

  const first = await request(app).get('/api/pets').set(auth(user.token));
  assert.equal(first.status, 200);
  const petView = first.body.data.find((item) => item.id === pet.id);
  assert.equal(petView.vaccine_days_left, 30);
  assert.equal(petView.vaccine_status, 'valid');

  let data = await notifications(user.token);
  let reminders = ofType(data, 'vaccine_expiring').filter((item) => item.ref_id === pet.id);
  assert.equal(reminders.length, 1);
  assert.match(reminders[0].body, /30 天后到期/);

  // 再次打开不重复生成
  await request(app).get('/api/pets').set(auth(user.token));
  data = await notifications(user.token);
  reminders = ofType(data, 'vaccine_expiring').filter((item) => item.ref_id === pet.id);
  assert.equal(reminders.length, 1);

  // 改为 7 天后：按新日期生成 7 天提醒，旧提醒保留
  const update = await request(app)
    .put(`/api/pets/${pet.id}`)
    .set(auth(user.token))
    .send({ vaccinated_until: addDays(today(), 7) });
  assert.equal(update.status, 200);
  await request(app).get('/api/pets').set(auth(user.token));
  data = await notifications(user.token);
  reminders = ofType(data, 'vaccine_expiring').filter((item) => item.ref_id === pet.id);
  assert.equal(reminders.length, 2);
  assert.ok(reminders.some((item) => /7 天后到期/.test(item.body)));
});

test('AC-N-08 疫苗过期提醒一次且不可预约（接口仍 400）', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const pet = await api.createPet(user.token, {
    name: '疫苗过期',
    vaccinated_until: addDays(today(), -1),
  });

  const list = await request(app).get('/api/pets').set(auth(user.token));
  assert.equal(list.status, 200);
  const view = list.body.data.find((item) => item.id === pet.id);
  assert.equal(view.vaccine_status, 'expired');
  assert.ok(view.vaccine_days_left < 0);

  const data = await notifications(user.token);
  const reminders = ofType(data, 'vaccine_expiring').filter(
    (item) => item.ref_id === pet.id && /过期/.test(item.body)
  );
  assert.equal(reminders.length, 1);

  const roomType = await api.createRoomType(admin, { storeId: 1 });
  const booking = await api.createBooking(user.token, {
    roomTypeId: roomType.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(booking.status, 400);
  assert.match(booking.body.message, /疫苗/);
});

test('AC-N-09 用户 B 查询提醒列表不出现用户 A 宠物的提醒', async () => {
  const owner = await api.newUser();
  const other = await api.newUser();
  const pet = await api.createPet(owner.token, {
    name: '隔离提醒',
    vaccinated_until: addDays(today(), 30),
  });
  await request(app).get('/api/pets').set(auth(owner.token));
  await request(app).get('/api/pets').set(auth(other.token));

  const otherData = await notifications(other.token);
  assert.ok(otherData.list.every((item) => !(item.type === 'vaccine_expiring' && item.ref_id === pet.id)));
  // 数据库层面确认提醒归属本人
  const row = await db.get('SELECT user_id FROM notifications WHERE ref_id = ? AND type = ?', [
    pet.id,
    'vaccine_expiring',
  ]);
  assert.equal(row.user_id, owner.user.id);
});
