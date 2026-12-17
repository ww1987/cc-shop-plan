// 售后（P0 切片 4）展示映射与资格判断，与寄养、用品订单状态分开维护
import { addDays, todayISO } from './boarding';
import { formatLocalDate } from './datetime';

export const afterSaleStatusMap = {
  applied: { label: '待处理', tone: 'warn' },
  approved: { label: '已同意', tone: 'info' },
  refunded: { label: '已退款', tone: 'green' },
  rejected: { label: '已拒绝', tone: 'danger' },
  cancelled: { label: '已撤销', tone: 'neutral' },
  // P-12：closed 为终态（退款成功后自动关闭 / 撤销后关闭），关闭后允许重新申请
  closed: { label: '已关闭', tone: 'neutral' },
};

export const AFTER_SALE_TYPES = [
  { value: 'refund_only', label: '仅退款', hint: '未收到货或不需寄回商品' },
  { value: 'return_refund', label: '退货退款', hint: '需要寄回商品后退款' },
];

export const AFTER_SALE_FILTERS = [
  { value: '', label: '全部' },
  { value: 'applied', label: '待处理' },
  { value: 'approved', label: '已同意' },
  { value: 'refunded', label: '已退款' },
  { value: 'closed', label: '已关闭' },
  { value: 'rejected', label: '已拒绝' },
  { value: 'cancelled', label: '已撤销' },
];

// 契约：未关闭的售后（applied/approved/refunded）占用该订单行的申请名额；
// closed 不占用，因此关闭后允许对同一订单行重新申请（唯一键不含 closed）
export const AFTER_SALE_ACTIVE = ['applied', 'approved', 'refunded'];

// 退款口径（Q-13）：运费默认不退，仅整单取消退全部
export const AFTER_SALE_FREIGHT_NOTE = '退款按商品实付金额计算，运费不在退款范围内（整单取消除外）。';

export function afterSaleTypeLabel(type) {
  return AFTER_SALE_TYPES.find((item) => item.value === type)?.label || type;
}

// 行实付（分）= 单价（分）× 数量，与后端同一口径
export function itemAmountCents(item) {
  return Number(item?.unit_price_cents || 0) * Number(item?.quantity || 0);
}

export function afterSaleDeadline(order) {
  if (!order?.completed_at) return null;
  // completed_at 为 UTC，先转本地自然日再 +7 天（与后端 Asia/Shanghai 口径一致）
  const localDate = formatLocalDate(order.completed_at);
  if (!localDate) return null;
  return addDays(localDate, 7);
}

// 申请资格的前端预判：后端仍会做最终校验（400/409）
export function canApplyAfterSale(order, item) {
  if (!order || !item) return { ok: false, reason: '' };
  if (!['paid', 'shipped', 'completed'].includes(order.status)) {
    return {
      ok: false,
      reason: order.status === 'pending' ? '订单支付后可申请售后' : '该订单状态不可申请售后',
    };
  }
  const latest = item.after_sale;
  if (latest && AFTER_SALE_ACTIVE.includes(latest.status)) {
    return { ok: false, reason: '' };
  }
  if (order.status === 'completed') {
    const deadline = afterSaleDeadline(order);
    if (deadline && todayISO() > deadline) {
      return { ok: false, reason: `已超过 ${deadline} 的售后时限` };
    }
  }
  return { ok: true, reason: '' };
}
