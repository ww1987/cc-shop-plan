import { formatCents } from './index';

// 运费口径（P-08 / 契约 v3 §8）：运费按模板计算并落在 orders.freight_cents，
// total_cents = 商品金额 + 运费；退款不退运费（整单取消除外）。
export const FREIGHT_NOTE = '运费按运费模板计算，偏远地区可能加收；售后退款不退运费（整单取消除外）。';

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
