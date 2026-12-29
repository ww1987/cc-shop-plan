// 离店评价（B-21）展示与表单校验：仅 completed 可评、一单一评、不可修改（Q-10）

export const REVIEW_CONTENT_MAX = 500;
export const REVIEW_PHOTO_MAX = 3;
export const REVIEW_RATING_MAX = 5;

export const reviewStatusMap = {
  visible: { label: '可见', tone: 'green' },
  hidden: { label: '已隐藏', tone: 'neutral' },
};

// Q-10：仅本人 completed 预约可评价，且每单只有一次机会（提交后不可修改）
export function canReview(booking) {
  return Boolean(booking && booking.status === 'completed' && !booking.review);
}

// 不可评价的原因（空串表示可评价）
export function reviewBlockedReason(booking) {
  if (!booking) return '预约信息加载中';
  if (booking.review) return '该预约已评价，评价提交后不可修改';
  if (booking.status !== 'completed') return '完成寄养后才可评价';
  return '';
}

// 评价表单校验，返回错误文案（空串表示通过）；与后端契约 §9 同口径
export function validateReviewForm({ rating, content, photoUrls }) {
  if (!Number.isInteger(rating) || rating < 1 || rating > REVIEW_RATING_MAX) {
    return '评分必须是 1~5 的整数';
  }
  const text = (content || '').trim();
  if (text.length > REVIEW_CONTENT_MAX) {
    return `评价内容不能超过 ${REVIEW_CONTENT_MAX} 字`;
  }
  const urls = Array.isArray(photoUrls) ? photoUrls.filter((url) => url && url.trim()) : [];
  if (urls.length > REVIEW_PHOTO_MAX) {
    return `照片最多 ${REVIEW_PHOTO_MAX} 张`;
  }
  for (const url of urls) {
    if (!/^https?:\/\//i.test(url.trim())) {
      return '照片地址必须是合法的 http/https 链接';
    }
  }
  return '';
}

// 表单 → 提交载荷：空内容与空照片不下发
export function toReviewPayload({ rating, content, photoUrls }) {
  const text = (content || '').trim();
  const urls = (Array.isArray(photoUrls) ? photoUrls : [])
    .map((url) => (url || '').trim())
    .filter(Boolean);
  return {
    rating,
    ...(text ? { content: text } : {}),
    ...(urls.length ? { photoUrls: urls } : {}),
  };
}

// 门店均分：无评价时展示占位；有则保留 1 位小数
export function ratingAvgText(summary) {
  const raw = summary?.rating_avg;
  if (raw === null || raw === undefined) return '暂无评分';
  const avg = Number(raw);
  if (!Number.isFinite(avg)) return '暂无评分';
  return avg.toFixed(1);
}

export function ratingCountText(summary) {
  const count = Number(summary?.rating_count || 0);
  return count > 0 ? `${count} 条评价` : '暂无评价';
}

// 评价提交失败文案：优先后端 message（409 已评价 / 400 校验）
export function reviewSubmitErrorText(error) {
  return (
    error?.response?.data?.message ||
    (error?.response ? '评价提交失败，请稍后重试' : '网络开小差了，请检查网络后重试')
  );
}
