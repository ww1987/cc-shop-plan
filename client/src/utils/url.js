// 外部链接安全渲染：仅允许 http/https，阻断 javascript:、data: 等伪协议
export function safeExternalUrl(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch (e) {
    return null;
  }
}

export function isUnsafeExternalUrl(value) {
  const text = String(value || '').trim();
  return Boolean(text) && !safeExternalUrl(text);
}
