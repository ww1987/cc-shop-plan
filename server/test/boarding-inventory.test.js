// 不变量：房态逐晚不超卖、售满拦截、笼位逐晚唯一、超期离店延长占用并同步房态
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;
const staffCheckIn = (staffToken, bookingId, cageId, extra = {}) =>
  request(app)
    .post(`/api/staff/boarding/bookings/${bookingId}/check-in`)
    .set(auth(staffToken))
    .send({ cageId, ...extra });

const staffCheckOut = (staffToken, bookingId, actualCheckOutDate) =>
  request(app)
    .post(`/api/staff/boarding/bookings/${bookingId}/check-out`)
    .set(auth(staffToken))
    .send({ actualCheckOutDate });

/**
 * 把在住预约整体平移到过去（模拟自然产生的时间流逝），并把原占用日房态回补，
 * 得到「应已离店但仍在住」的超期场景。check_out 必须早于今天才能触发超期。
 */
async function shiftBookingToPast(bookingId, checkInDate, checkOutDate) {
  const assignment = await db.get(
    "SELECT * FROM boarding_cage_assignments WHERE booking_id = ? AND status = 'active'",
    [bookingId]
  );
  const booking = await db.get('SELECT * FROM boarding_bookings WHERE id = ?', [bookingId]);

  await db.run('UPDATE boarding_bookings SET check_in_date = ?, check_out_date = ?, nights = ? WHERE id = ?', [
    checkInDate,
    checkOutDate,
    api.B.diffDays(checkInDate, checkOutDate),
    bookingId,
  ]);
  await db.run('UPDATE boarding_cage_assignments SET check_in_date = ?, check_out_date = ? WHERE id = ?', [
    checkInDate,
    checkOutDate,
    assignment.id,
  ]);

  await db.run('DELETE FROM boarding_cage_occupancy WHERE booking_id = ?', [bookingId]);
  for (const date of api.B.enumerateStayDates(checkInDate, checkOutDate)) {
    await db.run(
      'INSERT INTO boarding_cage_occupancy (cage_id, stay_date, booking_id, assignment_id) VALUES (?, ?, ?, ?)',
      [assignment.cage_id, date, bookingId, assignment.id]
    );
  }

  // 原预约占用的是今天，平移到过去后今天房态应回补
  await db.run(
    'UPDATE boarding_inventory SET available_count = available_count + 1 WHERE room_type_id = ? AND stay_date = ? AND available_count < total_count',
    [booking.room_type_id, today()]
  );
}

test('预约逐晚扣减房态，取消后回补', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const pet = await api.createPet(user.token);
  const room = await api.createRoomType(admin, { cageCount: 2, openDays: 10, price: 100 });

  const booking = await api.createBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 3),
  });
  assert.equal(booking.status, 200);
  assert.equal(booking.body.data.nights, 3);

  let byDate = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 3)));
  for (const date of [today(), addDays(today(), 1), addDays(today(), 2)]) {
    assert.equal(byDate.get(date).available_count, 1, `${date} 应被扣减 1 间`);
  }
  assert.equal(byDate.get(addDays(today(), 3)).available_count, 2, '离店日不占用房态');

  const cancelled = await request(app)
    .post(`/api/boarding/bookings/${booking.body.data.id}/cancel`)
    .set(auth(user.token))
    .send({ reason: '行程有变' });
  assert.equal(cancelled.status, 200);

  byDate = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 3)));
  for (const date of [today(), addDays(today(), 1), addDays(today(), 2)]) {
    assert.equal(byDate.get(date).available_count, 2, `${date} 取消后应回补`);
  }
});

