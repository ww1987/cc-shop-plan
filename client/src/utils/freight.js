import { formatCents } from './index';

// 运费口径（P-08 / 契约 v3 §8）：运费按模板计算并落在 orders.freight_cents，
// total_cents = 商品金额 + 运费；退款不退运费（整单取消除外）。
export const FREIGHT_NOTE = '运费按运费模板计算，偏远地区可能加收；售后退款不退运费（整单取消除外）。';

// 收货省份在购物车与结算页共用，避免重复输入
const PROVINCE_KEY = 'cc-shop-province';

export function readProvince() {
  try {
    return localStorage.getItem(PROVINCE_KEY) || '';
  } catch (e) {
    return '';
  }
}

export function saveProvince(province) {
  try {
    localStorage.setItem(PROVINCE_KEY, province || '');
  } catch (e) {
    // 隐私模式下忽略
  }
}

// 订单金额拆分：goods_cents 为 v3 新增字段，缺失时用 total - freight 回退
export function orderFreight(order) {
  const freight = Number(order?.freight_cents || 0);
  const total = Number(order?.total_cents || 0);
  const rawGoods = order?.goods_cents;
  const goods =
    rawGoods === undefined || rawGoods === null
      ? Math.max(0, total - freight)
      : Number(rawGoods);
  return { goodsCents: goods, freightCents: freight, totalCents: total };
}

// 运费展示：0 元展示免运费，避免结算页出现 ¥0.00 的歧义
export function freightText(order) {
  return orderFreight(order).freightCents > 0 ? formatCents(orderFreight(order).freightCents) : '免运费';
}

function toCents(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

// 报价出参归一（契约 v3 §8.4）；字段缺失时按商品金额兜底，避免页面出现 NaN
// options.weightGram 用于判断是否真的带了重量（按重量模板缺重量时运费会被算成 0）
export function normalizeFreightQuote(raw, { weightGram } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const goodsCents = toCents(raw.goods_cents) ?? 0;
  const freightCents = toCents(raw.freight_cents) ?? 0;
  const freeOver = toCents(raw.free_over_cents ?? raw.freeOverCents);
  const ruleName = raw.rule_name || '';
  return {
    goodsCents,
    freightCents,
    totalCents: toCents(raw.total_cents) ?? goodsCents + freightCents,
    freeShipping: raw.free_shipping === true || raw.free_shipping === 1,
    remote: raw.remote === true || raw.remote === 1,
    freeOverCents: freeOver && freeOver > 0 ? freeOver : null,
    ruleName,
    message: raw.message || '',
    // 按重量模板：rule_name 含「重量」或 weight；未带重量时后端按 0kg 计费
    byWeight: Boolean(ruleName) && /重量|weight/i.test(ruleName),
    weightProvided: Number(weightGram) > 0,
  };
}

// 是否已达成满额包邮（运费可能因偏远加价而不为 0）
export function isFreeOverMet(quote) {
  if (!quote) return false;
  if (quote.freeOverCents) return quote.goodsCents >= quote.freeOverCents;
  if (quote.freightCents === 0) return quote.freeShipping;
  return String(quote.message || '').includes('包邮');
}

// D-1：模板本身包邮（无满额门槛）与「满额包邮达成」是两种口径，需区分展示
export function isTemplateFreeShipping(quote) {
  if (!quote) return false;
  return !quote.freeOverCents && quote.freeShipping;
}

// 包邮差额：仅在拿到模板门槛（free_over_cents）时可算；
// 模板本身包邮或缺少门槛时没有「差额」概念，返回 null（不再按 0 处理）
export function freeShippingGap(quote) {
  if (!quote || !quote.freeOverCents) return null;
  return Math.max(0, quote.freeOverCents - quote.goodsCents);
}

// G-5：包邮达成但偏远加价使运费 > 0 时，不再提示「已满足包邮条件」，只留偏远加价说明
// D-1：模板本身包邮时只是「模板包邮」，不应显示「已满足包邮条件」，仅保留运费/缺重量等提示行
export function freeShippingGapText(quote) {
  if (!quote) return '';
  if (isTemplateFreeShipping(quote)) return '';
  if (isFreeOverMet(quote) && quote.remote && quote.freightCents > 0) return '';
  const gap = freeShippingGap(quote);
  if (gap === null) return '';
  if (gap === 0) return '已满足包邮条件';
  return `再买 ${formatCents(gap)} 可免运费`;
}

export function remoteSurchargeText(quote) {
  if (!quote?.remote) return '';
  // 包邮已达成时运费只含偏远加价，直接说明金额，避免与「包邮」口径打架
  if (isFreeOverMet(quote) && quote.freightCents > 0) {
    return `偏远地区加价 ${formatCents(quote.freightCents)}（运费仅含偏远加价）`;
  }
  return quote.freightCents > 0
    ? '该省份属偏远地区，运费已含偏远加价'
    : '该省份属偏远地区，本单免运费';
}

// G-6：按重量模板未提供重量（或商品重量为 0）时，后端按 0kg 计费，需明确提示
export function weightMissingText(quote) {
  if (!quote?.byWeight || quote.weightProvided) return '';
  return '未填写重量，运费按 0 计；补全商品重量后按模板重新计算';
}
