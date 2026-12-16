const express = require('express');
const db = require('../db');
const { authRequired, staffRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');

const router = express.Router();
router.use(authRequired, staffRequired);

// 门店侧可见的履约相关预约状态：宠物必须与本人门店存在这些预约才允许查看档案
const STORE_PET_BOOKING_STATUSES = ['confirmed', 'checked_in', 'checked_out', 'completed', 'no_show'];

// 门店侧只读宠物档案：入住登记前查看健康与注意事项。
// 数据范围：staff 仅能查看本门店存在履约预约的宠物，跨店统一 404（AC-AUTH-04 / A-07）
router.get('/pets/:id', (req, res) => {
  const petId = Number(req.params.id);
  if (!Number.isInteger(petId) || petId <= 0) throw new HttpError(400, '宠物 ID 不合法');

  const pet = db
    .prepare(
      `SELECT p.*, u.username AS owner_username
       FROM pets p JOIN users u ON u.id = p.user_id
       WHERE p.id = ?`
    )
    .get(petId);
  if (!pet) return res.status(404).json({ code: 404, message: '宠物不存在' });

  if (req.user.role !== 'admin') {
    const storeId = req.user.store_id;
    const placeholders = STORE_PET_BOOKING_STATUSES.map(() => '?').join(', ');
    const related = storeId
      ? db
          .prepare(
            `SELECT id FROM boarding_bookings
             WHERE pet_id = ? AND store_id = ? AND status IN (${placeholders})
             ORDER BY id DESC LIMIT 1`
          )
          .get(petId, storeId, ...STORE_PET_BOOKING_STATUSES)
      : null;
    if (!related) return res.status(404).json({ code: 404, message: '宠物不存在' });
  }

  // 按入住页需要最小化返回，不下发用户 ID、创建时间等无关信息
  res.json({
    code: 0,
    data: {
      id: pet.id,
      name: pet.name,
      species: pet.species,
      breed: pet.breed,
      gender: pet.gender,
      birthday: pet.birthday,
      weight_kg: pet.weight_kg,
      neutered: Boolean(pet.neutered),
      vaccinated_until: pet.vaccinated_until,
      notes: pet.notes,
      owner: { username: pet.owner_username },
    },
  });
});

module.exports = router;