test('房态售满后创建预约返回 400，可订校验给出 DATE_SOLD_OUT', async () => {
  const admin = await api.login('admin', 'admin123');
  const room = await api.createRoomType(admin, { cageCount: 2, openDays: 10 });
  const users = await Promise.all([api.newUser(), api.newUser(), api.newUser()]);
  const pets = await Promise.all(users.map((user) => api.createPet(user.token)));

  for (const [index, user] of users.slice(0, 2).entries()) {
    const res = await api.createBooking(user.token, {
      roomTypeId: room.id,
      petId: pets[index].id,
      checkIn: today(),
      checkOut: addDays(today(), 2),
    });
    assert.equal(res.status, 200);
  }

  const soldOut = await api.createBooking(users[2].token, {
    roomTypeId: room.id,
    petId: pets[2].id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(soldOut.status, 400);
  assert.match(soldOut.body.message, /已满/);

  const availability = await request(app)
    .get('/api/boarding/availability')
    .query({
      roomTypeId: room.id,
      petId: pets[2].id,
      checkIn: today(),
      checkOut: addDays(today(), 2),
    })
    .set(auth(users[2].token));
  assert.equal(availability.status, 200);
  assert.equal(availability.body.data.bookable, false);
  assert.ok(
    availability.body.data.reasons.some((reason) => reason.code === 'DATE_SOLD_OUT'),
    '可订校验应给出已满原因'
  );
});

test('后台价格日历返回 cage_count，可售总数不得超过笼位数', async () => {
  const admin = await api.login('admin', 'admin123');
  const room = await api.createRoomType(admin, { cageCount: 3, openDays: 10 });

  const calendar = await api.inventory(admin, room.id, today(), addDays(today(), 2));
  assert.equal(calendar.room_type.cage_count, 3);
  assert.equal(calendar.room_type.max_total_count, 3);
  assert.equal(calendar.days[0].total_count, 3);

  const overLimit = await request(app)
    .put('/api/admin/boarding/inventory')
    .set(auth(admin))
    .send({ roomTypeId: room.id, startDate: today(), endDate: addDays(today(), 2), totalCount: 5 });
  assert.equal(overLimit.status, 400);
  assert.match(overLimit.body.message, /不能超过该房型可用笼位数/);

  const missingCount = await request(app)
    .put('/api/admin/boarding/inventory')
    .set(auth(admin))
    .send({ roomTypeId: room.id, startDate: today(), endDate: addDays(today(), 2) });
  assert.equal(missingCount.status, 400);
  assert.match(missingCount.body.message, /可售总数不能为空/);

  const reduced = await request(app)
    .put('/api/admin/boarding/inventory')
    .set(auth(admin))
    .send({ roomTypeId: room.id, startDate: today(), endDate: addDays(today(), 2), totalCount: 2 });
  assert.equal(reduced.status, 200);
  assert.ok(reduced.body.data.days.every((day) => day.total_count === 2 && day.available_count === 2));
});

test('同一笼位同一晚只能一人：重复选笼返回 409', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const room = await api.createRoomType(admin, { cageCount: 2, openDays: 10 });
  const [user1, user2] = await Promise.all([api.newUser(), api.newUser()]);
  const [pet1, pet2] = await Promise.all([
    api.createPet(user1.token),
    api.createPet(user2.token),
  ]);

  const first = await api.createPaidBooking(user1.token, {
    roomTypeId: room.id,
    petId: pet1.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const second = await api.createPaidBooking(user2.token, {
    roomTypeId: room.id,
    petId: pet2.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });

  const cages = await api.listCages(admin, room.id);
  assert.equal(cages.length, 2);
  const [cageA, cageB] = cages;

  assert.equal((await staffCheckIn(staff, first.id, cageA.id)).status, 200);

  const conflict = await staffCheckIn(staff, second.id, cageA.id);
  assert.equal(conflict.status, 409);
  assert.match(conflict.body.message, /已被占用/);
  // S2S3-D2：入住/换笼只提示第一冲突晚，不返回 conflict_dates（该字段仅用于停用/删除笼位与门店停用）
  assert.equal(conflict.body.data, undefined);

  const ok = await staffCheckIn(staff, second.id, cageB.id);
  assert.equal(ok.status, 200);

  for (const cage of [cageA, cageB]) {
    const occupied = await db.get(
      'SELECT COUNT(*) AS n FROM boarding_cage_occupancy WHERE cage_id = ? AND stay_date = ?',
      [cage.id, today()]
    );
    assert.equal(occupied.n, 1);
  }
  const detail = await request(app)
    .get(`/api/staff/boarding/bookings/${first.id}`)
    .set(auth(staff));
  assert.equal(detail.body.data.cage_history.length, 1);
});

test('提前离店回补未住夜晚房态，房源不永久少卖（S2S3-D1）', async () => {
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

  let byDate = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 2)));
  assert.equal(byDate.get(today()).available_count, 1);
  assert.equal(byDate.get(addDays(today(), 1)).available_count, 1);

  const [cage] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, booking.id, cage.id)).status, 200);

  // 原计划住 2 晚，实际当天离店：应释放 [实际离店日, 原离店日) 的 2 晚房态
  const checkOut = await staffCheckOut(staff, booking.id, today());
  assert.equal(checkOut.status, 200);
  assert.equal(checkOut.body.data.status, 'checked_out');
  assert.equal(checkOut.body.data.overdue_nights, 0);

  byDate = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 2)));
  for (const date of [today(), addDays(today(), 1)]) {
    assert.equal(byDate.get(date).available_count, 2, `${date} 提前离店后应回补到原值`);
  }

  // 回补后同区间可再次售出，证明房源没有被永久占用
  const user2 = await api.newUser();
  const pet2 = await api.createPet(user2.token);
  const resold = await api.createBooking(user2.token, {
    roomTypeId: room.id,
    petId: pet2.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(resold.status, 200);
});

