// 不变量：门店删除守卫（房型/店员）、门店图片 URL 协议白名单
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;

let storeSeq = 0;
const storeName = () => `测试门店${Date.now()}${++storeSeq}`;

test('门店图片仅允许 http/https，其他协议与相对路径 400', async () => {
  const admin = await api.login('admin', 'admin123');

  for (const imageUrl of ['javascript:alert(1)', 'data:image/png;base64,AAAA', '/static/a.png']) {
    const res = await request(app)
      .post('/api/admin/stores')
      .set(auth(admin))
      .send({ name: storeName(), address: '上海市测试路 1 号', image_url: imageUrl });
    assert.equal(res.status, 400, `${imageUrl} 应被拒绝`);
    assert.match(res.body.message, /http\/https/);
  }

  const valid = await request(app)
    .post('/api/admin/stores')
    .set(auth(admin))
    .send({ name: storeName(), address: '上海市测试路 1 号', image_url: 'https://example.com/store.png' });
  assert.equal(valid.status, 200);
  assert.equal(valid.body.data.image_url, 'https://example.com/store.png');

  const updateBad = await request(app)
    .put(`/api/admin/stores/${valid.body.data.id}`)
    .set(auth(admin))
    .send({ image_url: 'javascript:alert(1)' });
  assert.equal(updateBad.status, 400);

  const updateOk = await request(app)
    .put(`/api/admin/stores/${valid.body.data.id}`)
    .set(auth(admin))
    .send({ image_url: 'http://example.com/store-2.png' });
  assert.equal(updateOk.status, 200);
  assert.equal(updateOk.body.data.image_url, 'http://example.com/store-2.png');
});

test('有房型或店员归属的门店不可删除，空门店可删除，缺失门店 404', async () => {
  const admin = await api.login('admin', 'admin123');

  // 种子门店自带房型
  const seedStore = await request(app).delete('/api/admin/stores/1').set(auth(admin));
  assert.equal(seedStore.status, 400);
  assert.match(seedStore.body.message, /房型/);

  const missing = await request(app).delete('/api/admin/stores/99999').set(auth(admin));
  assert.equal(missing.status, 404);

  // 空门店可删除，删除后不可重复删除
  const empty = await request(app)
    .post('/api/admin/stores')
    .set(auth(admin))
    .send({ name: storeName(), address: '上海市测试路 0 号' });
  assert.equal(empty.status, 200);
  assert.equal(
    (await request(app).delete(`/api/admin/stores/${empty.body.data.id}`).set(auth(admin))).status,
    200
  );
  assert.equal(
    (await request(app).delete(`/api/admin/stores/${empty.body.data.id}`).set(auth(admin))).status,
    404
  );

  // 有房型不可删除
  const withRoom = await request(app)
    .post('/api/admin/stores')
    .set(auth(admin))
    .send({ name: storeName(), address: '上海市测试路 2 号' });
  const room = await api.createRoomType(admin, { storeId: withRoom.body.data.id, cageCount: 1 });
  const blockedByRoom = await request(app)
    .delete(`/api/admin/stores/${withRoom.body.data.id}`)
    .set(auth(admin));
  assert.equal(blockedByRoom.status, 400);
  assert.match(blockedByRoom.body.message, /房型/);

  // 有店员归属不可删除（无房型时才会命中该守卫）
  const withStaff = await request(app)
    .post('/api/admin/stores')
    .set(auth(admin))
    .send({ name: storeName(), address: '上海市测试路 3 号' });
  const staffStoreId = withStaff.body.data.id;
  await db.run("UPDATE users SET store_id = ? WHERE username = 'staff'", [staffStoreId]);
  try {
    const blockedByStaff = await request(app)
      .delete(`/api/admin/stores/${staffStoreId}`)
      .set(auth(admin));
    assert.equal(blockedByStaff.status, 400);
    assert.match(blockedByStaff.body.message, /店员/);
  } finally {
    await db.run("UPDATE users SET store_id = 1 WHERE username = 'staff'");
  }
  await request(app).delete(`/api/admin/stores/${staffStoreId}`).set(auth(admin));

  // 门店列表带房型/店员统计字段
  const list = await request(app).get('/api/admin/stores').set(auth(admin));
  assert.equal(list.status, 200);
  const seeded = list.body.data.find((store) => store.id === 1);
  assert.ok(seeded.room_type_count >= 1);
  assert.equal(seeded.staff_count, 1);
  assert.ok(room.id);
});

