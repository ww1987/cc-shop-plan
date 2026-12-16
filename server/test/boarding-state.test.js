// 不变量：定金/尾款金额口径、取消退款档位、预约状态机守卫、拒单与未到店
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;
const staffPost = (token, path, body = {}) =>
  request(app).post(`/api/staff/boarding${path}`).set(auth(token)).send(body);

test('定金为房费 30%，尾款 = 房费 − 定金 + 超期加收，结清后才能完成', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const pet = await api.createPet(user.token);
  const room = await api.createRoomType(admin, { cageCount: 1, openDays: 10, price: 100 });

  const booking = await api.createBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(booking.status, 200);
  const data = booking.body.data;
  assert.equal(data.deposit_rate, 0.3);
  assert.equal(data.deposit_cents, Math.round(data.room_total_cents * 0.3));

  const paid = await api.payBooking(user.token, data.id);
  assert.equal(paid.status, 200);
  assert.equal(paid.body.data.status, 'confirmed');
  assert.equal(paid.body.data.paid_cents, data.deposit_cents);

  const [cage] = await api.listCages(admin, room.id);
  const checkIn = await staffPost(staff, `/bookings/${data.id}/check-in`, { cageId: cage.id, weightKg: 5 });
  assert.equal(checkIn.status, 200);
  assert.equal(checkIn.body.data.status, 'checked_in');

  const checkOut = await staffPost(staff, `/bookings/${data.id}/check-out`, {
    actualCheckOutDate: today(),
  });
  assert.equal(checkOut.status, 200);
  assert.equal(checkOut.body.data.status, 'checked_out');
  assert.equal(checkOut.body.data.overdue_nights, 0);
  assert.equal(checkOut.body.data.balance_cents, data.room_total_cents - data.deposit_cents);

  const wrongAmount = await staffPost(staff, `/bookings/${data.id}/settle-balance`, { amount: 1 });
  assert.equal(wrongAmount.status, 400);
  assert.match(wrongAmount.body.message, /尾款金额/);

  const settled = await staffPost(staff, `/bookings/${data.id}/settle-balance`);
  assert.equal(settled.status, 200);
  assert.equal(settled.body.data.balance_paid_cents, settled.body.data.balance_cents);

  const completed = await staffPost(staff, `/bookings/${data.id}/complete`);
  assert.equal(completed.status, 200);
  assert.equal(completed.body.data.status, 'completed');
  assert.ok(completed.body.data.completed_at);

  assert.equal((await staffPost(staff, `/bookings/${data.id}/complete`)).status, 400);
  assert.equal((await staffPost(staff, `/bookings/${data.id}/check-out`, {})).status, 400);
});

test('取消退款档位：待支付不退、超过 48 小时全退、48 小时内半退、入住当日不退', async () => {
  const admin = await api.login('admin', 'admin123');
  const room = await api.createRoomType(admin, { cageCount: 4, openDays: 30 });

  const build = async (checkIn) => {
    const user = await api.newUser();
    const pet = await api.createPet(user.token);
    const booking = await api.createPaidBooking(user.token, {
      roomTypeId: room.id,
      petId: pet.id,
      checkIn,
      checkOut: addDays(checkIn, 2),
    });
    return { user, booking };
  };

  const unpaidUser = await api.newUser();
  const unpaidPet = await api.createPet(unpaidUser.token);
  const unpaid = await api.createBooking(unpaidUser.token, {
    roomTypeId: room.id,
    petId: unpaidPet.id,
    checkIn: addDays(today(), 20),
    checkOut: addDays(today(), 22),
  });
  const unpaidQuote = await api
    .request(app)
    .get(`/api/boarding/bookings/${unpaid.body.data.id}/cancel-quote`)
    .set(auth(unpaidUser.token));
  assert.equal(unpaidQuote.body.data.tier, 'unpaid');
  const unpaidCancel = await api
    .request(app)
    .post(`/api/boarding/bookings/${unpaid.body.data.id}/cancel`)
    .set(auth(unpaidUser.token))
    .send({});
  assert.equal(unpaidCancel.body.data.refund_cents, 0);

  const full = await build(addDays(today(), 10));
  const fullQuote = await api
    .request(app)
    .get(`/api/boarding/bookings/${full.booking.id}/cancel-quote`)
    .set(auth(full.user.token));
  assert.equal(fullQuote.body.data.tier, 'full');
  const fullCancel = await request(app)
    .post(`/api/boarding/bookings/${full.booking.id}/cancel`)
    .set(auth(full.user.token))
    .send({});
  assert.equal(fullCancel.body.data.refund_rate, 1);
  assert.equal(fullCancel.body.data.refund_cents, full.booking.deposit_cents);

  const half = await build(addDays(today(), 1));
  const halfQuote = await api
    .request(app)
    .get(`/api/boarding/bookings/${half.booking.id}/cancel-quote`)
    .set(auth(half.user.token));
  assert.equal(halfQuote.body.data.tier, 'half');
  const halfCancel = await request(app)
    .post(`/api/boarding/bookings/${half.booking.id}/cancel`)
    .set(auth(half.user.token))
    .send({});
  assert.equal(halfCancel.body.data.refund_rate, 0.5);
  assert.equal(halfCancel.body.data.refund_cents, Math.round(half.booking.deposit_cents * 0.5));

  const sameDay = await build(today());
  const sameDayQuote = await api
    .request(app)
    .get(`/api/boarding/bookings/${sameDay.booking.id}/cancel-quote`)
    .set(auth(sameDay.user.token));
  assert.equal(sameDayQuote.body.data.tier, 'none');
  const sameDayCancel = await request(app)
    .post(`/api/boarding/bookings/${sameDay.booking.id}/cancel`)
    .set(auth(sameDay.user.token))
    .send({});
  assert.equal(sameDayCancel.body.data.refund_rate, 0);
  assert.equal(sameDayCancel.body.data.refund_cents, 0);
});