test('离店日早于入住日返回 400，房态与笼位占用不变（S2S3-D1 守卫）', async () => {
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
  const [cage] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, booking.id, cage.id)).status, 200);

  const before = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 2)));
  const invalid = await staffCheckOut(staff, booking.id, addDays(today(), -1));
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.message, /不能早于入住日期/);

  const detail = await request(app)
    .get(`/api/staff/boarding/bookings/${booking.id}`)
    .set(auth(staff));
  assert.equal(detail.body.data.status, 'checked_in', '失败不得改变预约状态');

  const assignment = await db.get(
    "SELECT status, check_out_date FROM boarding_cage_assignments WHERE booking_id = ?",
    [booking.id]
  );
  assert.equal(assignment.status, 'active', '失败不得释放笼位');
  assert.equal(assignment.check_out_date, addDays(today(), 2));

  const after = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 2)));
  for (const date of [today(), addDays(today(), 1)]) {
    assert.equal(after.get(date).available_count, before.get(date).available_count, `${date} 房态不变`);
  }
});

test('超期离店：按超期晚数加收房费，历史超期夜不重复扣减房态', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const room = await api.createRoomType(admin, { cageCount: 3, openDays: 10 });

  const [u1, u2] = await Promise.all([api.newUser(), api.newUser()]);
  const [p1, p2] = await Promise.all([api.createPet(u1.token), api.createPet(u2.token)]);

  const main = await api.createPaidBooking(u1.token, {
    roomTypeId: room.id,
    petId: p1.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const [cage] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, main.id, cage.id)).status, 200);

  // 模拟时间流逝：预约应昨天离店，但客人今天才办理离店
  await shiftBookingToPast(main.id, addDays(today(), -2), addDays(today(), -1));

  const other = await api.createBooking(u2.token, {
    roomTypeId: room.id,
    petId: p2.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(other.status, 200);

  const before = api.inventoryByDate(await api.inventory(admin, room.id, today(), today()));
  assert.equal(before.get(today()).available_count, 2);

  const nightly = main.nightly[main.nightly.length - 1].price_cents;
  const checkOut = await request(app)
    .post(`/api/staff/boarding/bookings/${main.id}/check-out`)
    .set(auth(staff))
    .send({ actualCheckOutDate: today() });
  assert.equal(checkOut.status, 200);
  assert.equal(checkOut.body.data.overdue_nights, 1);
  assert.equal(checkOut.body.data.surcharge_cents, nightly);
  assert.equal(checkOut.body.data.status, 'checked_out');

  const after = api.inventoryByDate(await api.inventory(admin, room.id, today(), today()));
  assert.equal(
    after.get(today()).available_count,
    2,
    '超期夜是历史日期（无房态行），不应重复扣减今天'
  );

  const assignment = await db.get(
    "SELECT check_out_date FROM boarding_cage_assignments WHERE booking_id = ? AND status = 'released' ORDER BY id DESC LIMIT 1",
    [main.id]
  );
  assert.equal(assignment.check_out_date, today());

  const wrongAmount = await request(app)
    .post(`/api/staff/boarding/bookings/${main.id}/settle-balance`)
    .set(auth(staff))
    .send({ amount: 1 });
  assert.equal(wrongAmount.status, 400);
  assert.match(wrongAmount.body.message, /尾款金额/);

  // S1-D4：尾款金额超过两位小数返回「金额…」文案
  const tooPreciseAmount = await request(app)
    .post(`/api/staff/boarding/bookings/${main.id}/settle-balance`)
    .set(auth(staff))
    .send({ amount: 1.005 });
  assert.equal(tooPreciseAmount.status, 400);
  assert.match(tooPreciseAmount.body.message, /金额最多两位小数且不能为负/);

  const settled = await request(app)
    .post(`/api/staff/boarding/bookings/${main.id}/settle-balance`)
    .set(auth(staff))
    .send({ amount: checkOut.body.data.balance_cents / 100 });
  assert.equal(settled.status, 200);

  const completed = await request(app)
    .post(`/api/staff/boarding/bookings/${main.id}/complete`)
    .set(auth(staff));
  assert.equal(completed.status, 200);
  assert.ok(completed.body.data.completed_at);
});

