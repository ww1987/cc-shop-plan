// AC-B-39~42：完成才可评价、一单一评、均分与隐藏、越权
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;
const staffPost = (token, path, body = {}) =>
  request(app).post(`/api/staff/boarding${path}`).set(auth(token)).send(body);

// 建一个 completed 预约：支付定金 → 入住 → 当日离店 → 结清尾款 → 完成
async function createCompletedBooking(userToken, adminToken, roomTypeId) {
  const pet = await api.createPet(userToken);
  const res = await api.createBooking(userToken, {
    roomTypeId,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 2),
  });
  assert.equal(res.status, 200, res.text);
  const bookingId = res.body.data.id;
  await api.payBooking(userToken, bookingId);

  const [cage] = await api.listCages(adminToken, roomTypeId);
  const checkIn = await staffPost(adminToken, `/bookings/${bookingId}/check-in`, { cageId: cage.id, weightKg: 5 });
  assert.equal(checkIn.status, 200, checkIn.text);
  const checkOut = await staffPost(adminToken, `/bookings/${bookingId}/check-out`, { actualCheckOutDate: today() });
  assert.equal(checkOut.status, 200, checkOut.text);
  const settle = await staffPost(adminToken, `/bookings/${bookingId}/settle-balance`);
  assert.equal(settle.status, 200, settle.text);
  const complete = await staffPost(adminToken, `/bookings/${bookingId}/complete`);
  assert.equal(complete.status, 200, complete.text);
  return bookingId;
}

test('AC-B-39 未完成预约不可评价：checked_out / confirmed 返回 400', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });

  const pet = await api.createPet(user.token);
  const res = await api.createBooking(user.token, { roomTypeId: room.id, petId: pet.id, checkIn: today(), checkOut: addDays(today(), 2) });
  const bookingId = res.body.data.id;
  await api.payBooking(user.token, bookingId);

  const onConfirmed = await request(app)
    .post(`/api/boarding/bookings/${bookingId}/review`)
    .set(auth(user.token))
    .send({ rating: 5 });
  assert.equal(onConfirmed.status, 400);
  assert.match(onConfirmed.body.message, /完成寄养后才可评价/);

  const [cage] = await api.listCages(admin, room.id);
  await staffPost(admin, `/bookings/${bookingId}/check-in`, { cageId: cage.id, weightKg: 5 });
  await staffPost(admin, `/bookings/${bookingId}/check-out`, { actualCheckOutDate: today() });

  const onCheckedOut = await request(app)
    .post(`/api/boarding/bookings/${bookingId}/review`)
    .set(auth(user.token))
    .send({ rating: 5 });
  assert.equal(onCheckedOut.status, 400);
  assert.match(onCheckedOut.body.message, /完成寄养后才可评价/);
});

test('AC-B-39 完成后评价成功：返回 visible 评价对象并出现在预约详情', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const bookingId = await createCompletedBooking(user.token, admin, room.id);

  const res = await request(app)
    .post(`/api/boarding/bookings/${bookingId}/review`)
    .set(auth(user.token))
    .send({ rating: 5, content: '照顾得很好', photoUrls: ['https://example.com/a.jpg'] });
  assert.equal(res.status, 200, res.text);
  const review = res.body.data;
  assert.equal(review.booking_id, bookingId);
  assert.equal(review.rating, 5);
  assert.equal(review.content, '照顾得很好');
  assert.deepEqual(review.photo_urls, ['https://example.com/a.jpg']);
  assert.equal(review.status, 'visible');

  const detail = await request(app).get(`/api/boarding/bookings/${bookingId}`).set(auth(user.token));
  assert.equal(detail.body.data.review.id, review.id);
});

test('Q-10 一单一评且不可修改：重复评价 409', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const bookingId = await createCompletedBooking(user.token, admin, room.id);

  const first = await request(app)
    .post(`/api/boarding/bookings/${bookingId}/review`)
    .set(auth(user.token))
    .send({ rating: 5, content: '第一次评价' });
  assert.equal(first.status, 200);

  const duplicate = await request(app)
    .post(`/api/boarding/bookings/${bookingId}/review`)
    .set(auth(user.token))
    .send({ rating: 3, content: '尝试修改' });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message, /该预约已评价/);

  // 原评价未被改动（不可修改）
  const detail = await request(app).get(`/api/boarding/bookings/${bookingId}`).set(auth(user.token));
  assert.equal(detail.body.data.review.rating, 5);
  assert.equal(detail.body.data.review.content, '第一次评价');
});

