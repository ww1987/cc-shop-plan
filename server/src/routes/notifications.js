const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');
const N = require('../services/notification');

const router = createRouter();
router.use(authRequired);

const MAX_PAGE_SIZE = 50;

async function unreadCount(userId, tx = db) {
  const row = await tx.get(
    'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL',
    [userId]
  );
  return row.n;
}

// 通知列表：严格按 user_id 隔离
router.get('/', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
  const unreadOnly = req.query.unread === '1' || req.query.unread === 'true';

  const where = ['user_id = ?'];
  const params = [req.user.id];
  if (unreadOnly) where.push('read_at IS NULL');
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM notifications ${whereSql}`, params);
  const rows = await db.all(
    `SELECT * FROM notifications ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );

  res.json({
    code: 0,
    data: {
      list: rows.map(N.serializeNotification),
      total: totalRow.n,
      page,
      pageSize,
      unread_count: await unreadCount(req.user.id),
    },
  });
});

router.get('/unread-count', async (req, res) => {
  res.json({ code: 0, data: { unread_count: await unreadCount(req.user.id) } });
});

router.get('/:id', async (req, res) => {
  const row = await db.get('SELECT * FROM notifications WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id,
  ]);
  if (!row) return res.status(404).json({ code: 404, message: '通知不存在' });
  res.json({ code: 0, data: N.serializeNotification(row) });
});

// 单条已读：幂等，已读再次调用仍返回 200
router.post('/:id/read', async (req, res) => {
  const row = await db.get('SELECT * FROM notifications WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.id,
  ]);
  if (!row) return res.status(404).json({ code: 404, message: '通知不存在' });
  if (!row.read_at) {
    await db.run(
      'UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ? AND read_at IS NULL',
      [row.id, req.user.id]
    );
  }
  const updated = await db.get('SELECT * FROM notifications WHERE id = ?', [row.id]);
  res.json({
    code: 0,
    data: {
      id: updated.id,
      read_at: updated.read_at,
      unread_count: await unreadCount(req.user.id),
    },
  });
});

router.post('/read-all', async (req, res) => {
  const info = await db.run(
    'UPDATE notifications SET read_at = UTC_TIMESTAMP() WHERE user_id = ? AND read_at IS NULL',
    [req.user.id]
  );
  res.json({ code: 0, data: { updated: info.affectedRows, unread_count: 0 } });
});

module.exports = router;
