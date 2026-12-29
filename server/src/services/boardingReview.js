const db = require('../db');
const { HttpError } = require('./order');

// B-21 口径（契约 §9）：仅本人 completed 预约可评价、一单一评、不可修改（Q-10）；照片 0~3 张
const MAX_RATING = 5;
const MAX_CONTENT_LENGTH = 500;
const MAX_PHOTOS = 3;

function normalizeRating(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_RATING) {
    throw new HttpError(400, '评分必须是 1~5 的整数');
  }
  return value;
}

function normalizeContent(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new HttpError(400, '评价内容必须是字符串');
  const content = value.trim();
  if (content.length > MAX_CONTENT_LENGTH) {
    throw new HttpError(400, `评价内容不能超过 ${MAX_CONTENT_LENGTH} 字`);
  }
  return content;
}

function normalizePhotoUrls(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, '照片地址必须是数组');
  if (value.length > MAX_PHOTOS) throw new HttpError(400, `照片最多 ${MAX_PHOTOS} 张`);
  return value.map((url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) {
      throw new HttpError(400, '照片地址必须是合法的 http/https 链接');
    }
    return url.trim();
  });
}

function parsePhotoUrls(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

// DEF-05：用户侧响应白名单——hidden_reason 仅管理端序列化时返回
function serializeReview(review, { includeHiddenReason = false } = {}) {
  const data = {
    id: review.id,
    booking_id: review.booking_id,
    user_id: review.user_id,
    store_id: review.store_id,
    rating: review.rating,
    content: review.content,
    photo_urls: parsePhotoUrls(review.photo_urls),
    status: review.status,
    created_at: review.created_at,
  };
  if (includeHiddenReason) {
    data.hidden_reason = review.hidden_reason ?? null;
  }
  return data;
}

async function findReviewByBooking(bookingId, tx = db) {
  const review = await tx.get('SELECT * FROM boarding_reviews WHERE booking_id = ?', [bookingId]);
  return review ? serializeReview(review) : null;
}

/**
 * 创建评价：仅 completed 预约可评价；checked_out 未完成 400；
 * 重复评价 409（UNIQUE(booking_id) 数据库兜底）；提交后不可修改（无更新入口）。
 */
async function createReview(booking, body, tx = db) {
  if (booking.status !== 'completed') throw new HttpError(400, '完成寄养后才可评价');
  const rating = normalizeRating(body.rating);
  const content = normalizeContent(body.content);
  const photoUrls = normalizePhotoUrls(body.photoUrls);

  try {
    const info = await tx.run(
      `INSERT INTO boarding_reviews (booking_id, user_id, store_id, rating, content, photo_urls)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [booking.id, booking.user_id, booking.store_id, rating, content, JSON.stringify(photoUrls)]
    );
    const review = await tx.get('SELECT * FROM boarding_reviews WHERE id = ?', [info.insertId]);
    return serializeReview(review);
  } catch (error) {
    if (db.isDuplicate(error) && String(error.key || '').includes('booking')) {
      throw new HttpError(409, '该预约已评价');
    }
    throw error;
  }
}

// 门店公开评价：仅 visible，created_at DESC 分页；均分只统计 visible，保留 1 位小数
// 公开列表只暴露契约 §9.3 字段，不携带 booking_id/user_id
async function listStoreReviews(storeId, page, pageSize, tx = db) {
  const where = 'WHERE store_id = ? AND status = \'visible\'';
  const totalRow = await tx.get(`SELECT COUNT(*) AS n, AVG(rating) AS avg_rating FROM boarding_reviews ${where}`, [
    storeId,
  ]);
  const list = await tx.all(
    `SELECT id, rating, content, photo_urls, created_at
     FROM boarding_reviews ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [storeId, pageSize, (page - 1) * pageSize]
  );
  return {
    list: list.map((review) => ({
      id: review.id,
      rating: review.rating,
      content: review.content,
      photo_urls: parsePhotoUrls(review.photo_urls),
      created_at: review.created_at,
    })),
    total: totalRow.n,
    page,
    pageSize,
    rating_avg: totalRow.avg_rating === null ? null : Math.round(Number(totalRow.avg_rating) * 10) / 10,
    rating_count: totalRow.n,
  };
}

async function storeRatingSummary(storeId, tx = db) {
  const row = await tx.get(
    "SELECT COUNT(*) AS n, AVG(rating) AS avg_rating FROM boarding_reviews WHERE store_id = ? AND status = 'visible'",
    [storeId]
  );
  return {
    rating_avg: row.avg_rating === null ? null : Math.round(Number(row.avg_rating) * 10) / 10,
    rating_count: row.n,
  };
}

// 后台审核列表：筛选 status、storeId
async function listReviewsForAdmin({ status, storeId, page, pageSize }, tx = db) {
  const where = [];
  const params = [];
  if (status !== undefined && status !== '') {
    if (!['visible', 'hidden'].includes(status)) throw new HttpError(400, '未知的评价状态');
    where.push('r.status = ?');
    params.push(status);
  }
  if (storeId !== undefined && storeId !== '') {
    where.push('r.store_id = ?');
    params.push(Number(storeId));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = await tx.get(`SELECT COUNT(*) AS n FROM boarding_reviews r ${whereSql}`, params);
  const list = await tx.all(
    `SELECT r.*, s.name AS store_name FROM boarding_reviews r
     JOIN stores s ON s.id = r.store_id ${whereSql} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  return {
    list: list.map((review) => ({
      ...serializeReview(review, { includeHiddenReason: true }),
      store_name: review.store_name,
    })),
    total: totalRow.n,
    page,
    pageSize,
  };
}

// 后台隐藏/恢复：隐藏原因仅后台可见；隐藏后不计入门店均分，用户仍可见自己的评价
async function setReviewVisibility(reviewId, status, reason, adminId, tx = db) {
  if (!['visible', 'hidden'].includes(status)) throw new HttpError(400, '未知的评价状态');
  if (reason !== undefined && reason !== null && (typeof reason !== 'string' || reason.length > 200)) {
    throw new HttpError(400, '隐藏原因不能超过 200 个字符');
  }
  const review = await tx.get('SELECT * FROM boarding_reviews WHERE id = ?', [reviewId]);
  if (!review) throw new HttpError(404, '评价不存在');
  await tx.run(
    `UPDATE boarding_reviews
     SET status = ?, hidden_reason = ?, hidden_by = ?,
         hidden_at = ${status === 'hidden' ? 'UTC_TIMESTAMP()' : 'NULL'}, updated_at = UTC_TIMESTAMP()
     WHERE id = ?`,
    [status, status === 'hidden' ? (reason || '').trim() || null : null, status === 'hidden' ? adminId : null, reviewId]
  );
  const updated = await tx.get('SELECT * FROM boarding_reviews WHERE id = ?', [reviewId]);
  return serializeReview(updated, { includeHiddenReason: true });
}

module.exports = {
  serializeReview,
  parsePhotoUrls,
  findReviewByBooking,
  createReview,
  listStoreReviews,
  storeRatingSummary,
  listReviewsForAdmin,
  setReviewVisibility,
};
