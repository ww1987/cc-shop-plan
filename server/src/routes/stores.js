const express = require('express');
const db = require('../db');
const { toYuan } = require('../services/boarding');

const router = express.Router();

function serializeRoomType(row) {
  const { store_name: storeName, ...rest } = row;
  return {
    ...rest,
    daily_price: toYuan(rest.daily_price_cents),
    ...(storeName === undefined ? {} : { store_name: storeName }),
  };
}

// 公开：可售门店列表，附房型数量与最低日价
router.get('/', (req, res) => {
  const list = db
    .prepare(
      `SELECT s.*,
         (SELECT COUNT(*) FROM boarding_room_types rt
           WHERE rt.store_id = s.id AND rt.status = 'active') AS room_type_count,
         (SELECT MIN(rt.daily_price_cents) FROM boarding_room_types rt
           WHERE rt.store_id = s.id AND rt.status = 'active') AS min_daily_price_cents
       FROM stores s
       WHERE s.status = 'active'
       ORDER BY s.id`
    )
    .all()
    .map((store) => ({
      ...store,
      min_daily_price: store.min_daily_price_cents === null ? null : toYuan(store.min_daily_price_cents),
    }));
  res.json({ code: 0, data: list });
});

router.get('/:id', (req, res) => {
  const store = db
    .prepare("SELECT * FROM stores WHERE id = ? AND status = 'active'")
    .get(req.params.id);
  if (!store) return res.status(404).json({ code: 404, message: '门店不存在' });

  store.room_types = db
    .prepare(
      `SELECT * FROM boarding_room_types
       WHERE store_id = ? AND status = 'active' ORDER BY id`
    )
    .all(store.id)
    .map(serializeRoomType);

  res.json({ code: 0, data: store });
});

router.get('/:id/room-types', (req, res) => {
  const store = db
    .prepare("SELECT id FROM stores WHERE id = ? AND status = 'active'")
    .get(req.params.id);
  if (!store) return res.status(404).json({ code: 404, message: '门店不存在' });

  const list = db
    .prepare(
      `SELECT * FROM boarding_room_types
       WHERE store_id = ? AND status = 'active' ORDER BY id`
    )
    .all(store.id)
    .map(serializeRoomType);
  res.json({ code: 0, data: list });
});

module.exports = router;
module.exports.serializeRoomType = serializeRoomType;
