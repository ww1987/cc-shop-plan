// AC-B-35~38：报价只读、房态双向一致、满房 409、差价分步（Q-09 未补不生效）、已入住 400、越权
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;
const staffPost = (token, path, body = {}) =>
  request(app).post(`/api/staff/boarding${path}`).set(auth(token)).send(body);

// 差价接口快捷调用
const quote = (token, id, body) =>
  request(app).get(`/api/boarding/bookings/${id}/change-quote`).set(auth(token)).query(body);
const submit = (token, id, body) =>
  request(app).post(`/api/boarding/bookings/${id}/change`).set(auth(token)).send(body);
const payChange = (token, id, changeId) =>
  request(app).post(`/api/boarding/bookings/${id}/changes/${changeId}/pay`).set(auth(token));
const cancelChange = (token, id, changeId) =>
  request(app).post(`/api/boarding/bookings/${id}/changes/${changeId}/cancel`).set(auth(token));

// 查询某房型在指定日期的 available_count
async function availableOn(adminToken, roomTypeId, date) {
  const data = await api.inventory(adminToken, roomTypeId, date, addDays(date, 1));
  const day = api.inventoryByDate(data).get(date);
  return day ? day.available_count : null;
}

// 建一个已支付（confirmed）预约：2 晚、房型日价由 roomType 决定
async function createConfirmedBooking(userToken, adminToken, roomTypeId, { checkOut = addDays(today(), 2) } = {}) {
  const pet = await api.createPet(userToken);
  const res = await api.createBooking(userToken, {
    roomTypeId,
    petId: pet.id,
    checkIn: today(),
    checkOut,
  });
  assert.equal(res.status, 200, res.text);
  const paid = await api.payBooking(userToken, res.body.data.id);
  assert.equal(paid.status, 200, paid.text);
  return paid.body.data;
}

test('AC-B-35 报价只读：返回差额与派生金额，不改变房态与预约', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await quote(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.data, {
    from_total_cents: 20000,
    to_total_cents: 24000,
    diff_cents: 4000,
    pay_cents: 4000,
    refund_cents: 0,
    can_change: true,
    message: null,
  });

  // 报价不占房态：原房型已占、目标房型未动
  assert.equal(await availableOn(admin, roomA.id, today()), 0);
  assert.equal(await availableOn(admin, roomB.id, today()), 1);

  // 预约未被改动，详情带 can_change
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.status, 'confirmed');
  assert.equal(detail.body.data.store_id, 1);
  assert.equal(detail.body.data.can_change, true);
});

test('报价软失败：日期未开放 / 已满返回 can_change=false 与原因', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const other = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  // 目标日期未开放（房型房态只开放 30 天）
  const notOpened = await quote(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: addDays(today(), 35),
    checkOutDate: addDays(today(), 37),
  });
  assert.equal(notOpened.status, 200);
  assert.equal(notOpened.body.data.can_change, false);
  assert.match(notOpened.body.data.message, /所选日期未开放预约/);

  // 目标日期已满：另一用户占满 roomB 两晚
  const otherPet = await api.createPet(other.token);
  const occupy = await api.createBooking(other.token, {
    roomTypeId: roomB.id,
    petId: otherPet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(occupy.status, 200);
  await api.payBooking(other.token, occupy.body.data.id);

  const soldOut = await quote(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  assert.equal(soldOut.status, 200);
  assert.equal(soldOut.body.data.can_change, false);
  assert.match(soldOut.body.data.message, /所选日期已满/);
});

test('已入住 400「已入住预约不可改签」；非 confirmed 400「当前预约状态不可改签」', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const roomC = await api.createRoomType(admin, { storeId: 1, price: 80, cageCount: 1 });
  const target = { targetStoreId: 1, targetRoomTypeId: roomC.id, checkInDate: addDays(today(), 1), checkOutDate: addDays(today(), 3) };

  // 待支付预约（占用 roomB，避免与后续 booking 抢同一房型房态）
  const pet = await api.createPet(user.token);
  const unpaid = await api.createBooking(user.token, { roomTypeId: roomB.id, petId: pet.id, checkIn: today(), checkOut: addDays(today(), 2) });
  const quoteUnpaid = await quote(user.token, unpaid.body.data.id, target);
  assert.equal(quoteUnpaid.status, 400);
  assert.match(quoteUnpaid.body.message, /当前预约状态不可改签/);
  const submitUnpaid = await submit(user.token, unpaid.body.data.id, target);
  assert.equal(submitUnpaid.status, 400);
  assert.match(submitUnpaid.body.message, /当前预约状态不可改签/);

  // 已入住预约
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);
  const [cage] = await api.listCages(admin, roomA.id);
  const checkIn = await staffPost(admin, `/bookings/${booking.id}/check-in`, { cageId: cage.id, weightKg: 5 });
  assert.equal(checkIn.status, 200, checkIn.text);

  const quoteCheckedIn = await quote(user.token, booking.id, target);
  assert.equal(quoteCheckedIn.status, 400);
  assert.match(quoteCheckedIn.body.message, /已入住预约不可改签/);
  const submitCheckedIn = await submit(user.token, booking.id, target);
  assert.equal(submitCheckedIn.status, 400);
  assert.match(submitCheckedIn.body.message, /已入住预约不可改签/);
});

