// S4 · B-17 每日日报与 B-19 附加服务（AC-B-26~B-34）
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;

async function createService(adminToken, body) {
  const res = await request(app)
    .post('/api/admin/boarding/services')
    .set(auth(adminToken))
    .send(body);
  assert.equal(res.status, 200, res.text);
  return res.body.data;
}

// 入住日从 today+10 起顺延到最近的周一~周三（判定口径与 src/routes/admin.js 的
// isWeekendNight 一致：按日期的 UTC 星期，5=周五、6=周六加价 20%）。
// 这样两晚（入住日与次日）都不会命中周末加价，房费期望恒为「单价 × 晚数」，
// 断言值不再随运行日期落在周几而变化。房型开放天数上限 60，最多顺延 4 天仍在范围内。
function weekdayStay(startOffset = 10, nights = 2) {
  let checkIn = addDays(today(), startOffset);
  while (new Date(`${checkIn}T00:00:00Z`).getUTCDay() > 3) {
    checkIn = addDays(checkIn, 1);
  }
  return { checkIn, checkOut: addDays(checkIn, nights) };
}

async function checkedInBooking(
  userToken,
  adminToken,
  staffToken,
  { checkIn = today(), checkOut, backdateCheckInDays } = {}
) {
  const roomType = await api.createRoomType(adminToken, { storeId: 1, price: 100, cageCount: 1, openDays: 60 });
  // 补写测试需要历史日期：先按今天建单，再把入住日回拨（API 不允许入住日早于今天）
  if (checkIn < today()) {
    for (let date = checkIn; date < today(); date = addDays(date, 1)) {
      await db.run(
        `INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents)
         VALUES (?, ?, 1, 1, 10000)
         ON DUPLICATE KEY UPDATE id = id`,
        [roomType.id, date]
      );
    }
  }
  const pet = await api.createPet(userToken, { name: `日报宠物${Date.now()}` });
  const booking = await api.createPaidBooking(userToken, {
    roomTypeId: roomType.id,
    petId: pet.id,
    checkIn: backdateCheckInDays === undefined ? checkIn : today(),
    checkOut: checkOut || addDays(checkIn, 2),
  });
  if (backdateCheckInDays !== undefined) {
    await db.run('UPDATE boarding_bookings SET check_in_date = ? WHERE id = ?', [
      addDays(today(), -backdateCheckInDays),
      booking.id,
    ]);
  }
  const [cage] = await api.listCages(adminToken, roomType.id);
  const checkin = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/check-in`)
    .set(auth(staffToken))
    .send({ cageId: cage.id });
  assert.equal(checkin.status, 200, checkin.text);
  return { roomType, pet, booking, cage };
}

test('AC-B-26/B-28 日报当日唯一、重复 409、照片协议白名单', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const { booking } = await checkedInBooking(user.token, admin, staff);

  const created = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff))
    .send({
      content: '今天食欲很好，遛弯 2 次。',
      photoUrls: ['https://example.com/pet.jpg'],
      eating: 'good',
      spirit: 'good',
    });
  assert.equal(created.status, 200, created.text);
  assert.deepEqual(created.body.data.photo_urls, ['https://example.com/pet.jpg']);

  const duplicate = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff))
    .send({ content: '重复提交', photoUrls: ['https://example.com/b.jpg'] });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message, /今日日报已提交/);

  const list = await request(app)
    .get(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff));
  assert.equal(list.status, 200);
  assert.equal(list.body.data.list.length, 1);
  assert.equal(list.body.data.list[0].content, '今天食欲很好，遛弯 2 次。');

  // 3 天内允许修改正文与照片
  const edited = await request(app)
    .put(`/api/staff/boarding/bookings/${booking.id}/daily-reports/${created.body.data.id}`)
    .set(auth(staff))
    .send({ content: '下午加了一次遛弯。' });
  assert.equal(edited.status, 200, edited.text);
  assert.equal(edited.body.data.content, '下午加了一次遛弯。');
  assert.deepEqual(edited.body.data.photo_urls, ['https://example.com/pet.jpg']);

  const badUrl = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff))
    .send({ reportDate: addDays(today(), -1), content: '非法照片', photoUrls: ['javascript:alert(1)'] });
  assert.equal(badUrl.status, 400);
  assert.match(badUrl.body.message, /http\/https/);
});

test('AC-B-27 未入住预约不可写日报', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const roomType = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const pet = await api.createPet(user.token, { name: '未入住日报' });
  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: roomType.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });

  const res = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff))
    .send({ content: '还没入住', photoUrls: ['https://example.com/a.jpg'] });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /仅入住期间可提交日报/);
});

test('AC-B-29/B-30 日报越权 404，用户预约详情按日期展示', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const owner = await api.newUser();
  const other = await api.newUser();
  const { booking } = await checkedInBooking(owner.token, admin, staff);

  const created = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff))
    .send({ content: '状态良好', photoUrls: ['https://example.com/a.jpg'] });
  assert.equal(created.status, 200);

  const forbidden = await request(app)
    .get(`/api/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(other.token));
  assert.equal(forbidden.status, 404);
  assert.equal(forbidden.body.data, undefined);

  const own = await request(app)
    .get(`/api/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(owner.token));
  assert.equal(own.status, 200);
  assert.equal(own.body.data.list.length, 1);

  const detail = await request(app)
    .get(`/api/boarding/bookings/${booking.id}`)
    .set(auth(owner.token));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.daily_reports.length, 1);
  assert.equal(detail.body.data.daily_reports[0].content, '状态良好');
});

test('日报补写窗口：最近 3 天允许，超出 400', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const { booking } = await checkedInBooking(user.token, admin, staff, {
    backdateCheckInDays: 5,
    checkOut: addDays(today(), 2),
  });

  const tooOld = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff))
    .send({ reportDate: addDays(today(), -4), content: '超窗', photoUrls: ['https://example.com/a.jpg'] });
  assert.equal(tooOld.status, 400);
  assert.match(tooOld.body.message, /最近 3 天/);

  const allowed = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/daily-reports`)
    .set(auth(staff))
    .send({ reportDate: addDays(today(), -3), content: '补写', photoUrls: ['https://example.com/a.jpg'] });
  assert.equal(allowed.status, 200, allowed.text);
});

