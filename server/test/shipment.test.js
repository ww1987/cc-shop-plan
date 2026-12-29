// AC-O-13~15：发货必填、节点倒序与 50 条上限、越权；BC-06 旧状态接口兼容
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth } = api;

// 建一个已支付订单（pending → paid），返回订单 id
async function createPaidOrder(userToken) {
  const admin = await api.login('admin', 'admin123');
  const product = await api.createProduct(admin, { price: 10, stock: 10 });
  await api.addToCart(userToken, product.id, 1);
  const res = await api.createOrder(userToken);
  assert.equal(res.status, 200, res.text);
  const id = res.body.data.id;
  const pay = await request(app).post(`/api/orders/${id}/pay`).set(auth(userToken));
  assert.equal(pay.status, 200, pay.text);
  return id;
}

// 建一个待支付订单（购物车非空但不支付），返回订单 id
async function createPendingOrder(userToken) {
  const admin = await api.login('admin', 'admin123');
  const product = await api.createProduct(admin, { price: 10, stock: 10 });
  await api.addToCart(userToken, product.id, 1);
  const res = await api.createOrder(userToken);
  assert.equal(res.status, 200, res.text);
  return res.body.data.id;
}

test('AC-O-13 发货成功：置 shipped、写 carrier/tracking_no/shipped_at 与首条节点', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const orderId = await createPaidOrder(user.token);

  const res = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890', eventTime: '2026-01-01 10:00:00', description: '已揽收' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.status, 'shipped');
  assert.equal(res.body.data.carrier, '顺丰');
  assert.equal(res.body.data.tracking_no, 'SF1234567890');
  assert.ok(res.body.data.shipped_at);
  assert.equal(res.body.data.shipment_events.length, 1);
  assert.equal(res.body.data.shipment_events[0].description, '已揽收');

  // 用户订单详情可见物流信息，节点倒序
  const detail = await request(app).get(`/api/orders/${orderId}`).set(auth(user.token));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.carrier, '顺丰');
  assert.equal(detail.body.data.shipment_events.length, 1);
});

test('AC-O-13 发货必填校验：carrier/trackingNo 缺失与运单号格式', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const orderId = await createPaidOrder(user.token);

  const missingCarrier = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ trackingNo: 'SF1234567890' });
  assert.equal(missingCarrier.status, 400);
  assert.match(missingCarrier.body.message, /快递公司/);

  const missingTracking = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰' });
  assert.equal(missingTracking.status, 400);
  assert.match(missingTracking.body.message, /运单号/);

  const tooShort = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF123' });
  assert.equal(tooShort.status, 400);
  assert.match(tooShort.body.message, /6~32 位字母数字/);

  const badChars = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF-123456' });
  assert.equal(badChars.status, 400);
  assert.match(badChars.body.message, /6~32 位字母数字/);

  const tooLongCarrier = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺'.repeat(51), trackingNo: 'SF1234567890' });
  assert.equal(tooLongCarrier.status, 400);
  assert.match(tooLongCarrier.body.message, /50 个字符/);

  // 校验失败不改变订单状态
  const detail = await request(app).get(`/api/orders/${orderId}`).set(auth(user.token));
  assert.equal(detail.body.data.status, 'paid');
});

