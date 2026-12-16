// 不变量：门店删除守卫（房型/店员）、门店图片 URL 协议白名单
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth } = api;

let storeSeq = 0;
const storeName = () => `测试门店${Date.now()}${++storeSeq}`;

test('门店图片仅允许 http/https，其他协议与相对路径 400', async () => {
  const admin = await api.login('admin', 'admin123');

  for (const imageUrl of ['javascript:alert(1)', 'data:image/png;base64,AAAA', '/static/a.png']) {
    const res = await request(app)
      .post('/api/admin/stores')
      .set(auth(admin))
      .send({ name: storeName(), image_url: imageUrl });
    assert.equal(res.status, 400, `${imageUrl} 应被拒绝`);
    assert.match(res.body.message, /http\/https/);
  }

  const valid = await request(app)
    .post('/api/admin/stores')
    .set(auth(admin))
    .send({ name: storeName(), image_url: 'https://example.com/store.png' });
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
    .send({ name: storeName() });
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
    .send({ name: storeName() });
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
    .send({ name: storeName() });
  const staffStoreId = withStaff.body.data.id;
  db.prepare("UPDATE users SET store_id = ? WHERE username = 'staff'").run(staffStoreId);
  try {
    const blockedByStaff = await request(app)
      .delete(`/api/admin/stores/${staffStoreId}`)
      .set(auth(admin));
    assert.equal(blockedByStaff.status, 400);
    assert.match(blockedByStaff.body.message, /店员/);
  } finally {
    db.prepare("UPDATE users SET store_id = 1 WHERE username = 'staff'").run();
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
