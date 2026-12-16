const express = require('express');
const db = require('../db');
const { authRequired, staffRequired } = require('../middleware/auth');

const router = express.Router();
router.use(authRequired, staffRequired);

// 门店侧只读宠物档案：入住登记前查看健康与注意事项
router.get('/pets/:id', (req, res) => {
  const pet = db
    .prepare(
      `SELECT p.*, u.username AS owner_username
       FROM pets p JOIN users u ON u.id = p.user_id
       WHERE p.id = ?`
    )
    .get(req.params.id);
  if (!pet) return res.status(404).json({ code: 404, message: '宠物不存在' });

  const { owner_username: ownerUsername, ...rest } = pet;
  res.json({
    code: 0,
    data: {
      ...rest,
      neutered: Boolean(rest.neutered),
      owner: { id: rest.user_id, username: ownerUsername },
    },
  });
});

module.exports = router;