test('Q-09 提交差价>0：只建待补差单，预约与房态均不变；重复提交 409', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
    reason: '临时搬家',
  });
  assert.equal(res.status, 200, res.text);
  const data = res.body.data;
  assert.equal(data.status, 'pending_payment');
  assert.equal(data.pay_cents, 4000);
  assert.equal(data.refund_cents, 0);
  assert.ok(data.expires_at);
  assert.equal(data.change.diff_cents, 4000);
  assert.equal(data.change.from_total_cents, 20000);
  assert.equal(data.change.to_total_cents, 24000);
  assert.match(data.change.change_no, /^BC/);

  // 预约、房态不变（Q-09：差价未补不生效）
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.status, 'confirmed');
  assert.equal(detail.body.data.store_id, 1);
  assert.equal(detail.body.data.room_total_cents, 20000);
  assert.equal(detail.body.data.changes.length, 1);
  assert.equal(detail.body.data.changes[0].status, 'pending_payment');
  assert.equal(await availableOn(admin, roomA.id, today()), 0);
  assert.equal(await availableOn(admin, roomB.id, today()), 1);

  const duplicate = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message, /已有待补差的改签单/);
});

test('取消待补差单：状态变 cancelled、房态不变、可重新提交', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);
  const target = {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  };

  const first = await submit(user.token, booking.id, target);
  const changeId = first.body.data.change_id;

  const res = await cancelChange(user.token, booking.id, changeId);
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.data, { change_id: changeId, status: 'cancelled' });

  // 房态与预约均未变
  assert.equal(await availableOn(admin, roomA.id, today()), 0);
  assert.equal(await availableOn(admin, roomB.id, today()), 1);
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.status, 'confirmed');
  assert.equal(detail.body.data.store_id, 1);

  // 再次取消 400；重新提交成功
  const repeat = await cancelChange(user.token, booking.id, changeId);
  assert.equal(repeat.status, 400);
  assert.match(repeat.body.message, /改签单已取消/);

  const again = await submit(user.token, booking.id, target);
  assert.equal(again.status, 200);
  assert.equal(again.body.data.status, 'pending_payment');
});

test('过期改签单补差 400「改签单已过期，请重新报价」', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  const changeId = res.body.data.change_id;
  await db.run('UPDATE boarding_booking_changes SET expires_at = ? WHERE id = ?', [
    '2000-01-01 00:00:00',
    changeId,
  ]);

  const pay = await payChange(user.token, booking.id, changeId);
  assert.equal(pay.status, 400);
  assert.match(pay.body.message, /改签单已过期，请重新报价/);
});

test('AC-B-36 补差时目标已满 409「所选日期已满」，预约仍停留在原状态', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const other = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  const changeId = res.body.data.change_id;

  // 待补差期间房态被别人占满
  const otherPet = await api.createPet(other.token);
  const occupy = await api.createBooking(other.token, {
    roomTypeId: roomB.id,
    petId: otherPet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  await api.payBooking(other.token, occupy.body.data.id);

  const pay = await payChange(user.token, booking.id, changeId);
  assert.equal(pay.status, 409);
  assert.match(pay.body.message, /所选日期已满/);

  // 预约与改签单均保持原状
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.status, 'confirmed');
  assert.equal(detail.body.data.store_id, 1);
  assert.equal(detail.body.data.changes[0].status, 'pending_payment');
});

