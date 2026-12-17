// 站内通知（B-16 预约三类事件 / B-18 疫苗提醒 / P-11 低库存）展示映射与跳转
export const notificationTypeMap = {
  // 契约 v3 §4.1
  booking_confirmed: { label: '预约已确认', tone: 'info' },
  booking_checked_in: { label: '已入住', tone: 'brand' },
  booking_checked_out: { label: '已离店', tone: 'green' },
  booking_cancelled: { label: '预约已取消', tone: 'neutral' },
  booking_rejected: { label: '预约已拒单', tone: 'danger' },
  vaccine_expiring: { label: '疫苗提醒', tone: 'warn' },
  after_sale_update: { label: '售后进度', tone: 'info' },
  low_stock_digest: { label: '库存预警', tone: 'warn' },
  // 兼容可能出现的用品订单通知类型
  order_paid: { label: '订单已支付', tone: 'info' },
  order_shipped: { label: '订单已发货', tone: 'brand' },
  order_completed: { label: '订单已完成', tone: 'green' },
};

export function notificationType(type) {
  return notificationTypeMap[type] || { label: '通知', tone: 'neutral' };
}

// ref_type → 跳转地址；无有效引用时回到对应列表，避免死链
export function notificationTarget(notification) {
  const id = notification?.ref_id;
  switch (notification?.ref_type) {
    case 'boarding_booking':
      return id ? `/boarding/bookings/${id}` : '/boarding/bookings';
    case 'order':
      return id ? `/orders/${id}` : '/orders';
    case 'after_sale':
      return id ? `/after-sales/${id}` : '/after-sales';
    case 'pet':
      return '/pets';
    case 'product':
      return '/admin/products';
    default:
      return '';
  }
}

// 后端可能返回数字或 { unread }/{ count }，统一成整数
export function unreadCountOf(payload) {
  if (typeof payload === 'number') return Math.max(0, payload);
  const value = payload?.unread ?? payload?.count ?? payload?.unread_count ?? 0;
  const count = Number(value);
  return Number.isFinite(count) ? Math.max(0, count) : 0;
}

// 角标最多显示 99+
export function unreadBadge(count) {
  return count > 99 ? '99+' : String(count);
}
