const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const BR = require('../services/boardingReview');

const router = createRouter();

function serializeRoomType(row) {
  const { store_name: storeName, ...rest } = row;
  return {
    ...rest,
    ...(storeName === undefined ? {} : { store_name: storeName }),
  };
}

// 公开：可售门店列表，附房型数量与最低日价（分）
router.get('/', async (req, res) => {
  const list = await db.all(
    `SELECT s.*,
       (SELECT COUNT(*) FROM boarding_room_types rt
         WHERE rt.store_id = s.id AND rt.status = 'active') AS room_type_count,
       (SELECT MIN(rt.daily_price_cents) FROM boarding_room_types rt
         WHERE rt.store_id = s.id AND rt.status = 'active') AS min_daily_price_cents
     FROM stores s
     WHERE s.status = 'active' AND s.address <> ''
     ORDER BY s.id`
  );
  res.json({ code: 0, data: list });
});

router.get('/:id', async (req, res) => {
  const store = await db.get(
    "SELECT * FROM stores WHERE id = ? AND status = 'active' AND address <> ''",
    [req.params.id]
  );
  if (!store) return res.status(404).json({ code: 404, message: '门店不存在' });

  store.room_types = (
    await db.all(
      `SELECT * FROM boarding_room_types
       WHERE store_id = ? AND status = 'active' ORDER BY id`,
      [store.id]
    )
  ).map(serializeRoomType);

  // B-21：门店均分 = 可见评价算术平均，保留 1 位小数；评价数同步展示
  Object.assign(store, await BR.storeRatingSummary(store.id));

  res.json({ code: 0, data: store });
});

// B-21 公开评价列表：仅 visible，created_at DESC 分页，附均分与评价数
router.get('/:id/reviews', async (req, res) => {
  const store = await db.get(
    "SELECT id FROM stores WHERE id = ? AND status = 'active' AND address <> ''",
    [req.params.id]
  );
  if (!store) return res.status(404).json({ code: 404, message: '门店不存在' });

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(50, Math.max(1, parseInt(req.query.pageSize, 10) || 10));
  const result = await BR.listStoreReviews(store.id, page, pageSize);
  res.json({ code: 0, data: result });
});

router.get('/:id/room-types', async (req, res) => {
  const store = await db.get(
    "SELECT id FROM stores WHERE id = ? AND status = 'active' AND address <> ''",
    [req.params.id]
  );
  if (!store) return res.status(404).json({ code: 404, message: '门店不存在' });

  const list = (
    await db.all(
      `SELECT * FROM boarding_room_types
       WHERE store_id = ? AND status = 'active' ORDER BY id`,
      [store.id]
    )
  ).map(serializeRoomType);
  res.json({ code: 0, data: list });
});

module.exports = router;
module.exports.serializeRoomType = serializeRoomType;
