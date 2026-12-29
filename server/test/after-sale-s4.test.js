// S4 · P-12 售后增强（AC-AS-09~AS-14）
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth } = api;

let productSeq = 0;

async function completedOrder(adminToken, userToken, { price = 50, qty = 1 } = {}) {
  productSeq += 1;
  const product = await api.createProduct(adminToken, {
    name: `S4售后商品${productSeq}${Date.now()}`,
    price,
    stock: 20,
  });
  await api.addToCart(userToken, product.id, qty);
  const orderRes = await api.createOrder(userToken);
  assert.equal(orderRes.status, 200, orderRes.text);
  const order = orderRes.body.data;

  assert.equal((await request(app).post(`/api/orders/${order.id}/pay`).set(auth(userToken))).status, 200);
  assert.equal(
    (
      await request(app)
        .post(`/api/admin/orders/${order.id}/ship`)
        .set(auth(adminToken))
        .send({ carrier: '顺丰', trackingNo: 'SF0000000002' })
    ).status,
    200
  );
  assert.equal(
    (
      await request(app)
        .put(`/api/admin/orders/${order.id}/status`)
        .set(auth(adminToken))
        .send({ status: 'completed' })
    ).status,
    200
  );
  return { orderId: order.id, item: order.items[0] };
}

const applyAfterSale = (token, body) =>
  request(app).post('/api/after-sales').set(auth(token)).send(body);

test('AC-AS-11 仅退款审批通过自动退款并关闭；重复调用不重复退款', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token);

  const applied = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '仅退款自动处理',
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.body.data.status, 'applied');

  const approved = await request(app)
    .post(`/api/admin/after-sales/${applied.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 50 });
  assert.equal(approved.status, 200, approved.text);
  assert.equal(approved.body.data.status, 'closed');
  assert.equal(approved.body.data.refund_cents, 5000);
  assert.ok(approved.body.data.refunded_at);
  assert.ok(approved.body.data.closed_at);

  const again = await request(app)
    .post(`/api/admin/after-sales/${applied.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 50 });
  assert.equal(again.status, 400);

  // 已全额退款：同一订单行重开 400（累计退款口径）
  const reapply = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '全额退款后重开',
  });
  assert.equal(reapply.status, 400);
  assert.match(reapply.body.message, /全额退款/);

  const detail = await request(app)
    .get(`/api/after-sales/${applied.body.data.id}`)
    .set(auth(user.token));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.status, 'closed');
  assert.equal(detail.body.data.status_label, '已关闭');
});

test('AC-AS-09 closed 为终态：已关闭售后再次关闭 400', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token);
  const applied = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '关闭终态',
  });
  await request(app)
    .post(`/api/admin/after-sales/${applied.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 50 });

  const close = await request(app)
    .post(`/api/admin/after-sales/${applied.body.data.id}/close`)
    .set(auth(admin));
  assert.equal(close.status, 400);
  assert.match(close.body.message, /不可关闭/);
});

test('AC-AS-10 退货退款未填单号确认收货 400；填写后确认收货关闭', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token);

  const applied = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'return_refund',
    reason: '质量问题退货',
  });
  assert.equal(applied.status, 200);
  const id = applied.body.data.id;

  const approved = await request(app)
    .post(`/api/admin/after-sales/${id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 40 });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.status, 'approved');

  const missing = await request(app)
    .post(`/api/admin/after-sales/${id}/confirm-receipt`)
    .set(auth(admin));
  assert.equal(missing.status, 400);
  assert.match(missing.body.message, /请先填写退货物流单号/);

  const tracking = await request(app)
    .post(`/api/after-sales/${id}/return-tracking`)
    .set(auth(user.token))
    .send({ carrier: '顺丰', trackingNo: 'SF1234567890' });
  assert.equal(tracking.status, 200, tracking.text);
  assert.equal(tracking.body.data.return_tracking_no, 'SF1234567890');

  const received = await request(app)
    .post(`/api/admin/after-sales/${id}/confirm-receipt`)
    .set(auth(admin));
  assert.equal(received.status, 200, received.text);
  assert.equal(received.body.data.status, 'closed');
  assert.equal(received.body.data.refund_cents, 4000);

  const again = await request(app)
    .post(`/api/admin/after-sales/${id}/confirm-receipt`)
    .set(auth(admin));
  assert.equal(again.status, 400);
});