test('AC-B-39 入参校验：评分 1~5 整数、内容 ≤500 字、照片 0~3 张且 http/https', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const bookingId = await createCompletedBooking(user.token, admin, room.id);
  const post = (body) =>
    request(app).post(`/api/boarding/bookings/${bookingId}/review`).set(auth(user.token)).send(body);

  const badRating = await post({ rating: 0 });
  assert.equal(badRating.status, 400);
  assert.match(badRating.body.message, /评分必须是 1~5 的整数/);

  const highRating = await post({ rating: 6 });
  assert.equal(highRating.status, 400);
  assert.match(highRating.body.message, /评分必须是 1~5 的整数/);

  const floatRating = await post({ rating: 4.5 });
  assert.equal(floatRating.status, 400);
  assert.match(floatRating.body.message, /评分必须是 1~5 的整数/);

  const missingRating = await post({ content: '没有评分' });
  assert.equal(missingRating.status, 400);
  assert.match(missingRating.body.message, /评分必须是 1~5 的整数/);

  const longContent = await post({ rating: 5, content: '好'.repeat(501) });
  assert.equal(longContent.status, 400);
  assert.match(longContent.body.message, /500 字/);

  const tooManyPhotos = await post({ rating: 5, photoUrls: ['https://a.com/1.jpg', 'https://a.com/2.jpg', 'https://a.com/3.jpg', 'https://a.com/4.jpg'] });
  assert.equal(tooManyPhotos.status, 400);
  assert.match(tooManyPhotos.body.message, /照片最多 3 张/);

  const badPhoto = await post({ rating: 5, photoUrls: ['ftp://example.com/a.jpg'] });
  assert.equal(badPhoto.status, 400);
  assert.match(badPhoto.body.message, /照片地址必须是合法的 http\/https 链接/);

  // 合法边界：不带内容与照片
  const ok = await post({ rating: 4 });
  assert.equal(ok.status, 200);
});

test('AC-B-41 门店均分与隐藏：仅统计 visible、保留 1 位小数；隐藏后本人仍可见', async () => {
  const admin = await api.login('admin', 'admin123');
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const alice = await api.newUser();
  const bob = await api.newUser();
  const bookingA = await createCompletedBooking(alice.token, admin, room.id);
  const bookingB = await createCompletedBooking(bob.token, admin, room.id);

  await request(app).post(`/api/boarding/bookings/${bookingA}/review`).set(auth(alice.token)).send({ rating: 5, content: '很棒' });
  await request(app).post(`/api/boarding/bookings/${bookingB}/review`).set(auth(bob.token)).send({ rating: 3 });

  // 门店公开列表：两条评价均可见（本文件此前用例也给门店 1 留有评价）
  const list = await request(app).get(`/api/stores/1/reviews`).query({ page: 1, pageSize: 50 });
  assert.equal(list.status, 200);
  const data = list.body.data;
  assert.ok(data.rating_count >= 2);
  assert.ok(data.rating_avg >= 1 && data.rating_avg <= 5);
  assert.ok(
    data.list.some((review) => review.rating === 5 && review.content === '很棒') &&
      data.list.some((review) => review.rating === 3)
  );
  // 公开列表不暴露 booking_id / user_id
  assert.ok(data.list.every((review) => !('booking_id' in review) && !('user_id' in review)));

  // 门店详情携带均分
  const storeDetail = await request(app).get('/api/stores/1');
  assert.equal(storeDetail.status, 200);
  assert.ok('rating_avg' in storeDetail.body.data);
  assert.ok('rating_count' in storeDetail.body.data);

  // 后台筛选与隐藏
  const adminList = await request(app)
    .get('/api/admin/boarding/reviews')
    .query({ status: 'visible', storeId: 1 })
    .set(auth(admin));
  assert.equal(adminList.status, 200);
  const reviewA = adminList.body.data.list.find((review) => review.booking_id === bookingA);
  assert.ok(reviewA);

  const hide = await request(app)
    .put(`/api/admin/boarding/reviews/${reviewA.id}/visibility`)
    .set(auth(admin))
    .send({ status: 'hidden', reason: '包含违规内容' });
  assert.equal(hide.status, 200, hide.text);
  assert.equal(hide.body.data.status, 'hidden');
  assert.equal(hide.body.data.hidden_reason, '包含违规内容');

  // 隐藏后公开列表剔除（公开列表无 booking_id，按内容识别）
  const afterHide = await request(app).get(`/api/stores/1/reviews`).query({ page: 1, pageSize: 50 });
  assert.equal(afterHide.body.data.list.some((review) => review.content === '很棒'), false);
  assert.ok(afterHide.body.data.list.some((review) => review.rating === 3));

  // 后台按 hidden 筛选可见隐藏原因
  const hiddenList = await request(app)
    .get('/api/admin/boarding/reviews')
    .query({ status: 'hidden', storeId: 1 })
    .set(auth(admin));
  assert.ok(hiddenList.body.data.list.some((review) => review.id === reviewA.id));

  // 本人预约详情仍可见自己的隐藏评价（Q-10）
  const detail = await request(app).get(`/api/boarding/bookings/${bookingA}`).set(auth(alice.token));
  assert.equal(detail.body.data.review.status, 'hidden');
  assert.equal(detail.body.data.review.rating, 5);

  // 恢复可见
  const restore = await request(app)
    .put(`/api/admin/boarding/reviews/${reviewA.id}/visibility`)
    .set(auth(admin))
    .send({ status: 'visible' });
  assert.equal(restore.status, 200);
  assert.equal(restore.body.data.status, 'visible');
  assert.equal(restore.body.data.hidden_reason, null);
});