test('门店地址必填：新增/清空 400，200 字可保存，201 字拒绝（AC-E-06~08）', async () => {
  const admin = await api.login('admin', 'admin123');

  // 未传与全空格都拒绝，且不落库
  for (const payload of [{}, { address: '   ' }]) {
    const res = await request(app)
      .post('/api/admin/stores')
      .set(auth(admin))
      .send({ name: storeName(), ...payload });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, '请填写门店地址');
  }

  const created = await request(app)
    .post('/api/admin/stores')
    .set(auth(admin))
    .send({ name: storeName(), address: '上海市静安区测试路 1 号' });
  assert.equal(created.status, 200);
  const storeId = created.body.data.id;

  // 编辑时显式清空：400 且原地址保持不变
  const cleared = await request(app)
    .put(`/api/admin/stores/${storeId}`)
    .set(auth(admin))
    .send({ address: '  ' });
  assert.equal(cleared.status, 400);
  assert.equal(cleared.body.message, '请填写门店地址');
  assert.equal((await db.get('SELECT address FROM stores WHERE id = ?', [storeId])).address, '上海市静安区测试路 1 号');

  // 边界：200 字可保存，201 字拒绝
  const address200 = '地'.repeat(200);
  const saved = await request(app)
    .put(`/api/admin/stores/${storeId}`)
    .set(auth(admin))
    .send({ address: address200 });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.address.length, 200);

  const tooLong = await request(app)
    .put(`/api/admin/stores/${storeId}`)
    .set(auth(admin))
    .send({ address: '地'.repeat(201) });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.message, /不能超过 200/);
});

test('空地址门店不出现在公开列表且详情 404（AC-E-09 前台口径）', async () => {
  // 绕过接口直接造历史空地址数据，模拟迁移前遗留
  const info = await db.run(
    "INSERT INTO stores (name, address, status) VALUES (?, '', 'active')",
    [`空地址门店${Date.now()}`]
  );

  const list = await request(app).get('/api/stores');
  assert.equal(list.status, 200);
  assert.ok(!list.body.data.some((store) => store.id === info.insertId), '公开列表不应出现空地址门店');

  const detail = await request(app).get(`/api/stores/${info.insertId}`);
  assert.equal(detail.status, 404);

  const roomTypes = await request(app).get(`/api/stores/${info.insertId}/room-types`);
  assert.equal(roomTypes.status, 404);
});

test('门店存在未来预约时不可停用，返回 conflict_dates（S2S3-D3）', async () => {
  const admin = await api.login('admin', 'admin123');

  const created = await request(app)
    .post('/api/admin/stores')
    .set(auth(admin))
    .send({ name: storeName(), address: '上海市测试路 9 号' });
  assert.equal(created.status, 200);
  const storeId = created.body.data.id;

  const room = await api.createRoomType(admin, { storeId, cageCount: 1, openDays: 30 });
  const user = await api.newUser();
  const pet = await api.createPet(user.token);
  const booking = await api.createBooking(user.token, {
    roomTypeId: room.id,
    petId: pet.id,
    checkIn: today(),
    checkOut: addDays(today(), 12),
  });
  assert.equal(booking.status, 200);

  const blocked = await request(app)
    .put(`/api/admin/stores/${storeId}`)
    .set(auth(admin))
    .send({ status: 'inactive' });
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.message, /未来仍有 12 天预约/);
  assert.match(blocked.body.message, /等 12 天/);
  assert.equal(blocked.body.data.conflict_dates.length, 10, 'conflict_dates 最多 10 个');
  assert.equal(blocked.body.data.conflict_total, 12, 'conflict_total 为未截断的总天数');
  assert.equal(blocked.body.data.conflict_dates[0], today(), '首项为最近占用日');

  // 拦截后门店仍为营业中
  const list = await request(app).get('/api/admin/stores').set(auth(admin));
  assert.equal(list.body.data.find((store) => store.id === storeId).status, 'active');

  // 取消未来预约后可正常停用
  const cancelled = await request(app)
    .post(`/api/boarding/bookings/${booking.body.data.id}/cancel`)
    .set(auth(user.token))
    .send({ reason: '行程有变' });
  assert.equal(cancelled.status, 200);

  const ok = await request(app)
    .put(`/api/admin/stores/${storeId}`)
    .set(auth(admin))
    .send({ status: 'inactive' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.status, 'inactive');
});
