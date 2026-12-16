// 状态文案与色板（前后台共用；寄养状态预置到同一处，避免两套颜色语义）
export const orderStatusMap = {
  pending: { label: '待支付', tone: 'warn' },
  paid: { label: '已支付', tone: 'info' },
  shipped: { label: '已发货', tone: 'brand' },
  completed: { label: '已完成', tone: 'green' },
  cancelled: { label: '已取消', tone: 'neutral' },

  // 寄养预约（P0 切片 2 / 3）
  pending_payment: { label: '待支付', tone: 'warn' },
  confirmed: { label: '已确认', tone: 'info' },
  checked_in: { label: '已入住', tone: 'brand' },
  checked_out: { label: '已离店', tone: 'green' },
  rejected: { label: '已拒单', tone: 'danger' },
  no_show: { label: '未到店', tone: 'neutral' },
};

// 元口径页面（商品/购物车/结算）使用；订单与售后已改整数分，用 formatCents
export function formatPrice(value) {
  return `¥${Number(value || 0).toFixed(2)}`;
}

// 契约 v2：金额统一为整数分（*_cents），展示时在此处折算成元
export function formatCents(cents) {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`;
}

export function statusLabel(status) {
  return orderStatusMap[status]?.label || status;
}

export function statusTone(status) {
  return orderStatusMap[status]?.tone || 'neutral';
}
