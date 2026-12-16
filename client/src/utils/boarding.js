// 寄养预约的展示用映射与计算（与用品订单状态分开维护）
export const boardingStatusMap = {
  pending_payment: { label: '待支付', tone: 'warn' },
  confirmed: { label: '已确认', tone: 'info' },
  checked_in: { label: '已入住', tone: 'brand' },
  checked_out: { label: '已离店', tone: 'green' },
  completed: { label: '已完成', tone: 'green' },
  cancelled: { label: '已取消', tone: 'neutral' },
  rejected: { label: '已拒单', tone: 'danger' },
  no_show: { label: '未到店', tone: 'neutral' },
};

export const BOARDING_STEPS = [
  { key: 'pending_payment', label: '待支付' },
  { key: 'confirmed', label: '已确认' },
  { key: 'checked_in', label: '已入住' },
  { key: 'checked_out', label: '已离店' },
  { key: 'completed', label: '已完成' },
];

export const BOARDING_FILTERS = [
  { value: '', label: '全部' },
  { value: 'pending_payment', label: '待支付' },
  { value: 'confirmed', label: '已确认' },
  { value: 'cancelled', label: '已取消' },
];

export const DEPOSIT_RATE = 0.3;

export function boardingStep(status) {
  if (status === 'cancelled' || status === 'rejected' || status === 'no_show') return -1;
  return BOARDING_STEPS.findIndex((step) => step.key === status);
}

export function formatMoney(cents) {
  const value = Number(cents || 0) / 100;
  return `¥${value.toFixed(2)}`;
}

export function formatDate(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-');
  return `${y}-${m}-${d}`;
}

export function weekdayLabel(dateStr) {
  if (!dateStr) return '';
  const date = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()];
}

export function shortDate(dateStr) {
  if (!dateStr) return '';
  const [, m, d] = String(dateStr).slice(0, 10).split('-');
  return `${Number(m)}月${Number(d)}日`;
}

export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr, days) {
  const date = new Date(`${dateStr}T00:00:00`);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

export function nightsBetween(checkIn, checkOut) {
  if (!checkIn || !checkOut) return 0;
  const start = new Date(`${checkIn}T00:00:00`);
  const end = new Date(`${checkOut}T00:00:00`);
  const nights = Math.round((end - start) / 86400000);
  return nights > 0 ? nights : 0;
}

// 逐晚汇总：只统计 [入住日, 离店日) 的晚数
export function stayNights(checkIn, checkOut, dayMap) {
  const nights = [];
  const total = nightsBetween(checkIn, checkOut);
  for (let i = 0; i < total; i += 1) {
    const date = addDays(checkIn, i);
    nights.push(dayMap?.get(date) || { date, price_cents: null, bookable: false, missing: true });
  }
  return nights;
}

export function speciesLabelOf(value) {
  return { dog: '犬', cat: '猫', other: '其他', all: '通用' }[value] || '通用';
}

export function refundTierHint(tier) {
  return (
    {
      full: { label: '全额退款', tone: 'green' },
      half: { label: '退还 50% 定金', tone: 'warn' },
      none: { label: '当日取消不退款', tone: 'danger' },
      unpaid: { label: '未支付，无需退款', tone: 'neutral' },
    }[tier] || { label: '', tone: 'neutral' }
  );
}