test('历史夜售满不阻断离店：200 + 超期加收，房态不为负（API 级）', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const room = await api.createRoomType(admin, { cageCount: 3, openDays: 10 });
  const user = await api.newUser();
  const pet = await api.createPet(user.token);

  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const [cage] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, booking.id, cage.id)).status, 200);

  // 模拟时间流逝：应昨天离店，且昨晚房态已售满（available_count=0）
  const yesterday = addDays(today(), -1);
  await shiftBookingToPast(booking.id, addDays(today(), -2), yesterday);
  await db.run(
    'INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents) VALUES (?, ?, 3, 0, 10000)',
    [room.id, yesterday]
  );

  const checkOut = await staffCheckOut(staff, booking.id, today());
  assert.equal(checkOut.status, 200);
  assert.equal(checkOut.body.data.status, 'checked_out');
  assert.equal(checkOut.body.data.overdue_nights, 1);
  assert.ok(checkOut.body.data.surcharge_cents > 0, '超期应产生加收');

  const available = (
    await db.get('SELECT available_count FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?', [
      room.id,
      yesterday,
    ])
  ).available_count;
  assert.equal(available, 0, '历史夜售满时只钳制到 0，不能出现负数');
  assert.ok(available >= 0);
});

test('服务层超期延长：同步扣减历史夜房态，未开放日期跳过', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const pet = await api.createPet(user.token);
  const room = await api.createRoomType(admin, { cageCount: 2, openDays: 10 });

  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const [cage] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, booking.id, cage.id)).status, 200);

  const assignment = await db.get(
    "SELECT * FROM boarding_cage_assignments WHERE booking_id = ? AND status = 'active'",
    [booking.id]
  );
  // 把占用平移到「应昨天离店」，并人工补开历史房态行，让同步扣减分支可被验证
  const yesterday = addDays(today(), -1);
  await db.run('UPDATE boarding_cage_assignments SET check_in_date = ?, check_out_date = ? WHERE id = ?', [
    addDays(today(), -2),
    yesterday,
    assignment.id,
  ]);
  await db.run('DELETE FROM boarding_cage_occupancy WHERE booking_id = ?', [booking.id]);
  await db.run(
    'INSERT INTO boarding_inventory (room_type_id, stay_date, total_count, available_count, price_cents) VALUES (?, ?, 2, 2, 10000)',
    [room.id, yesterday]
  );

  const extended = await api.B.extendCageAssignment(booking.id, today());
  assert.equal(extended.check_out_date, today());
  assert.equal(
    (
      await db.get('SELECT available_count FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?', [
        room.id,
        yesterday,
      ])
    ).available_count,
    1,
    '延长占用应同步扣减该晚房态'
  );

  // 未开放房态的历史日期直接跳过，不报错也不扣减
  await db.run('DELETE FROM boarding_cage_occupancy WHERE booking_id = ?', [booking.id]);
  await db.run('DELETE FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?', [room.id, yesterday]);
  await assert.doesNotReject(() => api.B.extendCageAssignment(booking.id, today()));
});

