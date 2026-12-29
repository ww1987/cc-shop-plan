// 不变量：售后 7 天时限、同订单行重复申请拦截、凭证 URL 协议白名单、审批金额与状态机
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth, today, addDays } = api;

// T-08：完成时间用固定日期写入，避免「今天」冻结与数据库取时跨午夜错位
const completedAt = (daysAgo) => `${addDays(today(), -daysAgo)} 04:00:00`;

let productSeq = 0;

/** 造一笔已完成订单，返回订单行与订单号 */
async function completedOrder(adminToken, userToken, { price = 50, qty = 1 } = {}) {
  productSeq += 1;
  const product = await api.createProduct(adminToken, {
    name: `售后测试商品${productSeq}`,
    price,
    stock: 20,
  });
  await api.addToCart(userToken, product.id, qty);
  const orderRes = await api.createOrder(userToken);
  assert.equal(orderRes.status, 200);
  const order = orderRes.body.data;

  assert.equal((await request(app).post(`/api/orders/${order.id}/pay`).set(auth(userToken))).status, 200);
  assert.equal(
    (
      await request(app)
        .post(`/api/admin/orders/${order.id}/ship`)
        .set(auth(adminToken))
        .send({ carrier: '顺丰', trackingNo: 'SF0000000001' })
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

test('售后 7 天窗口：完成当日可申请，第 7 天可申请，第 8 天拒绝', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();

  const current = await completedOrder(admin, user.token);
  const applied = await applyAfterSale(user.token, {
    orderItemId: current.item.id,
    type: 'refund_only',
    reason: '商品与描述不符',
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.body.data.status, 'applied');

  const duplicate = await applyAfterSale(user.token, {
    orderItemId: current.item.id,
    type: 'return_refund',
    reason: '重复申请',
  });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message, /处理中/);

  const boundary = await completedOrder(admin, user.token);
  await db.run('UPDATE orders SET completed_at = ? WHERE id = ?', [completedAt(7), boundary.orderId]);
  assert.equal(
    (
      await applyAfterSale(user.token, {
        orderItemId: boundary.item.id,
        type: 'refund_only',
        reason: '第 7 天申请',
      })
    ).status,
    200
  );

  const expired = await completedOrder(admin, user.token);
  await db.run('UPDATE orders SET completed_at = ? WHERE id = ?', [completedAt(8), expired.orderId]);
  const tooLate = await applyAfterSale(user.token, {
    orderItemId: expired.item.id,
    type: 'refund_only',
    reason: '第 8 天申请',
  });
  assert.equal(tooLate.status, 400);
  assert.match(tooLate.body.message, /7 天售后时限/);

  const missingCompletedAt = await completedOrder(admin, user.token);
  await db.run('UPDATE orders SET completed_at = NULL WHERE id = ?', [missingCompletedAt.orderId]);
  const missing = await applyAfterSale(user.token, {
    orderItemId: missingCompletedAt.item.id,
    type: 'refund_only',
    reason: '完成时间缺失',
  });
  assert.equal(missing.status, 400);
  assert.match(missing.body.message, /完成时间缺失/);
});

test('未支付订单不可申请售后', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const product = await api.createProduct(admin, { name: '未支付售后商品', price: 30, stock: 5 });
  await api.addToCart(user.token, product.id, 1);
  const order = (await api.createOrder(user.token)).body.data;

  const res = await applyAfterSale(user.token, {
    orderItemId: order.items[0].id,
    type: 'refund_only',
    reason: '未支付',
  });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /状态不可申请售后/);
});

test('凭证地址仅允许 http/https：javascript/data/相对路径 400，https 通过', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();

  for (const evidenceUrl of [
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    '/evidence.png',
    'ftp://example.com/a.png',
  ]) {
    const order = await completedOrder(admin, user.token);
    const res = await applyAfterSale(user.token, {
      orderItemId: order.item.id,
      type: 'refund_only',
      reason: '凭证协议校验',
      evidenceUrl,
    });
    assert.equal(res.status, 400, `${evidenceUrl} 应被拒绝`);
    assert.match(res.body.message, /http\/https/);
  }

  const valid = await completedOrder(admin, user.token);
  const ok = await applyAfterSale(user.token, {
    orderItemId: valid.item.id,
    type: 'refund_only',
    reason: '凭证协议校验',
    evidenceUrl: 'https://example.com/evidence.png',
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.evidence_url, 'https://example.com/evidence.png');
});