test('AC-O-13 非 paid 不可发货，重复发货 400', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const pendingId = await createPendingOrder(user.token);

  const shipPending = await request(app)
    .post(`/api/admin/orders/${pendingId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890' });
  assert.equal(shipPending.status, 400);
  assert.match(shipPending.body.message, /当前订单状态不可发货/);

  const paidId = await createPaidOrder(user.token);
  const first = await request(app)
    .post(`/api/admin/orders/${paidId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890' });
  assert.equal(first.status, 200);

  const again = await request(app)
    .post(`/api/admin/orders/${paidId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890' });
  assert.equal(again.status, 400);
  assert.match(again.body.message, /请勿重复发货/);
});

test('AC-O-14 追加节点：eventTime 默认当前、按时间倒序、50 条上限 409', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const orderId = await createPaidOrder(user.token);

  const ship = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890', eventTime: '2026-01-01 10:00:00', description: '已揽收' });
  assert.equal(ship.status, 200);

  // 不传 eventTime 默认当前 UTC
  const add = await request(app)
    .post(`/api/admin/orders/${orderId}/shipment-events`)
    .set(auth(admin))
    .send({ description: '到达上海转运中心' });
  assert.equal(add.status, 200, add.text);
  assert.equal(add.body.data.shipment_events.length, 2);
  assert.ok(add.body.data.shipment_events[0].event_time);

  // 显式早于首条的时间排在最后（event_time DESC, id DESC）
  const older = await request(app)
    .post(`/api/admin/orders/${orderId}/shipment-events`)
    .set(auth(admin))
    .send({ eventTime: '2026-01-01 09:00:00', description: '商家已下单' });
  assert.equal(older.status, 200);
  const events = older.body.data.shipment_events;
  assert.deepEqual(
    events.map((event) => event.description),
    ['到达上海转运中心', '已揽收', '商家已下单']
  );

  // 50 条上限：补满到 50 条后再追加应 409
  const current = events.length;
  for (let index = current; index < 50; index += 1) {
    await db.run(
      'INSERT INTO order_shipment_events (order_id, event_time, description) VALUES (?, UTC_TIMESTAMP(), ?)',
      [orderId, `批量节点${index}`]
    );
  }
  const overflow = await request(app)
    .post(`/api/admin/orders/${orderId}/shipment-events`)
    .set(auth(admin))
    .send({ description: '超出上限' });
  assert.equal(overflow.status, 409);
  assert.match(overflow.body.message, /物流节点已达上限 50 条/);
});

test('AC-O-14 追加节点校验：仅 shipped/completed、描述必填且 ≤200 字', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const pendingId = await createPendingOrder(user.token);

  const onPending = await request(app)
    .post(`/api/admin/orders/${pendingId}/shipment-events`)
    .set(auth(admin))
    .send({ description: '尚未发货' });
  assert.equal(onPending.status, 400);
  assert.match(onPending.body.message, /当前订单状态不可追加物流节点/);

  const paidId = await createPaidOrder(user.token);
  const empty = await request(app)
    .post(`/api/admin/orders/${paidId}/shipment-events`)
    .set(auth(admin))
    .send({ description: '   ' });
  assert.equal(empty.status, 400);
  assert.match(empty.body.message, /节点描述不能为空/);

  const tooLong = await request(app)
    .post(`/api/admin/orders/${paidId}/shipment-events`)
    .set(auth(admin))
    .send({ description: '长'.repeat(201) });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.message, /200 个字符/);

  const badTime = await request(app)
    .post(`/api/admin/orders/${paidId}/shipment-events`)
    .set(auth(admin))
    .send({ eventTime: '2026/01/01 10:00', description: '时间格式错误' });
  assert.equal(badTime.status, 400);
  assert.match(badTime.body.message, /节点时间格式/);
});

test('AC-O-15 越权：用户只能查看本人订单物流，跨用户 404', async () => {
  const owner = await api.newUser();
  const other = await api.newUser();
  const orderId = await createPaidOrder(owner.token);

  const res = await request(app).get(`/api/orders/${orderId}`).set(auth(other.token));
  assert.equal(res.status, 404);
});

test('BC-06 旧状态接口流转 shipped 必须带 carrier 与 trackingNo', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const orderId = await createPaidOrder(user.token);

  const missing = await request(app)
    .put(`/api/admin/orders/${orderId}/status`)
    .set(auth(admin))
    .send({ status: 'shipped' });
  assert.equal(missing.status, 400);
  assert.match(missing.body.message, /请使用发货接口并填写运单号/);

  const missingCarrierOnly = await request(app)
    .put(`/api/admin/orders/${orderId}/status`)
    .set(auth(admin))
    .send({ status: 'shipped', carrier: '顺丰' });
  assert.equal(missingCarrierOnly.status, 400);
  assert.match(missingCarrierOnly.body.message, /请使用发货接口并填写运单号/);

  // 补齐字段后旧接口同样生效
  const ok = await request(app)
    .put(`/api/admin/orders/${orderId}/status`)
    .set(auth(admin))
    .send({ status: 'shipped', carrier: '中通', trackingNo: 'ZT0001112223' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.data.status, 'shipped');
  assert.equal(ok.body.data.carrier, '中通');
  assert.equal(ok.body.data.tracking_no, 'ZT0001112223');
  assert.ok(ok.body.data.shipped_at);

  // 其它状态流转不受影响：shipped → completed
  const complete = await request(app)
    .put(`/api/admin/orders/${orderId}/status`)
    .set(auth(admin))
    .send({ status: 'completed' });
  assert.equal(complete.status, 200);
  assert.equal(complete.body.data.status, 'completed');
});

test('DEF-03 非法 eventTime 返回 400：拒绝 2 月 31 日等不存在的时间', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const orderId = await createPaidOrder(user.token);

  // 发货携带非法时间：同样 400，且订单状态不被改变
  const shipBad = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890', eventTime: '2026-02-31 10:00:00', description: '已揽收' });
  assert.equal(shipBad.status, 400);
  assert.match(shipBad.body.message, /真实存在/);
  const detail = await request(app).get(`/api/orders/${orderId}`).set(auth(user.token));
  assert.equal(detail.body.data.status, 'paid');

  const ship = await request(app)
    .post(`/api/admin/orders/${orderId}/ship`)
    .set(auth(admin))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890', eventTime: '2026-02-28 10:00:00', description: '已揽收' });
  assert.equal(ship.status, 200, ship.text);

  // 追加节点：月份、日期、时分秒非法均 400
  const post = (eventTime) =>
    request(app)
      .post(`/api/admin/orders/${orderId}/shipment-events`)
      .set(auth(admin))
      .send({ eventTime, description: '到达转运中心' });

  const badMonth = await post('2026-13-01 10:00:00');
  assert.equal(badMonth.status, 400);
  assert.match(badMonth.body.message, /真实存在/);

  const badDay = await post('2026-04-31 10:00:00');
  assert.equal(badDay.status, 400);
  assert.match(badDay.body.message, /真实存在/);

  const badSecond = await post('2026-03-01 10:00:60');
  assert.equal(badSecond.status, 400);
  assert.match(badSecond.body.message, /真实存在/);

  const badHour = await post('2026-03-01 24:00:00');
  assert.equal(badHour.status, 400);
  assert.match(badHour.body.message, /真实存在/);

  // 合法时间不受影响
  const ok = await post('2026-02-28 08:00:00');
  assert.equal(ok.status, 200, ok.text);
});