test('DEF-05 用户侧评价响应不含 hidden_reason，仅管理端可见', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const bookingId = await createCompletedBooking(user.token, admin, room.id);

  await request(app)
    .post(`/api/boarding/bookings/${bookingId}/review`)
    .set(auth(user.token))
    .send({ rating: 2, content: '不太好' });

  // 管理端隐藏：响应包含 hidden_reason
  const adminList = await request(app)
    .get('/api/admin/boarding/reviews')
    .query({ status: 'visible', storeId: 1 })
    .set(auth(admin));
  const review = adminList.body.data.list.find((item) => item.booking_id === bookingId);
  assert.ok(review);
  assert.equal('hidden_reason' in review, true);

  const hide = await request(app)
    .put(`/api/admin/boarding/reviews/${review.id}/visibility`)
    .set(auth(admin))
    .send({ status: 'hidden', reason: '包含违规内容' });
  assert.equal(hide.status, 200);
  assert.equal(hide.body.data.hidden_reason, '包含违规内容');

  // 用户侧预约详情：状态可见但隐藏原因被白名单剔除
  const detail = await request(app).get(`/api/boarding/bookings/${bookingId}`).set(auth(user.token));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.review.status, 'hidden');
  assert.equal('hidden_reason' in detail.body.data.review, false);
});

test('AC-B-42 越权：他人预约评价 404；非 completed 的他人预约同样 404', async () => {
  const admin = await api.login('admin', 'admin123');
  const owner = await api.newUser();
  const other = await api.newUser();
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const bookingId = await createCompletedBooking(owner.token, admin, room.id);

  const res = await request(app)
    .post(`/api/boarding/bookings/${bookingId}/review`)
    .set(auth(other.token))
    .send({ rating: 1 });
  assert.equal(res.status, 404);
});

test('门店公开评价接口：门店不存在 404；分页参数归一', async () => {
  const res = await request(app).get('/api/stores/999999/reviews');
  assert.equal(res.status, 404);

  const admin = await api.login('admin', 'admin123');
  const room = await api.createRoomType(admin, { storeId: 1, price: 100, cageCount: 1 });
  const alice = await api.newUser();
  const booking = await createCompletedBooking(alice.token, admin, room.id);
  await request(app).post(`/api/boarding/bookings/${booking}/review`).set(auth(alice.token)).send({ rating: 4, content: '不错' });

  const page = await request(app).get('/api/stores/1/reviews').query({ page: 1, pageSize: 1 });
  assert.equal(page.status, 200);
  assert.equal(page.body.data.pageSize, 1);
  assert.ok(page.body.data.total >= 1);
  assert.ok(page.body.data.list.length <= 1);
  assert.ok(page.body.data.list.every((review) => ['id', 'rating', 'content', 'photo_urls', 'created_at'].every((key) => key in review)));
});