test('审批退款金额不得超过订单行实付，审批人落库，状态机不可跳步', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token, { price: 50, qty: 2 });

  const applied = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'return_refund',
    reason: '质量问题',
  });
  assert.equal(applied.status, 200);
  const afterSaleId = applied.body.data.id;
  assert.equal(applied.body.data.item_amount_cents, 10000);

  const tooMuch = await request(app)
    .post(`/api/admin/after-sales/${afterSaleId}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 101 });
  assert.equal(tooMuch.status, 400);
  assert.match(tooMuch.body.message, /不能超过该行实付/);

  const zero = await request(app)
    .post(`/api/admin/after-sales/${afterSaleId}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 0 });
  assert.equal(zero.status, 400);

  // S1-D4：金额类字段超过两位小数文案为「金额…」，不再复用「价格…」
  const tooPrecise = await request(app)
    .post(`/api/admin/after-sales/${afterSaleId}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 10.005 });
  assert.equal(tooPrecise.status, 400);
  assert.match(tooPrecise.body.message, /金额最多两位小数且不能为负/);

  // 未审批不可直接退款
  assert.equal(
    (await request(app).post(`/api/admin/after-sales/${afterSaleId}/refund`).set(auth(admin))).status,
    400
  );

  const approved = await request(app)
    .post(`/api/admin/after-sales/${afterSaleId}/approve`)
    .set(auth(admin))
    .send({ refundAmount: 30 });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.data.status, 'approved');
  assert.equal(approved.body.data.approver_name, 'admin');

  assert.equal(
    (
      await request(app)
        .post(`/api/admin/after-sales/${afterSaleId}/approve`)
        .set(auth(admin))
        .send({ refundAmount: 30 })
    ).status,
    400
  );
  // 已审批不可拒绝
  assert.equal(
    (
      await request(app)
        .post(`/api/admin/after-sales/${afterSaleId}/reject`)
        .set(auth(admin))
        .send({ reason: '驳回' })
    ).status,
    400
  );

  const refunded = await request(app)
    .post(`/api/admin/after-sales/${afterSaleId}/refund`)
    .set(auth(admin));
  assert.equal(refunded.status, 200);
  assert.equal(refunded.body.data.status, 'refunded');
  assert.equal(refunded.body.data.refund_cents, 3000);

  assert.equal(
    (await request(app).post(`/api/admin/after-sales/${afterSaleId}/refund`).set(auth(admin))).status,
    400
  );
  // 已退款的订单行视为未关闭，仍不可重复申请
  const duplicate = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '重复申请',
  });
  assert.equal(duplicate.status, 409);

  const list = await request(app)
    .get('/api/admin/after-sales')
    .query({ status: 'refunded' })
    .set(auth(admin));
  assert.equal(list.status, 200);
  assert.ok(list.body.data.list.some((row) => row.id === afterSaleId));
});

test('撤销申请后可以重新申请', async () => {
  const admin = await api.login('admin', 'admin123');
  const user = await api.newUser();
  const order = await completedOrder(admin, user.token);

  const first = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '先申请',
  });
  assert.equal(first.status, 200);

  const cancelled = await request(app)
    .post(`/api/after-sales/${first.body.data.id}/cancel`)
    .set(auth(user.token));
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'cancelled');

  const again = await applyAfterSale(user.token, {
    orderItemId: order.item.id,
    type: 'refund_only',
    reason: '重新申请',
  });
  assert.equal(again.status, 200);

  // 待处理的申请不可被再次撤销两次
  assert.equal(
    (await request(app).post(`/api/after-sales/${first.body.data.id}/cancel`).set(auth(user.token)))
      .status,
    400
  );
});