test('AC-B-35 补差支付成功：房态双向一致（原晚 +1、新晚 −1）、预约快照整体迁移', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);
  const newCheckIn = addDays(today(), 1);
  const newCheckOut = addDays(today(), 3);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: newCheckIn,
    checkOutDate: newCheckOut,
    reason: '临时搬家',
  });
  const changeId = res.body.data.change_id;

  const pay = await payChange(user.token, booking.id, changeId);
  assert.equal(pay.status, 200, pay.text);
  const data = pay.body.data;
  assert.equal(data.status, 'confirmed');
  assert.equal(data.store_id, 2);
  assert.equal(data.store_name, data.changes[0].to_store_name);
  assert.equal(data.room_type_id, roomB.id);
  assert.equal(data.check_in_date, newCheckIn);
  assert.equal(data.check_out_date, newCheckOut);
  assert.equal(data.nights, 2);
  assert.equal(data.room_total_cents, 24000);
  assert.equal(data.changes[0].status, 'applied');
  assert.ok(data.changes[0].applied_at);

  // 原房型两晚释放回满、新房型两晚被占
  assert.equal(await availableOn(admin, roomA.id, today()), 1);
  assert.equal(await availableOn(admin, roomA.id, newCheckIn), 1);
  assert.equal(await availableOn(admin, roomB.id, newCheckIn), 0);
  assert.equal(await availableOn(admin, roomB.id, addDays(newCheckIn, 1)), 0);

  // 已生效改签单不能再次支付
  const repeatPay = await payChange(user.token, booking.id, changeId);
  assert.equal(repeatPay.status, 409);
  assert.match(repeatPay.body.message, /改签单已支付/);

  // 反向改回（差价 ≤ 0 直生效，模拟退款）
  const back = await submit(user.token, booking.id, {
    targetStoreId: 1,
    targetRoomTypeId: roomA.id,
    checkInDate: newCheckIn,
    checkOutDate: newCheckOut,
  });
  assert.equal(back.status, 200);
  assert.equal(back.body.data.status, 'applied');
  assert.equal(back.body.data.pay_cents, 0);
  assert.equal(back.body.data.refund_cents, 4000);

  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.store_id, 1);
  assert.equal(detail.body.data.room_total_cents, 20000);
  assert.equal(await availableOn(admin, roomA.id, newCheckIn), 0);
  assert.equal(await availableOn(admin, roomB.id, newCheckIn), 1);
});

test('改签重算附加服务：per_night 按新晚数重算，per_stay/per_unit 数量不变', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });

  const svcNight = await request(app)
    .post('/api/admin/boarding/services')
    .set(auth(admin))
    .send({ name: `夜间看护${Date.now()}`, pricingType: 'per_night', price: 10 });
  assert.equal(svcNight.status, 200, svcNight.text);
  const svcStay = await request(app)
    .post('/api/admin/boarding/services')
    .set(auth(admin))
    .send({ name: `入住体检${Date.now()}`, pricingType: 'per_stay', price: 50 });
  assert.equal(svcStay.status, 200, svcStay.text);

  const pet = await api.createPet(user.token);
  const res = await api.createBooking(user.token, {
    roomTypeId: roomA.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
    services: [{ serviceId: svcNight.body.data.id }, { serviceId: svcStay.body.data.id }],
  });
  const paid = await api.payBooking(user.token, res.body.data.id);
  const booking = paid.body.data;
  assert.equal(booking.services_total_cents, 2 * 1000 + 5000);

  // 改到 3 晚：per_night = 3000，per_stay 保持 5000；差价 = (36000+8000) − (20000+7000) = 17000
  const quoteRes = await quote(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 3),
  });
  assert.equal(quoteRes.status, 200);
  assert.equal(quoteRes.body.data.from_total_cents, 27000);
  assert.equal(quoteRes.body.data.to_total_cents, 44000);
  assert.equal(quoteRes.body.data.diff_cents, 17000);

  const changeId = (await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 3),
  })).body.data.change_id;
  const pay = await payChange(user.token, booking.id, changeId);
  assert.equal(pay.status, 200, pay.text);

  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.services_total_cents, 8000);
  const night = detail.body.data.services.find((item) => item.service_id === svcNight.body.data.id);
  assert.equal(night.quantity, 3);
  assert.equal(night.amount_cents, 3000);
  const stay = detail.body.data.services.find((item) => item.service_id === svcStay.body.data.id);
  assert.equal(stay.quantity, 1);
  assert.equal(stay.amount_cents, 5000);
});

test('AC-B-38 越权：他人预约的报价/提交/支付/取消一律 404', async () => {
  const admin = await api.login('admin', 'admin123');
  const owner = await api.newUser();
  const other = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(owner.token, admin, roomA.id);
  const target = {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  };

  assert.equal((await quote(other.token, booking.id, target)).status, 404);
  assert.equal((await submit(other.token, booking.id, target)).status, 404);

  const changeId = (await submit(owner.token, booking.id, target)).body.data.change_id;
  assert.equal((await payChange(other.token, booking.id, changeId)).status, 404);
  assert.equal((await cancelChange(other.token, booking.id, changeId)).status, 404);
});

