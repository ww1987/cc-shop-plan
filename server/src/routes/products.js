const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');

const router = createRouter();

router.get('/', async (req, res) => {
  const { search, category } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 12));

  // 只展示上架商品，下架/软删除不进入公开列表
  const where = ["p.status = 'on_sale'"];
  const params = [];
  if (search) {
    where.push('(p.name LIKE ? OR p.description LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  if (category) {
    where.push('c.slug = ?');
    params.push(category);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const totalRow = await db.get(
    `SELECT COUNT(*) AS n FROM products p LEFT JOIN categories c ON c.id = p.category_id ${whereSql}`,
    params
  );

  const list = await db.all(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     ${whereSql}
     ORDER BY p.id DESC
     LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

router.get('/:id', async (req, res) => {
  const product = await db.get(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = ?`,
    [req.params.id]
  );
  if (!product) return res.status(404).json({ code: 404, message: '商品不存在' });
  if (product.status !== 'on_sale') {
    return res.status(404).json({ code: 404, message: '商品已下架' });
  }
  res.json({ code: 0, data: product });
});

module.exports = router;