test('AC-AS-12 退款金额不得超过该行实付，失败后状态仍 applied', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token, { price: 50, qty: 1 });
  const applied = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '超额退款',
  });
  assert.equal(applied.status, 200);

  const tooMuch = await request(app)
    .post(`/api/admin/after-sales/${applied.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 50.01 });
  assert.equal(tooMuch.status, 400);
  assert.match(tooMuch.body.message, /不能超过该行实付/);

  const detail = await request(app)
    .get(`/api/after-sales/${applied.body.data.id}`)
    .set(auth(user.token));
  assert.equal(detail.body.data.status, 'applied');
});

test('AC-AS-13 凭证仅 URL：data:/javascript: 400，1~3 张 https 通过', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();

  for (const evidenceUrls of [
    ['data:image/png;base64,AAAA'],
    ['javascript:alert(1)'],
    ['/relative.png'],
  ]) {
    const order = await completedOrder(admin, user.token);
    const res = await applyAfterSale(user.token, {
      orderItemId: order.item.id,
      type: 'refund_only',
      reason: '非法凭证',
      evidenceUrls,
    });
    assert.equal(res.status, 400, `${evidenceUrls[0]} 应被拒绝`);
    assert.match(res.body.message, /http\/https/);
  }

  const order = await completedOrder(admin, user.token);
  const ok = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '多图凭证',
    evidenceUrls: ['https://example.com/a.png', 'https://example.com/b.png'],
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.data.evidence_urls, [
    'https://example.com/a.png',
    'https://example.com/b.png',
  ]);
});

test('S4-A1 全额退款后重开 400，累计退款字段为行实付', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token, { price: 50, qty: 1 });

  const applied = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '全额退款',
  });
  const approved = await request(app)
    .post(`/api/admin/after-sales/${applied.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 50 });
  assert.equal(approved.status, 200, approved.text);
  assert.equal(approved.body.data.refunded_cents, 5000);
  assert.equal(approved.body.data.refundable_cents, 0);

  const reapply = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '全额退款后再次申请',
  });
  assert.equal(reapply.status, 400);
  assert.match(reapply.body.message, /全额退款/);
});

test('S4-A1 部分退款后重开，审批上限按剩余可退扣减', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token, { price: 50, qty: 1 });

  const first = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '先退 20',
  });
  const closed = await request(app)
    .post(`/api/admin/after-sales/${first.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 20 });
  assert.equal(closed.status, 200);
  assert.equal(closed.body.data.status, 'closed');

  const second = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '剩余 30 重开',
  });
  assert.equal(second.status, 200, second.text);
  assert.equal(second.body.data.refunded_cents, 2000);
  assert.equal(second.body.data.refundable_cents, 3000);

  const tooMuch = await request(app)
    .post(`/api/admin/after-sales/${second.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 30.01 });
  assert.equal(tooMuch.status, 400);
  assert.match(tooMuch.body.message, /剩余可退 ¥30\.00/);
  assert.match(tooMuch.body.message, /已退 ¥20\.00/);

  const final = await request(app)
    .post(`/api/admin/after-sales/${second.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 30 });
  assert.equal(final.status, 200, final.text);
  assert.equal(final.body.data.status, 'closed');
  assert.equal(final.body.data.refunded_cents, 5000);
  assert.equal(final.body.data.refundable_cents, 0);
});

test('S4-A1 并发两次审批累计不超额', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token, { price: 50, qty: 1 });

  const first = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '并发前先退 20',
  });
  const closed = await request(app)
    .post(`/api/admin/after-sales/${first.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 20 });
  assert.equal(closed.status, 200);

  const second = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '并发审批剩余 30',
  });
  assert.equal(second.status, 200);
  const id = second.body.data.id;

  const results = await Promise.all([
    request(app).post(`/api/admin/after-sales/${id}/approve`).set(auth(admin)).send({ refundAmount: 30 }),
    request(app).post(`/api/admin/after-sales/${id}/approve`).set(auth(admin)).send({ refundAmount: 30 }),
  ]);
  const statuses = results.map((res) => res.status).sort((a, b) => a - b);
  assert.equal(statuses[0], 200);
  assert.ok([400, 409].includes(statuses[1]), `第二个审批应被拒绝，实际 ${statuses[1]}`);

  const detail = await request(app)
    .get(`/api/after-sales/${id}`)
    .set(auth(user.token));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.refunded_cents, 5000);
  assert.equal(detail.body.data.refundable_cents, 0);
});

test('AC-AS-14 closed 后重新申请生成新单，历史单保留可查', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token);

  const first = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '首次申请',
  });
  await request(app)
    .post(`/api/admin/after-sales/${first.body.data.id}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 10 });

  const second = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'return_refund',
    reason: '重开申请',
  });
  assert.equal(second.status, 200, second.text);

  const list = await request(app)
    .get('/api/after-sales')
    .query({ pageSize: 50 })
    .set(auth(user.token));
  assert.equal(list.status, 200);
  const ids = list.body.data.list.map((row) => row.id);
  assert.ok(ids.includes(first.body.data.id));
  assert.ok(ids.includes(second.body.data.id));
  const closed = list.body.data.list.find((row) => row.id === first.body.data.id);
  assert.equal(closed.status, 'closed');

  // 新单仍处于活跃状态，历史单不阻塞
  assert.equal(second.body.data.status, 'applied');
});
