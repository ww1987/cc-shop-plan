// 寄养每日日报（B-17）：门店填写、用户查看；允许补写最近 3 天
const db = require('../db');
const { shanghaiToday, addDays } = require('./boarding');

const BACKFILL_DAYS = 3;

function parsePhotoUrls(value) {
  // mysql2 会把 JSON 列自动解析为数组，字符串则按 JSON 解析
  if (Array.isArray(value)) return value;
  try {
    const list = JSON.parse(value || '[]');
    return Array.isArray(list) ? list : [];
  } catch (error) {
    return [];
  }
}

function serializeReport(row) {
  return {
    id: row.id,
    booking_id: row.booking_id,
    report_date: row.report_date,
    content: row.content,
    photo_urls: parsePhotoUrls(row.photo_urls),
    eating: row.eating ?? null,
    drinking: row.drinking ?? null,
    poop: row.poop ?? null,
    spirit: row.spirit ?? null,
    created_by: row.created_by,
    creator_name: row.creator_name ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// 可写窗口：[今天-3, 今天]
function reportWindow(today = shanghaiToday()) {
  return { from: addDays(today, -BACKFILL_DAYS), to: today };
}

async function listReports(bookingId, tx = db) {
  const rows = await tx.all(
    `SELECT r.*, u.username AS creator_name
     FROM boarding_daily_reports r LEFT JOIN users u ON u.id = r.created_by
     WHERE r.booking_id = ? ORDER BY r.report_date DESC, r.id DESC`,
    [bookingId]
  );
  return rows.map(serializeReport);
}

async function getReport(id, bookingId, tx = db) {
  const row = await tx.get(
    `SELECT r.*, u.username AS creator_name
     FROM boarding_daily_reports r LEFT JOIN users u ON u.id = r.created_by
     WHERE r.id = ? AND r.booking_id = ?`,
    [id, bookingId]
  );
  return row ? serializeReport(row) : null;
}

module.exports = { BACKFILL_DAYS, parsePhotoUrls, serializeReport, reportWindow, listReports, getReport };
