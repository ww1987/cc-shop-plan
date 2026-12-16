// 不变量：种子幂等（N-04）——管理员删空笼位后重启不会把笼位补回来
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const seed = require('../src/seed');
const api = require('./helpers/api');

const { request, app, auth } = api;

test('删除种子笼位后重新播种不会补回', async () => {
  const admin = await api.login('admin', 'admin123');

  const countCages = async () =>
    (await db.get('SELECT COUNT(*) AS n FROM boarding_cages WHERE room_type_id = 1')).n;
  const before = await countCages();
  assert.ok(before >= 1);

  // 逐个删除该房型的种子笼位（无历史占用才可删除）
  const cages = await api.listCages(admin, 1);
  for (const cage of cages) {
    const res = await request(app)
      .delete(`/api/admin/boarding/cages/${cage.id}`)
      .set(auth(admin));
    assert.equal(res.status, 200);
  }
  assert.equal(await countCages(), 0);

  // 模拟服务重启再次播种
  await seed();
  assert.equal(await countCages(), 0, '重启后不应补回被删除的笼位');
});