test('今天/未来售满：超期延长 409 且事务整体回滚（状态、占用、房态均不变）', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const user = await api.newUser();
  const pet = await api.createPet(user.token);
  const room = await api.createRoomType(admin, { cageCount: 3, openDays: 10 });

  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const [cage] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, booking.id, cage.id)).status, 200);

  // 把预约平移到「今天应离店」，原今天占用改为昨天，避免延长时与自身逐晚占用冲突
  const yesterday = addDays(today(), -1);
  const assignment = await db.get(
    "SELECT * FROM boarding_cage_assignments WHERE booking_id = ? AND status = 'active'",
    [booking.id]
  );
  await db.run('UPDATE boarding_bookings SET check_in_date = ?, check_out_date = ?, nights = 1 WHERE id = ?', [
    yesterday,
    today(),
    booking.id,
  ]);
  await db.run('UPDATE boarding_cage_assignments SET check_in_date = ?, check_out_date = ? WHERE id = ?', [
    yesterday,
    today(),
    assignment.id,
  ]);
  await db.run('DELETE FROM boarding_cage_occupancy WHERE booking_id = ?', [booking.id]);
  await db.run(
    'INSERT INTO boarding_cage_occupancy (cage_id, stay_date, booking_id, assignment_id) VALUES (?, ?, ?, ?)',
    [cage.id, yesterday, booking.id, assignment.id]
  );

  // 今天剩 1 间、明天已售满：延长 [今天, 明天] 时今天先扣减、明天再 409
  await db.run('UPDATE boarding_inventory SET available_count = 1 WHERE room_type_id = ? AND stay_date = ?', [
    room.id,
    today(),
  ]);
  await db.run('UPDATE boarding_inventory SET available_count = 0 WHERE room_type_id = ? AND stay_date = ?', [
    room.id,
    addDays(today(), 1),
  ]);

  // 与路由同一事务边界：延长占用 + 状态流转，任一步失败整体回滚
  const runCheckOut = db.withTransaction(async (tx) => {
    await api.B.extendCageAssignment(booking.id, addDays(today(), 2), tx);
    await tx.run(
      "UPDATE boarding_bookings SET status = 'checked_out', actual_check_out_date = ?, overdue_nights = 1 WHERE id = ? AND status = 'checked_in'",
      [addDays(today(), 1), booking.id]
    );
  });
  await assert.rejects(runCheckOut, /后续日期笼位不足/);

  const bookingRow = await db.get('SELECT status, actual_check_out_date FROM boarding_bookings WHERE id = ?', [
    booking.id,
  ]);
  assert.equal(bookingRow.status, 'checked_in', '409 后预约应仍为在住');
  assert.equal(bookingRow.actual_check_out_date, null);

  const assignmentRow = await db.get('SELECT check_out_date FROM boarding_cage_assignments WHERE id = ?', [
    assignment.id,
  ]);
  assert.equal(assignmentRow.check_out_date, today(), '占用区间不应被延长');

  const occupancy = await db.all(
    'SELECT stay_date FROM boarding_cage_occupancy WHERE booking_id = ? ORDER BY stay_date',
    [booking.id]
  );
  assert.deepEqual(
    occupancy.map((row) => row.stay_date),
    [yesterday],
    '回滚后不应残留今天/明天的新增占用'
  );

  const inventory = api.inventoryByDate(
    await api.inventory(admin, room.id, today(), addDays(today(), 1))
  );
  assert.equal(inventory.get(today()).available_count, 1, '已扣减的今天房态应回滚');
  assert.equal(inventory.get(addDays(today(), 1)).available_count, 0, '售满房态不应变为负数');
});

test('实际离店日期不得晚于今天', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const room = await api.createRoomType(admin, { cageCount: 1, openDays: 10 });
  const user = await api.newUser();
  const pet = await api.createPet(user.token);

  const booking = await api.createPaidBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  const [cage] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, booking.id, cage.id)).status, 200);

  const future = await request(app)
    .post(`/api/staff/boarding/bookings/${booking.id}/check-out`)
    .set(auth(staff))
    .send({ actualCheckOutDate: addDays(today(), 1) });
  assert.equal(future.status, 400);
  assert.match(future.body.message, /不能晚于今天/);
});