test('DEF-01 并发提交差价≤0改签：仅 1 条 applied、房态只扣一次', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  // 目标房型容量 2：若重复生效，可用数会被多扣（1 → 0）
  const roomC = await api.createRoomType(admin, { storeId: 1, price: 80, cageCount: 2 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);
  const target = {
    targetStoreId: 1,
    targetRoomTypeId: roomC.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  };

  const responses = await Promise.all([
    submit(user.token, booking.id, target),
    submit(user.token, booking.id, target),
    submit(user.token, booking.id, target),
  ]);
  assert.equal(responses.filter((res) => res.status === 200).length, 1);
  const conflicts = responses.filter((res) => res.status === 409);
  assert.equal(conflicts.length, 2);
  // NEW-03 后并发失败方可能拿到「快照已变更」或「已生效」文案，二者都是 409 拒绝
  assert.ok(conflicts.every((res) => /(该改签已生效|预约信息已变更)/.test(res.body.message)));

  // 只有 1 条 applied 记录（DEF-01 生效唯一）
  const row = await db.get(
    "SELECT COUNT(*) AS n FROM boarding_booking_changes WHERE booking_id = ? AND status = 'applied'",
    [booking.id]
  );
  assert.equal(row.n, 1);

  // 房态只扣一次：目标房型两晚各剩 1（容量 2），原房型两晚各释放回 1
  assert.equal(await availableOn(admin, roomC.id, today()), 1);
  assert.equal(await availableOn(admin, roomC.id, addDays(today(), 1)), 1);
  assert.equal(await availableOn(admin, roomA.id, today()), 1);
  assert.equal(await availableOn(admin, roomA.id, addDays(today(), 1)), 1);

  // 预约快照迁移到目标一次
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.room_type_id, roomC.id);
  assert.equal(detail.body.data.room_total_cents, 16000);
});

test('DEF-02 并发补差：目标容量 2 只扣一次，重复支付 409「改签单已支付」', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 2 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  const changeId = res.body.data.change_id;

  const responses = await Promise.all([
    payChange(user.token, booking.id, changeId),
    payChange(user.token, booking.id, changeId),
  ]);
  assert.equal(responses.filter((r) => r.status === 200).length, 1);
  const loser = responses.find((r) => r.status === 409);
  assert.ok(loser, '并发补差必须恰好一次成功');
  assert.match(loser.body.message, /改签单已支付/);

  // 房态只扣一次：容量 2 → 剩 1；原房态释放一次
  assert.equal(await availableOn(admin, roomB.id, today()), 1);
  assert.equal(await availableOn(admin, roomA.id, today()), 1);

  const row = await db.get(
    "SELECT COUNT(*) AS n FROM boarding_booking_changes WHERE id = ? AND status = 'applied'",
    [changeId]
  );
  assert.equal(row.n, 1);
});

test('DEF-02 并发补差：目标容量 1 同样只生效一次且不超卖', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  const changeId = res.body.data.change_id;

  const responses = await Promise.all([
    payChange(user.token, booking.id, changeId),
    payChange(user.token, booking.id, changeId),
  ]);
  assert.equal(responses.filter((r) => r.status === 200).length, 1);
  assert.equal(responses.filter((r) => r.status === 409).length, 1);

  // 容量 1：恰好扣 1 次到 0，未超卖也未漏扣
  assert.equal(await availableOn(admin, roomB.id, today()), 0);
  assert.equal(await availableOn(admin, roomA.id, today()), 1);
});

test('DEF-04 过期待补差单自动失效让位：过期后重新提交成功', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);
  const target = {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  };

  const first = await submit(user.token, booking.id, target);
  const expiredId = first.body.data.change_id;
  await db.run('UPDATE boarding_booking_changes SET expires_at = ? WHERE id = ?', [
    '2000-01-01 00:00:00',
    expiredId,
  ]);

  // 过期单不再占住唯一待补槽位，重新提交直接成功
  const second = await submit(user.token, booking.id, target);
  assert.equal(second.status, 200, second.text);
  assert.equal(second.body.data.status, 'pending_payment');
  assert.notEqual(second.body.data.change_id, expiredId);

  // 旧单被置为 cancelled，新单 pending；房态始终未动
  const rows = await db.all(
    'SELECT id, status FROM boarding_booking_changes WHERE booking_id = ? ORDER BY id',
    [booking.id]
  );
  assert.deepEqual(
    rows.map((row) => row.status),
    ['cancelled', 'pending_payment']
  );
  assert.equal(await availableOn(admin, roomA.id, today()), 0);
  assert.equal(await availableOn(admin, roomB.id, today()), 1);

  // 新单可正常补差生效
  const pay = await payChange(user.token, booking.id, second.body.data.change_id);
  assert.equal(pay.status, 200, pay.text);
  assert.equal(pay.body.data.store_id, 2);
});

