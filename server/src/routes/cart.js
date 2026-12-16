const express = require('express');
const db = require('../db');
const { authRequired } = require('../middleware/auth');

const router = express.Router();
router.use(authRequired);

const MAX_QUANTITY = 999;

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

function parseQuantity(value, { fallback = null } = {}) {
  if ((value === undefined || value === null) && fallback !== null) return fallback;
  const quantity = Number(value);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    return null;
  }
  return quantity;
}

router.get('/', (req, res) => {
  res.json({ code: 0, data: getCart(req.user.id) });
});

router.post('/', (req, res) => {
  const productId = Number(req.body?.productId);
  if (!Number.isInteger(productId) || productId <= 0) {
    return res.status(400).json({ code: 400, message: '商品 ID 不合法' });
  }
  const quantity = parseQuantity(req.body?.quantity, { fallback: 1 });
  if (quantity === null) {
    return res.status(400).json({ code: 400, message: `数量必须是 1-${MAX_QUANTITY} 之间的整数` });
  }

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ code: 404, message: '商品不存在' });
  if (product.status !== 'on_sale') {
    return res.status(400).json({ code: 400, message: '商品已下架' });
  }

  const existing = db
    .prepare('SELECT * FROM cart_items WHERE user_id = ? AND product_id = ?')
    .get(req.user.id, productId);

  if (existing) {
    const target = existing.quantity + quantity;
    // 合并后仍受单项数量上限约束（G-06）
    if (target > MAX_QUANTITY) {
      return res.status(400).json({ code: 400, message: `单个商品数量不能超过 ${MAX_QUANTITY} 件` });
    }
    if (target > product.stock) {
      return res.status(400).json({ code: 400, message: `库存不足，仅剩 ${product.stock} 件` });
    }
    const info = db
      .prepare(
        'UPDATE cart_items SET quantity = quantity + ? WHERE id = ? AND quantity + ? <= ? AND quantity + ? <= ?'
      )
      .run(quantity, existing.id, quantity, product.stock, quantity, MAX_QUANTITY);
    if (!info.changes) {
      return res.status(409).json({ code: 409, message: '购物车已变更，请刷新后重试' });
    }
  } else {
    if (quantity > product.stock) {
      return res.status(400).json({ code: 400, message: `库存不足，仅剩 ${product.stock} 件` });
    }
    db.prepare('INSERT INTO cart_items (user_id, product_id, quantity) VALUES (?, ?, ?)').run(
      req.user.id,
      productId,
      quantity
    );
  }
  res.json({ code: 0, data: getCart(req.user.id) });
});

router.put('/:id', (req, res) => {
  const quantity = parseQuantity(req.body?.quantity);
  if (quantity === null) {
    return res.status(400).json({ code: 400, message: `数量必须是 1-${MAX_QUANTITY} 之间的整数` });
  }
  const item = db
    .prepare('SELECT * FROM cart_items WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!item) return res.status(404).json({ code: 404, message: '购物车项不存在' });

  const product = db.prepare('SELECT stock FROM products WHERE id = ?').get(item.product_id);
  if (!product || quantity > product.stock) {
    return res.status(400).json({
      code: 400,
      message: `库存不足，仅剩 ${product ? product.stock : 0} 件`,
    });
  }
  db.prepare('UPDATE cart_items SET quantity = ? WHERE id = ?').run(quantity, item.id);
  res.json({ code: 0, data: getCart(req.user.id) });
});

router.delete('/:id', (req, res) => {
  const info = db
    .prepare('DELETE FROM cart_items WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.user.id);
  if (!info.changes) return res.status(404).json({ code: 404, message: '购物车项不存在' });
  res.json({ code: 0, data: getCart(req.user.id) });
});

module.exports = router;
