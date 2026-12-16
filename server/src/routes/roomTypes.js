const express = require('express');
const db = require('../db');
const { HttpError } = require('../services/order');
const {
  addDays,
  diffDays,
  shanghaiToday,
  toYuan,
  isValidDateString,
} = require('../services/boarding');
const { serializeRoomType } = require('./stores');

const router = express.Router();

const MAX_CALENDAR_DAYS = 60;

function findRoomType(id) {
  return db
    .prepare(
      `SELECT rt.*, s.name AS store_name, s.address AS store_address, s.phone AS store_phone,
              s.business_hours AS store_business_hours, s.status AS store_status
       FROM boarding_room_types rt
       JOIN stores s ON s.id = rt.store_id
       WHERE rt.id = ?`
    )
    .get(id);
}

function normalizeRange(query) {
  const today = shanghaiToday();
  const from = query.from === undefined || query.from === '' ? today : query.from;
  const to = query.to === undefined || query.to === '' ? addDays(from, 29) : query.to;
  if (!isValidDateString(from)) throw new HttpError(400, 'from 格式不正确，应为 YYYY-MM-DD');
  if (!isValidDateString(to)) throw new HttpError(400, 'to 格式不正确，应为 YYYY-MM-DD');
  const span = diffDays(from, to) + 1;
  if (span <= 0) throw new HttpError(400, 'to 必须不早于 from');
  if (span > MAX_CALENDAR_DAYS) throw new HttpError(400, `日历区间最多 ${MAX_CALENDAR_DAYS} 天`);
  return { from, to, span };
}

router.get('/:id', (req, res) => {
  const roomType = findRoomType(req.params.id);
  if (!roomType || roomType.status !== 'active' || roomType.store_status !== 'active') {
    return res.status(404).json({ code: 404, message: '房型不存在' });
  }
  const {
    store_name: storeName,
    store_address: storeAddress,
    store_phone: storePhone,
    store_business_hours: storeBusinessHours,
    store_status: storeStatus,
    ...rest
  } = roomType;
  res.json({
    code: 0,
    data: {
      ...serializeRoomType(rest),
      // 顶层再给一份门店名，前端返回门店链接可直接展示（G-07）
      store_name: storeName,
      store: {
        id: rest.store_id,
        name: storeName,
        address: storeAddress,
        phone: storePhone,
        business_hours: storeBusinessHours,
        status: storeStatus,
      },
    },
  });
});

// 公开房态日历：房型 × 日期 -> 可售数与单晚价格
router.get('/:id/calendar', (req, res) => {
  const roomType = findRoomType(req.params.id);
  if (!roomType || roomType.status !== 'active' || roomType.store_status !== 'active') {
    return res.status(404).json({ code: 404, message: '房型不存在' });
  }

  const { from, to, span } = normalizeRange(req.query);
  const rows = db
    .prepare(
      `SELECT stay_date, total_count, available_count, price_cents
       FROM boarding_inventory
       WHERE room_type_id = ? AND stay_date >= ? AND stay_date <= ?`
    )
    .all(roomType.id, from, to);
  const byDate = new Map(rows.map((row) => [row.stay_date, row]));

  const days = [];
  const unopenedDates = [];
  for (let index = 0; index < span; index += 1) {
    const date = addDays(from, index);
    const row = byDate.get(date);
    if (!row) {
      unopenedDates.push(date);
      continue;
    }
    days.push({
      date,
      total_count: row.total_count,
      available_count: row.available_count,
      price_cents: row.price_cents,
      price: toYuan(row.price_cents),
      bookable: row.available_count > 0,
    });
  }

  res.json({
    code: 0,
    data: {
      room_type: {
        id: roomType.id,
        store_id: roomType.store_id,
        store_name: roomType.store_name,
        name: roomType.name,
        pet_species: roomType.pet_species,
        capacity: roomType.capacity,
        daily_price_cents: roomType.daily_price_cents,
        daily_price: toYuan(roomType.daily_price_cents),
      },
      from,
      to,
      days,
      unopened_dates: unopenedDates,
    },
  });
});

module.exports = router;