test('AC-B-31/B-32 附加服务三种计价、总额与定金、改价不影响快照', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomType = await api.createRoomType(admin, { storeId: 1, price: 400, cageCount: 1, openDays: 60 });
  const pet = await api.createPet(user.token, { name: '服务犬', species: 'dog' });

  const walk = await createService(admin, {
    name: `遛弯${Date.now()}`,
    pricingType: 'per_night',
    price: 30,
    petSpecies: 'dog',
  });
  const medicine = await createService(admin, {
    name: `喂药${Date.now()}`,
    pricingType: 'per_unit',
    price: 20,
    petSpecies: 'all',
  });
  const bath = await createService(admin, {
    name: `洗澡${Date.now()}`,
    pricingType: 'per_stay',
    price: 50,
    petSpecies: 'all',
  });

  // 用 weekdayStay 固定工作日入住，避免周末加价 20% 干扰金额断言
  const { checkIn, checkOut } = weekdayStay();
  const created = await api.createBooking(user.token, {
    roomTypeId: roomType.id,
    petId: pet.id,
    checkIn,
    checkOut,
    services: [
      { serviceId: walk.id },
      { serviceId: medicine.id, quantity: 5 },
      { serviceId: bath.id },
    ],
  });
  assert.equal(created.status, 200, created.text);
  const booking = created.body.data;

  // 房费 400×2 = 800；遛弯 30×2 = 60；喂药 20×5 = 100；洗澡 50×1 = 50
  assert.equal(booking.room_total_cents, 80000);
  assert.equal(booking.services_total_cents, 21000);
  assert.equal(booking.total_cents, 101000);
  assert.equal(booking.deposit_cents, 30300);
  assert.equal(booking.services.length, 3);
  const walkItem = booking.services.find((item) => item.service_id === walk.id);
  assert.equal(walkItem.quantity, 2);
  assert.equal(walkItem.amount_cents, 6000);

  // 改价后历史预约仍为快照价
  const updated = await request(app)
    .put(`/api/admin/boarding/services/${walk.id}`)
    .set(auth(admin))
    .send({ price: 40 });
  assert.equal(updated.status, 200);
  const detail = await request(app)
    .get(`/api/boarding/bookings/${booking.id}`)
    .set(auth(user.token));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.services_total_cents, 21000);
  assert.equal(detail.body.data.total_cents, 101000);
  assert.equal(
    detail.body.data.services.find((item) => item.service_id === walk.id).unit_price_cents,
    3000
  );
});

test('AC-B-33 取消按已付定金退，附加服务不单独退', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomType = await api.createRoomType(admin, { storeId: 1, price: 400, cageCount: 1, openDays: 60 });
  const pet = await api.createPet(user.token, { name: '退款犬', species: 'dog' });
  const walk = await createService(admin, {
    name: `退款遛弯${Date.now()}`,
    pricingType: 'per_night',
    price: 30,
    petSpecies: 'dog',
  });

  // 用 weekdayStay 固定工作日入住，避免周末加价 20% 干扰金额断言
  const { checkIn, checkOut } = weekdayStay();
  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: roomType.id,
    petId: pet.id,
    checkIn,
    checkOut,
    services: [{ serviceId: walk.id }],
  });
  assert.equal(booking.services_total_cents, 6000);
  assert.equal(booking.deposit_cents, 25800);

  const cancelled = await request(app)
    .post(`/api/boarding/bookings/${booking.id}/cancel`)
    .set(auth(user.token))
    .send({});
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(cancelled.body.data.status, 'cancelled');
  assert.equal(cancelled.body.data.refund_cents, 25800);
  assert.equal(cancelled.body.data.services_total_cents, 6000);
});

test('AC-B-34 服务物种匹配：猫只看到通用/猫服务，强提交遛弯 400', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomType = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const cat = await api.createPet(user.token, { name: '服务猫', species: 'cat' });
  const walk = await createService(admin, {
    name: `犬遛弯${Date.now()}`,
    pricingType: 'per_night',
    price: 30,
    petSpecies: 'dog',
  });
  const medicine = await createService(admin, {
    name: `通用喂药${Date.now()}`,
    pricingType: 'per_unit',
    price: 20,
    petSpecies: 'all',
  });

  const list = await request(app)
    .get('/api/boarding/services')
    .query({ species: 'cat' })
    .set(auth(user.token));
  assert.equal(list.status, 200);
  assert.ok(list.body.data.some((item) => item.id === medicine.id));
  assert.ok(!list.body.data.some((item) => item.id === walk.id));

  const booking = await api.createBooking(user.token, {
    roomTypeId: roomType.id,
    petId: cat.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
    services: [{ serviceId: walk.id }],
  });
  assert.equal(booking.status, 400);
  assert.match(booking.body.message, /不适用于所选宠物/);
});
