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

// ---------- 笼位冲突文案（与后端 BE-10 / AC-B-25 逐字对齐）----------
// 统一文案：该笼位在 {YYYY-MM-DD} 已被占用，请更换笼位或调整日期
export function cageConflictMessage(dateStr) {
  return `该笼位在 ${formatDate(dateStr)} 已被占用，请更换笼位或调整日期`;
}

// 冲突日期数组 →「12-20、12-21、12-22 等 4 天」，最多列出前 3 个。
// 天数优先取后端的 conflict_total（日期最多只返回 10 条，数组长度可能小于真实占用天数）
export function occupiedDatesText(dates = [], total = 0) {
  const list = [
    ...new Set((Array.isArray(dates) ? dates : []).map((item) => formatDate(item)).filter(Boolean)),
  ].sort();
  if (!list.length) return '';
  const shown = list.slice(0, 3).map((item) => item.slice(5));
  const count = Number.isFinite(total) && total > 0 ? Math.floor(total) : list.length;
  return count > 3 ? `${shown.join('、')} 等 ${count} 天` : shown.join('、');
}

// 停用/删除笼位被 409 拒绝且返回 conflict_dates 时的提示
export function cageOccupiedNotice(dates = [], total = 0) {
  const text = occupiedDatesText(dates, total);
  return text ? `该笼位未来仍有占用：${text}，请先为相关预约换笼或调整日期。` : '';
}

// 409 错误响应中的占用日期（后端 data.conflict_dates，最多 10 项）
export function conflictDatesOf(error) {
  const dates = error?.response?.data?.conflict_dates;
  return Array.isArray(dates) ? dates.filter(Boolean) : [];
}

// 409 错误响应中的占用总天数（后端 data.conflict_total，缺失时为 0 表示回退数组长度）
export function conflictTotalOf(error) {
  const total = Number(error?.response?.data?.conflict_total);
  return Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
}

// ---------- 每日照片日报（B-17）----------
export const DAILY_REPORT_BACKFILL_DAYS = 3;
export const DAILY_REPORT_PHOTO_MAX = 3;
export const DAILY_REPORT_CONTENT_MAX = 500;

export const REPORT_FIELDS = [
  {
    key: 'eating',
    label: '进食',
    options: [
      { value: 'good', label: '正常吃完' },
      { value: 'normal', label: '吃了一半' },
      { value: 'poor', label: '食欲不佳' },
      { value: 'refused', label: '拒食' },
    ],
  },
  {
    key: 'drinking',
    label: '饮水',
    options: [
      { value: 'good', label: '充足' },
      { value: 'normal', label: '正常' },
      { value: 'poor', label: '偏少' },
    ],
  },
  {
    key: 'poop',
    label: '排便',
    options: [
      { value: 'normal', label: '正常' },
      { value: 'soft', label: '偏软' },
      { value: 'hard', label: '偏硬' },
      { value: 'none', label: '未排便' },
    ],
  },
  {
    key: 'spirit',
    label: '精神',
    options: [
      { value: 'good', label: '活泼' },
      { value: 'normal', label: '一般' },
      { value: 'poor', label: '精神不振' },
    ],
  },
];

export function reportFieldLabel(key, value) {
  const field = REPORT_FIELDS.find((item) => item.key === key);
  return field?.options.find((option) => option.value === value)?.label || '';
}

// 可写日报的日期窗口：[今天 - 3, 今天]
export function reportDateBounds(today = todayISO()) {
  return { min: addDays(today, -DAILY_REPORT_BACKFILL_DAYS), max: today };
}

export function isReportDateDisabled(date, today = todayISO()) {
  const iso = toISODate(date);
  const { min, max } = reportDateBounds(today);
  return iso < min || iso > max;
}

export function validateReportDate(iso, today = todayISO()) {
  const { min, max } = reportDateBounds(today);
  if (!iso) return '请选择日报日期';
  if (iso < min || iso > max) {
    return `日报只能补写最近 ${DAILY_REPORT_BACKFILL_DAYS} 天（${min} ~ ${max}）`;
  }
  return '';
}

// 门店离店登记：实际离店日不早于入住日、不晚于今天（Asia/Shanghai）；预约未加载时全部禁用
export function isActualCheckOutDisabled(booking, iso, today = todayISO()) {
  if (!booking?.check_in_date) return true;
  return iso < booking.check_in_date || iso > today;
}

// 提交前的二次校验，返回错误文案（空串表示通过）
export function validateActualCheckOut(booking, date, today = todayISO()) {
  if (!booking?.check_in_date) return '预约信息加载中，暂不能办理离店';
  if (!date) return '请选择实际离店日期';
  if (date < booking.check_in_date) return '实际离店日期不能早于入住日期';
  if (date > today) return '实际离店日期不能晚于今天（Asia/Shanghai）';
  return '';
}
