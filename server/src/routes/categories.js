const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/', (req, res) => {
  const list = db
    .prepare(
      `SELECT c.id, c.name, c.slug, COUNT(p.id) AS product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id AND p.status = 'on_sale'
       GROUP BY c.id ORDER BY c.id`
    )
    .all();
  res.json({ code: 0, data: list });
});

module.exports = router;
