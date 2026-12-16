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
  { value: 'checked_in', label: '已入住' },
  { value: 'checked_out', label: '已离店' },
  { value: 'completed', label: '已完成' },
  { value: 'cancelled', label: '已取消' },
  { value: 'rejected', label: '已拒单' },
  { value: 'no_show', label: '未到店' },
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

// ---------- 切片 3：笼位、门店工作台与后台维护 ----------
export const cageStatusMap = {
  active: { label: '可用', tone: 'green' },
  maintenance: { label: '维修', tone: 'warn' },
  inactive: { label: '停用', tone: 'neutral' },
};

export const roomTypeStatusMap = {
  active: { label: '开放', tone: 'green' },
  inactive: { label: '已下架', tone: 'neutral' },
};

// 门店工作台筛选：按聚合口径而非单一状态
export const WORKBENCH_TABS = [
  { value: 'arrivals', label: '今日待入住' },
  { value: 'departures', label: '今日待离店' },
  { value: 'pending', label: '待处理' },
];

export const ADMIN_BOARDING_FILTERS = [
  { value: '', label: '全部' },
  { value: 'pending_payment', label: '待支付' },
  { value: 'confirmed', label: '已确认' },
  { value: 'checked_in', label: '已入住' },
  { value: 'checked_out', label: '待结算' },
  { value: 'completed', label: '已完成' },
  { value: 'cancelled', label: '已取消' },
  { value: 'rejected', label: '已拒单' },
  { value: 'no_show', label: '未到店' },
];

export function todayISO() {
  // 统一按门店所在时区（Asia/Shanghai）计算“今天”，避免浏览器时区不同造成偏差
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const pick = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

// 超期单价：下单快照最后一晚价格，缺失时回退房型日价
export function lastNightPriceCents(booking, fallbackCents = 0) {
  const nightly = booking?.nightly || [];
  return nightly.length ? nightly[nightly.length - 1].price_cents : fallbackCents;
}

// 与后端同一口径：尾款 = 房费 - 定金 + 超期加收
export function settlePreview(booking, actualDate) {
  const roomTotal = Number(booking?.room_total_cents || 0);
  const deposit = Number(booking?.deposit_cents || 0);
  const base = Math.max(0, roomTotal - deposit);
  const overdue = Math.max(0, nightsBetween(booking?.check_out_date, actualDate));
  const surcharge = overdue * lastNightPriceCents(booking, 0);
  return { overdue, surcharge, base, balance: base + surcharge };
}

// 金额兜底：优先分，其次元
export function centsOf(value, centsKey, yuanKey) {
  if (value?.[centsKey] !== undefined && value?.[centsKey] !== null) return Number(value[centsKey]);
  return Math.round(Number(value?.[yuanKey] || 0) * 100);
}

