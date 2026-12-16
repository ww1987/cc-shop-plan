const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');

const router = createRouter();

router.get('/', async (req, res) => {
  const list = await db.all(
    `SELECT c.id, c.name, c.slug, COUNT(p.id) AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id AND p.status = 'on_sale'
     GROUP BY c.id ORDER BY c.id`
  );
  res.json({ code: 0, data: list });
});

module.exports = router;
