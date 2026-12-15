const express = require('express');
const db = require('../db');
const { authRequired } = require('../middleware/auth');

const router = express.Router();
router.use(authRequired);

function getCart(userId) {
  return db
    .prepare(
      `SELECT ci.id, ci.product_id, ci.quantity,
              p.name, p.price, p.stock, p.image_url
       FROM cart_items ci JOIN products p ON p.id = ci.product_id
       WHERE ci.user_id = ? ORDER BY ci.id DESC`
    )
    .all(userId);
}

router.get('/', (req, res) => {
  res.json({ code: 0, data: getCart(req.user.id) });
});

router.post('/', (req, res) => {
  const productId = parseInt(req.body.productId, 10);
  const quantity = Math.max(1, parseInt(req.body.quantity, 10) || 1);
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ code: 404, message: '商品不存在' });

  const existing = db
    .prepare('SELECT * FROM cart_items WHERE user_id = ? AND product_id = ?')
    .get(req.user.id, productId);
  const nextQty = (existing ? existing.quantity : 0) + quantity;
  if (nextQty > product.stock) {
    return res.status(400).json({ code: 400, message: `库存不足，仅剩 ${product.stock} 件` });
  }

  if (existing) {
    db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(nextQty, existing.id);
  } else {
    db.prepare('INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)').run(
      req.user.id,
      productId,
      quantity
    );
  }
  res.json({ code: 0, data: getCart(req.user.id) });
});

router.put('/:id', (req, res) => {
  const quantity = parseInt(req.body.quantity, 10);
  if (!quantity || quantity < 1) {
    return res.status(400).json({ code: 400, message: '数量必须大于 0' });
  }
  const item = db
    .prepare('SELECT * FROM cart_items WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!item) return res.status(404).json({ code: 404, message: '购物车项不存在' });

  const product = db.prepare('SELECT stock FROM products WHERE id = ?').get(item.product_id);
  if (quantity > product.stock) {
    return res.status(400).json({ code: 400, message: `库存不足，仅剩 ${product.stock} 件` });
  }
  db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(quantity, item.id);
  res.json({ code: 0, data: getCart(req.user.id) });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM cart_items WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ code: 0, data: getCart(req.user.id) });
});

module.exports = router;