test('预约状态机守卫：提前入住、重复支付/取消、未离店结算与完成均被拒绝', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const room = await api.createRoomType(admin, { cageCount: 2, openDays: 10 });
  const otherRoom = await api.createRoomType(admin, { cageCount: 1, openDays: 10 });
  const [cage] = await api.listCages(admin, room.id);
  const [otherCage] = await api.listCages(admin, otherRoom.id);

  const user = await api.newUser();
  const pet = await api.createPet(user.token);

  // 未到入住日不能办理入住
  const future = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: addDays(today(), 3),
    checkOut: addDays(today(), 5),
  });
  const early = await staffPost(staff, `/bookings/${future.id}/check-in`, { cageId: cage.id });
  assert.equal(early.status, 400);
  assert.match(early.body.message, /未到入住日/);

  // 必须显式指定笼位
  const noCage = await staffPost(staff, `/bookings/${future.id}/check-in`, {});
  assert.equal(noCage.status, 400);
  assert.match(noCage.body.message, /请先分配笼位/);

  // 重复支付
  const payAgain = await api.payBooking(user.token, future.id);
  assert.equal(payAgain.status, 400);
  assert.match(payAgain.body.message, /已支付/);

  // 未入住不可结算尾款 / 完成 / 换笼
  assert.equal((await staffPost(staff, `/bookings/${future.id}/settle-balance`, {})).status, 400);
  assert.equal((await staffPost(staff, `/bookings/${future.id}/complete`, {})).status, 400);
  const changeCage = await staffPost(staff, `/bookings/${future.id}/change-cage`, { cageId: otherCage.id });
  assert.equal(changeCage.status, 400);
  assert.match(changeCage.body.message, /不可换笼/);

  // 已入住后：离店日期不得早于入住日期
  const current = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal((await staffPost(staff, `/bookings/${current.id}/check-in`, { cageId: cage.id })).status, 200);

  // 笼位必须属于预约房型
  const mismatch = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const wrongRoom = await staffPost(staff, `/bookings/${mismatch.id}/check-in`, { cageId: otherCage.id });
  assert.equal(wrongRoom.status, 400);
  assert.match(wrongRoom.body.message, /笼位不属于该房型/);

  const tooEarly = await staffPost(staff, `/bookings/${current.id}/check-out`, {
    actualCheckOutDate: addDays(today(), -1),
  });
  assert.equal(tooEarly.status, 400);
  assert.match(tooEarly.body.message, /不能早于入住日期/);

  // 重复取消
  const cancelled = await request(app)
    .post(`/api/boarding/bookings/${future.id}/cancel`)
    .set(auth(user.token))
    .send({});
  assert.equal(cancelled.status, 200);
  const cancelAgain = await request(app)
    .post(`/api/boarding/bookings/${future.id}/cancel`)
    .set(auth(user.token))
    .send({});
  assert.equal(cancelAgain.status, 400);
  // 已取消不可再支付
  assert.equal((await api.payBooking(user.token, future.id)).status, 400);
});

test('门店拒单全额退定金并释放房态，未到店不退款且不可提前标记', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const room = await api.createRoomType(admin, { cageCount: 2, openDays: 10 });
  const user = await api.newUser();
  const pet = await api.createPet(user.token);

  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });

  const noReason = await staffPost(staff, `/bookings/${booking.id}/reject`, {});
  assert.equal(noReason.status, 400);
  assert.match(noReason.body.message, /拒单原因不能为空/);

  const rejected = await staffPost(staff, `/bookings/${booking.id}/reject`, { reason: '房间维修' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.data.status, 'rejected');
  assert.equal(rejected.body.data.refund_cents, booking.deposit_cents);
  assert.equal(rejected.body.data.refund_rate, 1);

  const byDate = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 2)));
  assert.equal(byDate.get(today()).available_count, 2, '拒单后房态应释放');

  const future = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: addDays(today(), 3),
    checkOut: addDays(today(), 5),
  });
  const tooEarly = await staffPost(staff, `/bookings/${future.id}/no-show`, {});
  assert.equal(tooEarly.status, 400);
  assert.match(tooEarly.body.message, /未到入住日/);

  const sameDay = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const noShow = await staffPost(staff, `/bookings/${sameDay.id}/no-show`, {});
  assert.equal(noShow.status, 200);
  assert.equal(noShow.body.data.status, 'no_show');
  assert.equal(noShow.body.data.refund_cents, 0);

  const row = db.prepare('SELECT refund_cents FROM boarding_bookings WHERE id = ?').get(sameDay.id);
  assert.equal(row.refund_cents, 0);
});
