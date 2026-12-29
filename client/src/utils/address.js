// P-08 / FE-14：地址簿纯逻辑，校验口径与契约 v4.1 §4.1（即后端 addresses.js）保持一致
export const PHONE_PATTERN = /^[0-9+\-]{6,20}$/;

// 表单校验：返回第一条错误文案，通过时返回空串；文案与后端 400 响应一致
export function validateAddressForm(form = {}) {
  const receiver = (form.receiver || '').trim();
  const phone = (form.phone || '').trim();
  const province = (form.province || '').trim();
  const city = (form.city || '').trim();
  const district = (form.district || '').trim();
  const detail = (form.detail || '').trim();
  const postalCode = (form.postalCode || '').trim();

  if (!receiver) return '收货人不能为空';
  if (receiver.length > 40) return '收货人不能超过 40 个字符';
  if (!PHONE_PATTERN.test(phone)) return '手机号格式不正确';
  if (province.length > 40) return '省份不能超过 40 个字符';
  if (city.length > 40) return '城市不能超过 40 个字符';
  if (district.length > 40) return '区县不能超过 40 个字符';
  if (!detail) return '详细地址不能为空';
  if (detail.length > 120) return '详细地址不能超过 120 个字符';
  if (postalCode.length > 10) return '邮编不能超过 10 个字符';
  return '';
}

// 下单地址快照口径：province + city + district + detail（契约 v4.1 §4.3）
export function addressFullText(addr = {}) {
  return `${(addr.province || '').trim()}${(addr.city || '').trim()}${(addr.district || '').trim()}${(addr.detail || '').trim()}`;
}

// 订单收件人快照展示：历史订单 / 手填地址订单的字段为空串或 NULL，统一返回空串
export function receiverSnapshotText(order = {}) {
  const name = (order.receiver_name || '').trim();
  const phone = (order.receiver_phone || '').trim();
  if (!name && !phone) return '';
  return [name, phone].filter(Boolean).join(' · ');
}
