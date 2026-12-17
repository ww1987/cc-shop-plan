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
export function normalizeFreightQuote(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const goodsCents = toCents(raw.goods_cents) ?? 0;
  const freightCents = toCents(raw.freight_cents) ?? 0;
  const freeOver = toCents(raw.free_over_cents ?? raw.freeOverCents);
  return {
    goodsCents,
    freightCents,
    totalCents: toCents(raw.total_cents) ?? goodsCents + freightCents,
    freeShipping: raw.free_shipping === true || raw.free_shipping === 1,
    remote: raw.remote === true || raw.remote === 1,
    freeOverCents: freeOver && freeOver > 0 ? freeOver : null,
    ruleName: raw.rule_name || '',
    message: raw.message || '',
  };
}

// 包邮差额：仅在拿到模板门槛（free_over_cents）时可算，缺失返回 null
export function freeShippingGap(quote) {
  if (!quote) return null;
  if (quote.freeShipping) return 0;
  if (!quote.freeOverCents) return null;
  return Math.max(0, quote.freeOverCents - quote.goodsCents);
}

export function freeShippingGapText(quote) {
  const gap = freeShippingGap(quote);
  if (gap === null) return '';
  if (gap === 0) return '已满足包邮条件';
  return `再买 ${formatCents(gap)} 可免运费`;
}

export function remoteSurchargeText(quote) {
  return quote?.remote ? '该省份属偏远地区，运费已含偏远加价' : '';
}
