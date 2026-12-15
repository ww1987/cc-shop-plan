export const orderStatusMap = {
  pending: { label: '待支付', type: 'warning' },
  paid: { label: '已支付', type: 'primary' },
  shipped: { label: '已发货', type: 'success' },
  completed: { label: '已完成', type: 'info' },
  cancelled: { label: '已取消', type: 'danger' },
};

export function formatPrice(value) {
  return `¥${Number(value || 0).toFixed(2)}`;
}

export function statusLabel(status) {
  return orderStatusMap[status]?.label || status;
}

export function statusType(status) {
  return orderStatusMap[status]?.type || 'info';
}