test('NEW-01① 未过期 pending 时差价≤0提交被 409，预约与房态均不变', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const roomC = await api.createRoomType(admin, { storeId: 1, price: 80, cageCount: 2 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  const pendingId = res.body.data.change_id;
  assert.equal(res.body.data.status, 'pending_payment');

  // 差价 ≤0 的提交不得绕过 pending 检查直接生效
  const direct = await submit(user.token, booking.id, {
    targetStoreId: 1,
    targetRoomTypeId: roomC.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  assert.equal(direct.status, 409);
  assert.match(direct.body.message, /已有待补差的改签单/);

  // 预约与房态保持不变；旧 pending 仍是 pending_payment
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.store_id, 1);
  assert.equal(detail.body.data.room_total_cents, 20000);
  assert.equal(await availableOn(admin, roomC.id, today()), 2);
  assert.equal(await availableOn(admin, roomA.id, today()), 0);
  const row = await db.get('SELECT status FROM boarding_booking_changes WHERE id = ?', [pendingId]);
  assert.equal(row.status, 'pending_payment');
});

test('NEW-01② 预约状态已偏离改签单 from 快照时，旧 pending 拒绝支付', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const roomC = await api.createRoomType(admin, { storeId: 1, price: 80, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  const pendingId = res.body.data.change_id;

  // 模拟缺陷态：预约已被迁移到 roomC（等价于差价≤0 改签已生效），旧 pending 残留
  await db.run(
    `UPDATE boarding_bookings SET store_id = 1, store_name = ?, room_type_id = ?,
       room_type_name = ?, room_total_cents = 16000 WHERE id = ?`,
    [roomC.store_name || '测试房型', roomC.id, '已迁移房型', booking.id]
  );
  await db.run('UPDATE boarding_inventory SET available_count = available_count - 1 WHERE room_type_id = ? AND stay_date = ?', [roomC.id, today()]);

  const pay = await payChange(user.token, booking.id, pendingId);
  assert.equal(pay.status, 409);
  assert.match(pay.body.message, /预约信息已变更/);

  // 金额与预约状态均未被旧报价二次迁移
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.room_type_id, roomC.id);
  assert.equal(detail.body.data.room_total_cents, 16000);
  const row = await db.get('SELECT status FROM boarding_booking_changes WHERE id = ?', [pendingId]);
  assert.equal(row.status, 'pending_payment');
});

test('NEW-02③ 过期 pending + 差价≤0：旧单 cancelled、新单直接生效、净金额正确', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const roomC = await api.createRoomType(admin, { storeId: 1, price: 80, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);

  const res = await submit(user.token, booking.id, {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  const expiredId = res.body.data.change_id;
  await db.run('UPDATE boarding_booking_changes SET expires_at = ? WHERE id = ?', [
    '2000-01-01 00:00:00',
    expiredId,
  ]);

  const direct = await submit(user.token, booking.id, {
    targetStoreId: 1,
    targetRoomTypeId: roomC.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  assert.equal(direct.status, 200, direct.text);
  assert.equal(direct.body.data.status, 'applied');
  assert.equal(direct.body.data.pay_cents, 0);
  assert.equal(direct.body.data.refund_cents, 4000);

  // 旧单被置 cancelled，新单 applied；预约已迁移、房态一致
  const rows = await db.all(
    'SELECT id, status FROM boarding_booking_changes WHERE booking_id = ? ORDER BY id',
    [booking.id]
  );
  assert.deepEqual(
    rows.map((row) => row.status),
    ['cancelled', 'applied']
  );
  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.room_type_id, roomC.id);
  assert.equal(detail.body.data.room_total_cents, 16000);
  assert.equal(await availableOn(admin, roomA.id, today()), 1);
  assert.equal(await availableOn(admin, roomC.id, today()), 0);
  assert.equal(await availableOn(admin, roomB.id, today()), 1);
});

test('NEW-01④ 连续合法改签不被 pending 校验误拦', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
  const booking = await createConfirmedBooking(user.token, admin, roomA.id);
  const targetB = {
    targetStoreId: 2,
    targetRoomTypeId: roomB.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  };

  const res = await submit(user.token, booking.id, targetB);
  const changeId = res.body.data.change_id;
  const pay = await payChange(user.token, booking.id, changeId);
  assert.equal(pay.status, 200, pay.text);

  // 第二次改签（差价 ≤0，改回原房型）：旧单已 applied 不占 pending 槽，直接生效
  const back = await submit(user.token, booking.id, {
    targetStoreId: 1,
    targetRoomTypeId: roomA.id,
    checkInDate: today(),
    checkOutDate: addDays(today(), 2),
  });
  assert.equal(back.status, 200, back.text);
  assert.equal(back.body.data.status, 'applied');
  assert.equal(back.body.data.refund_cents, 4000);

  const detail = await request(app).get(`/api/boarding/bookings/${booking.id}`).set(auth(user.token));
  assert.equal(detail.body.data.room_type_id, roomA.id);
  assert.equal(detail.body.data.room_total_cents, 20000);
  assert.equal(await availableOn(admin, roomB.id, today()), 1);
  assert.equal(await availableOn(admin, roomA.id, today()), 0);
});

test('NEW-03 混合差价并发提交：5 轮各恰好 1 个 200 且无孤儿 pending', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const checkIn = today();
  const checkOut = addDays(today(), 2);

  for (let round = 1; round <= 5; round += 1) {
    // 正差价（store2 120）与负差价（store1 80）同时提交
    const roomA = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
    const roomB = await api.createRoomType(admin, { storeId: 2, price: 120, cageCount: 1 });
    const roomC = await api.createRoomType(admin, { storeId: 1, price: 80, cageCount: 2 });
    const booking = await createConfirmedBooking(user.token, admin, roomA.id);

    const [positive, negative] = await Promise.all([
      submit(user.token, booking.id, {
        targetStoreId: 2,
        targetRoomTypeId: roomB.id,
        checkInDate: checkIn,
        checkOutDate: checkOut,
      }),
      submit(user.token, booking.id, {
        targetStoreId: 1,
        targetRoomTypeId: roomC.id,
        checkInDate: checkIn,
        checkOutDate: checkOut,
      }),
    ]);
    const responses = [positive, negative];
    assert.equal(responses.filter((res) => res.status === 200).length, 1, `round ${round}`);
    const rejected = responses.filter((res) => res.status === 409);
    assert.equal(rejected.length, 1, `round ${round}`);
    assert.ok(
      rejected.every((res) =>
        /(已有待补差的改签单|该改签已生效|预约信息已变更)/.test(res.body.message)
      ),
      `round ${round}: ${rejected[0].body.message}`
    );

    // 恰好一条有效记录：要么 1 applied、要么 1 pending，不允许两者并存（孤儿 pending）
    const rows = await db.all(
      'SELECT id, status, from_room_type_id FROM boarding_booking_changes WHERE booking_id = ?',
      [booking.id]
    );
    const pendings = rows.filter((row) => row.status === 'pending_payment');
    const applieds = rows.filter((row) => row.status === 'applied');
    assert.equal(applieds.length + pendings.length, 1, `round ${round}`);

    const detail = await request(app)
      .get(`/api/boarding/bookings/${booking.id}`)
      .set(auth(user.token));
    if (applieds.length === 1) {
      // 负差价生效：预约迁移、原房态释放一次、目标只占一次
      assert.equal(detail.body.data.room_type_id, roomC.id, `round ${round}`);
      assert.equal(await availableOn(admin, roomA.id, checkIn), 1, `round ${round}`);
      assert.equal(await availableOn(admin, roomC.id, checkIn), 1, `round ${round}`);
      assert.equal(await availableOn(admin, roomB.id, checkIn), 1, `round ${round}`);
    } else {
      // 正差价胜出：预约未变、目标房态未占，且 pending 的 from 快照与预约一致（可支付，非孤儿）
      assert.equal(detail.body.data.room_type_id, roomA.id, `round ${round}`);
      assert.equal(await availableOn(admin, roomA.id, checkIn), 0, `round ${round}`);
      assert.equal(await availableOn(admin, roomC.id, checkIn), 2, `round ${round}`);
      assert.equal(pendings[0].from_room_type_id, roomA.id, `round ${round}`);
    }
  }
});
