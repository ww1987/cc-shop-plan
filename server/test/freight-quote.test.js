// S4 补充 · P-08 运费实时报价（GET /api/freight/quote）
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/env');
const api = require('./helpers/api');

const { request, app, auth } = api;

const quote = (query) => request(app).get('/api/freight/quote').query(query);

async function createTemplate(adminToken, body) {
  const res = await request(app)
    .post('/api/admin/freight-templates')
    .set(auth(adminToken))
    .send(body);
  assert.equal(res.status, 200, res.text);
  return res.body.data;
}

test('无启用模板时返回 0 运费并给出说明', async () => {
  const res = await quote({ province: '上海', goodsCents: 10000 });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.goods_cents, 10000);
  assert.equal(res.body.data.freight_cents, 0);
  assert.equal(res.body.data.total_cents, 10000);
  assert.equal(res.body.data.free_shipping, true);
  assert.equal(res.body.data.remote, false);
  assert.equal(res.body.data.rule_name, null);
  assert.equal(res.body.data.free_over_cents, null);
  assert.equal(res.body.data.free_shipping_gap_cents, null);
  assert.match(res.body.data.message, /未配置/);
});

test('按件计费报价：首件 8 元 + 续件 3 元，3 件 14 元', async () => {
  const admin = await api.login('admin', 'admin123');
  const template = await createTemplate(admin, {
    name: '报价按件模板',
    calcType: 'by_piece',
    firstUnit: 1,
    additionalStep: 1,
    firstUnitPrice: 8,
    additionalUnitPrice: 3,
    isDefault: true,
    remoteRegions: [{ province: '新疆', surchargeCents: 800 }],
  });

  const res = await quote({ province: '上海', goodsCents: 3000, count: 3 });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.freight_cents, 1400);
  assert.equal(res.body.data.total_cents, 4400);
  assert.equal(res.body.data.free_shipping, false);
  assert.equal(res.body.data.remote, false);
  assert.equal(res.body.data.rule_name, template.name);
  assert.equal(res.body.data.free_over_cents, null);
  assert.equal(res.body.data.free_shipping_gap_cents, null);

  // 未传 count 视为无商品，不收首件运费
  const empty = await quote({ province: '上海', goodsCents: 0 });
  assert.equal(empty.body.data.freight_cents, 0);
  assert.equal(empty.body.data.total_cents, 0);
});

test('偏远区域加价：命中区域时叠加 surcharge_cents', async () => {
  const res = await quote({ province: '新疆', goodsCents: 1000, count: 1 });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.freight_cents, 1600);
  assert.equal(res.body.data.remote, true);
  assert.equal(res.body.data.total_cents, 2600);
});

test('按重量计费报价：首重 1kg 10 元 + 续重 0.5kg 4 元，1.5kg 14 元', async () => {
  const admin = await api.login('admin', 'admin123');
  const list = await request(app).get('/api/admin/freight-templates').set(auth(admin));
  assert.equal(list.status, 200);
  const templateId = list.body.data[0].id;

  const updated = await request(app)
    .put(`/api/admin/freight-templates/${templateId}`)
    .set(auth(admin))
    .send({
      calcType: 'by_weight',
      firstUnit: 1,
      additionalStep: 0.5,
      firstUnitPrice: 10,
      additionalUnitPrice: 4,
    });
  assert.equal(updated.status, 200, updated.text);

  const res = await quote({ province: '上海', goodsCents: 3000, weightGram: 1500 });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.data.freight_cents, 1400);
  assert.equal(res.body.data.total_cents, 4400);
});

test('满额包邮临界：等于阈值包邮，低一分收运费', async () => {
  const admin = await api.login('admin', 'admin123');
  const list = await request(app).get('/api/admin/freight-templates').set(auth(admin));
  const templateId = list.body.data[0].id;

  const updated = await request(app)
    .put(`/api/admin/freight-templates/${templateId}`)
    .set(auth(admin))
    .send({ calcType: 'free_over', freeOverAmount: 99, firstUnitPrice: 8 });
  assert.equal(updated.status, 200, updated.text);

  const atThreshold = await quote({ province: '上海', goodsCents: 9900 });
  assert.equal(atThreshold.status, 200, atThreshold.text);
  assert.equal(atThreshold.body.data.freight_cents, 0);
  assert.equal(atThreshold.body.data.total_cents, 9900);
  assert.equal(atThreshold.body.data.free_shipping, true);
  assert.match(atThreshold.body.data.message, /满额包邮/);

  const below = await quote({ province: '上海', goodsCents: 9899 });
  assert.equal(below.status, 200, below.text);
  assert.equal(below.body.data.freight_cents, 800);
  assert.equal(below.body.data.total_cents, 10699);
  assert.equal(below.body.data.free_shipping, false);
});

test('包邮门槛与差额：未达标计算差额，已包邮为 0，无门槛为 null', async () => {
  const admin = await api.login('admin', 'admin123');
  const list = await request(app).get('/api/admin/freight-templates').set(auth(admin));
  const templateId = list.body.data[0].id;

  // 差额计算：门槛 99 元，商品 50 元 → 差 49 元
  const below = await quote({ province: '上海', goodsCents: 5000 });
  assert.equal(below.status, 200, below.text);
  assert.equal(below.body.data.free_over_cents, 9900);
  assert.equal(below.body.data.free_shipping_gap_cents, 4900);
  assert.equal(below.body.data.free_shipping, false);

  // 已包邮：差额为 0
  const reached = await quote({ province: '上海', goodsCents: 9900 });
  assert.equal(reached.status, 200, reached.text);
  assert.equal(reached.body.data.free_over_cents, 9900);
  assert.equal(reached.body.data.free_shipping_gap_cents, 0);
  assert.equal(reached.body.data.free_shipping, true);

  // 非包邮模板无门槛：两个字段均为 null
  const updated = await request(app)
    .put(`/api/admin/freight-templates/${templateId}`)
    .set(auth(admin))
    .send({ calcType: 'by_piece' });
  assert.equal(updated.status, 200, updated.text);
  const piece = await quote({ province: '上海', goodsCents: 5000, count: 1 });
  assert.equal(piece.status, 200, piece.text);
  assert.equal(piece.body.data.free_over_cents, null);
  assert.equal(piece.body.data.free_shipping_gap_cents, null);
});

test('入参校验：goodsCents 必填且非负整数，count/weightGram 非负整数', async () => {
  const missing = await quote({ province: '上海' });
  assert.equal(missing.status, 400);
  assert.match(missing.body.message, /goodsCents/);

  const negative = await quote({ province: '上海', goodsCents: -1 });
  assert.equal(negative.status, 400);

  const badCount = await quote({ province: '上海', goodsCents: 1000, count: 1.5 });
  assert.equal(badCount.status, 400);
  assert.match(badCount.body.message, /count/);

  const badWeight = await quote({ province: '上海', goodsCents: 1000, weightGram: 'abc' });
  assert.equal(badWeight.status, 400);
  assert.match(badWeight.body.message, /weightGram/);
});
