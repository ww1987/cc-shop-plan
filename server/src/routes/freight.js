const { createRouter } = require('../middleware/asyncRoute');
const { HttpError } = require('../services/order');
const F = require('../services/freight');

const router = createRouter();

function parseNonNegativeInteger(value, field, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `${field}不能为空`);
    return 0;
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 1000000000) {
    throw new HttpError(400, `${field}必须是不小于 0 的整数`);
  }
  return number;
}

// P-08：前端购物车/结算的实时运费报价（只读）
router.get('/quote', async (req, res) => {
  const province = typeof req.query.province === 'string' ? req.query.province.trim() : '';
  if (province.length > 40) throw new HttpError(400, 'province 不能超过 40 个字符');

  const goodsCents = parseNonNegativeInteger(req.query.goodsCents, 'goodsCents', { required: true });
  const count = parseNonNegativeInteger(req.query.count, 'count');
  const weightGram = parseNonNegativeInteger(req.query.weightGram, 'weightGram');

  const template = await F.getActiveTemplate();
  if (!template) {
    return res.json({
      code: 0,
      data: {
        goods_cents: goodsCents,
        freight_cents: 0,
        total_cents: goodsCents,
        free_shipping: true,
        remote: false,
        rule_name: null,
        free_over_cents: null,
        free_shipping_gap_cents: null,
        message: '未配置启用的运费模板，当前按免运费处理',
      },
    });
  }

  const freightCents = F.computeFreightCents(template, {
    goodsCents,
    pieceCount: count,
    weightGrams: weightGram,
    province,
  });
  const remote = (template.regions || []).some((region) => region.province === province);
  const freeShipping = freightCents === 0;
  // 仅满额包邮模板且有门槛时返回门槛与差额；其余模板为 null
  const hasFreeOver = template.calc_type === 'free_over' && template.free_over_cents > 0;
  const freeOverCents = hasFreeOver ? template.free_over_cents : null;
  const freeShippingGapCents = hasFreeOver ? Math.max(0, template.free_over_cents - goodsCents) : null;
  let message = null;
  if (freeShipping && template.calc_type === 'free_over') {
    message = '已满足满额包邮条件';
  }

  res.json({
    code: 0,
    data: {
      goods_cents: goodsCents,
      freight_cents: freightCents,
      total_cents: goodsCents + freightCents,
      free_shipping: freeShipping,
      remote,
      rule_name: template.name,
      free_over_cents: freeOverCents,
      free_shipping_gap_cents: freeShippingGapCents,
      message,
    },
  });
});

module.exports = router;