test('支付超时：释放房态并返回超时文案', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const pet = await api.createPet(user.token);
  const room = await api.createRoomType(admin, { cageCount: 1, openDays: 10 });

  const booking = await api.createBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(booking.status, 200);
  const bookingId = booking.body.data.id;

  await db.run("UPDATE boarding_bookings SET pay_deadline_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE id = ?", [
    bookingId,
  ]);

  const pay = await api.payBooking(user.token, bookingId);
  assert.equal(pay.status, 400);
  assert.match(pay.body.message, /支付已超时/);

  const row = await db.get('SELECT status, cancel_reason FROM boarding_bookings WHERE id = ?', [bookingId]);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancel_reason, '支付超时自动取消');

  const byDate = api.inventoryByDate(await api.inventory(admin, room.id, today(), addDays(today(), 2)));
  assert.equal(byDate.get(today()).available_count, 1, '超时取消后房态应释放');
});

test('笼位冲突提示第一晚；停用/删除返回未来占用日期（AC-E-13/14/15）', async () => {
  const admin = await api.login('admin', 'admin123');
  const staff = await api.login('staff', 'staff123');
  const room = await api.createRoomType(admin, { cageCount: 2, openDays: 10 });

  const [u1, u2] = await Promise.all([api.newUser(), api.newUser()]);
  const [p1, p2] = await Promise.all([api.createPet(u1.token), api.createPet(u2.token)]);

  // C1 占用 today ~ today+4（逐晚：today、+1、+2、+3）
  const first = await api.createPaidBooking(u1.token, {
    roomTypeId: room.id,
    petId: p1.id,
    checkIn: today(),
    checkOut: addDays(today(), 4),
  });
  const [c1, c2] = await api.listCages(admin, room.id);
  assert.equal((await staffCheckIn(staff, first.id, c1.id)).status, 200);

  // 另一单在 today 入住 C1：文案应给出第一处冲突日（today）
  const second = await api.createPaidBooking(u2.token, {
    roomTypeId: room.id,
    petId: p2.id,
    checkIn: today(),
    checkOut: addDays(today(), 1),
  });
  const conflict = await staffCheckIn(staff, second.id, c1.id);
  assert.equal(conflict.status, 409);
  assert.equal(
    conflict.body.message,
    `该笼位在 ${today()} 已被占用，请更换笼位或调整日期`
  );

  // 取消掉未入住的第二单，释放其房态占用，便于后续验证停用空笼位
  const cancelSecond = await request(app)
    .post(`/api/boarding/bookings/${second.id}/cancel`)
    .set(auth(u2.token));
  assert.equal(cancelSecond.status, 200);

  // 停用被拒：返回 4 个未来占用日期，文案「前 3 个 + 等 N 天」
  const deactivate = await request(app)
    .put(`/api/admin/boarding/cages/${c1.id}`)
    .set(auth(admin))
    .send({ status: 'inactive' });
  assert.equal(deactivate.status, 409);
  assert.deepEqual(deactivate.body.data.conflict_dates, [
    today(),
    addDays(today(), 1),
    addDays(today(), 2),
    addDays(today(), 3),
  ]);
  assert.equal(deactivate.body.data.conflict_total, 4, '截断时附带总天数');
  assert.match(deactivate.body.message, /等 4 天/);

  // 删除同样返回 conflict_dates
  const remove = await request(app)
    .delete(`/api/admin/boarding/cages/${c1.id}`)
    .set(auth(admin));
  assert.equal(remove.status, 409);
  assert.equal(remove.body.data.conflict_dates.length, 4);
  assert.equal(remove.body.data.conflict_total, 4);

  // 无未来占用的 C2 可正常停用，并从可选笼位列表消失
  const disableFree = await request(app)
    .put(`/api/admin/boarding/cages/${c2.id}`)
    .set(auth(admin))
    .send({ status: 'inactive' });
  assert.equal(disableFree.status, 200);
  const selectable = await request(app)
    .get('/api/staff/boarding/cages')
    .query({ roomTypeId: room.id, checkIn: today(), checkOut: addDays(today(), 1) })
    .set(auth(staff));
  assert.equal(selectable.status, 200);
  assert.ok(
    !selectable.body.data.list.some((cage) => cage.id === c2.id),
    '停用后不应出现在可选笼位列表'
  );
});
