// 后端时间统一以 UTC 字符串返回（如 "2026-12-16 03:37:41"），
// 前端展示与比较都必须先按 UTC 解析，再转本地时区，避免上海时区早 8 小时。
const pad = (n) => String(n).padStart(2, '0');

export function parseUtc(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const text = String(value).trim();
  if (!text) return null;
  // 已带时区标记的 ISO 字符串交给原生解析
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(text)) {
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const matched = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!matched) return null;
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = matched;
  const date = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

// 本地时间：YYYY-MM-DD HH:mm（可选秒）
export function formatDateTime(value, { seconds = false, fallback = '—' } = {}) {
  const date = parseUtc(value);
  if (!date) return fallback;
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
  return seconds ? `${base}:${pad(date.getSeconds())}` : base;
}

// 紧凑展示：MM-DD HH:mm
export function formatMonthDayTime(value, fallback = '—') {
  const date = parseUtc(value);
  if (!date) return fallback;
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`;
}

// 本地日期：YYYY-MM-DD（用于自然日口径，如售后 7 天时限）
export function formatLocalDate(value, fallback = '') {
  const date = parseUtc(value);
  if (!date) return fallback;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
