const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');
const { UNFINISHED_STATUSES, shanghaiToday } = require('../services/boarding');
const { scanForUser, vaccineStatus } = require('../services/petReminder');

const router = createRouter();
router.use(authRequired);

const SPECIES = ['dog', 'cat', 'other'];
const GENDERS = ['male', 'female', 'unknown'];

function serializePet(pet) {
  const vaccine = vaccineStatus(pet.vaccinated_until);
  return {
    ...pet,
    neutered: Boolean(pet.neutered),
    vaccine_days_left: vaccine.days_left,
    vaccine_status: vaccine.status,
  };
}

function normalizeDate(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, `${field}格式不正确，应为 YYYY-MM-DD`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new HttpError(400, `${field}不是合法日期`);
  }
  return value;
}

function todayString() {
  // 与寄养业务统一按 Asia/Shanghai 自然日，避免服务器 UTC 部署时生日边界差一天
  return shanghaiToday();
}

function normalizeName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, '宠物昵称不能为空');
  }
  const name = value.trim();
  if (name.length > 30) throw new HttpError(400, '宠物昵称不能超过 30 个字符');
  return name;
}

function normalizeSpecies(value) {
  if (typeof value !== 'string' || !SPECIES.includes(value)) {
    throw new HttpError(400, `适用物种取值不合法，可选：${SPECIES.join(' / ')}`);
  }
  return value;
}

function normalizeGender(value) {
  if (typeof value !== 'string' || !GENDERS.includes(value)) {
    throw new HttpError(400, `性别取值不合法，可选：${GENDERS.join(' / ')}`);
  }
  return value;
}

function normalizeBreed(value) {
  if (typeof value !== 'string') throw new HttpError(400, '品种必须是字符串');
  const breed = value.trim();
  if (breed.length > 50) throw new HttpError(400, '品种不能超过 50 个字符');
  return breed;
}

function normalizeBirthday(value) {
  if (value === null || value === '') return null;
  const birthday = normalizeDate(value, '生日');
  if (birthday > todayString()) throw new HttpError(400, '生日不能晚于今天');
  return birthday;
}

function normalizeWeight(value) {
  if (value === null || value === '') return null;
  const weight = Number(value);
  if (!Number.isFinite(weight) || weight < 0.1 || weight > 200) {
    throw new HttpError(400, '体重必须是 0.1 到 200 之间的数字（kg）');
  }
  return Math.round(weight * 100) / 100;
}

function normalizeNeutered(value) {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === 0 || value === 1) return value;
  throw new HttpError(400, '绝育状态必须是布尔值');
}

function normalizeNotes(value) {
  if (typeof value !== 'string') throw new HttpError(400, '备注必须是字符串');
  const notes = value.trim();
  if (notes.length > 500) throw new HttpError(400, '备注不能超过 500 个字符');
  return notes;
}

function getOwnPet(id, userId) {
  return db.get('SELECT * FROM pets WHERE id = ? AND user_id = ?', [id, userId]);
}

router.get('/', async (req, res) => {
  // B-18：用户访问宠物列表时惰性扫描疫苗到期，失败不影响列表返回
  await scanForUser(req.user.id);
  const pets = await db.all('SELECT * FROM pets WHERE user_id = ? ORDER BY id DESC', [req.user.id]);
  res.json({ code: 0, data: pets.map(serializePet) });
});

router.post('/', async (req, res) => {
  const body = req.body || {};
  if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
    throw new HttpError(400, '宠物昵称不能为空');
  }
  if (!body.species) throw new HttpError(400, '适用物种不能为空');
  if (!body.vaccinated_until) throw new HttpError(400, '疫苗到期日不能为空');

  const name = normalizeName(body.name);
  const species = normalizeSpecies(body.species);
  const vaccinatedUntil = normalizeDate(body.vaccinated_until, '疫苗到期日');
  const breed = body.breed === undefined ? '' : normalizeBreed(body.breed);
  const gender = body.gender === undefined ? 'unknown' : normalizeGender(body.gender);
  const birthday = normalizeBirthday(body.birthday ?? null);
  const weight = normalizeWeight(body.weight_kg ?? null);
  const neutered = body.neutered === undefined ? 0 : normalizeNeutered(body.neutered);
  const notes = body.notes === undefined ? '' : normalizeNotes(body.notes);

  const info = await db.run(
    `INSERT INTO pets
       (user_id, name, species, breed, gender, birthday, weight_kg, neutered, vaccinated_until, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.id, name, species, breed, gender, birthday, weight, neutered, vaccinatedUntil, notes]
  );

  const pet = await db.get('SELECT * FROM pets WHERE id = ?', [info.insertId]);
  res.json({ code: 0, data: serializePet(pet) });
});

router.get('/:id', async (req, res) => {
  const pet = await getOwnPet(req.params.id, req.user.id);
  if (!pet) return res.status(404).json({ code: 404, message: '宠物不存在' });
  await scanForUser(req.user.id);
  res.json({ code: 0, data: serializePet(pet) });
});

router.put('/:id', async (req, res) => {
  const pet = await getOwnPet(req.params.id, req.user.id);
  if (!pet) return res.status(404).json({ code: 404, message: '宠物不存在' });

  const body = req.body || {};
  const name = body.name === undefined ? pet.name : normalizeName(body.name);
  const species = body.species === undefined ? pet.species : normalizeSpecies(body.species);
  const vaccinatedUntil =
    body.vaccinated_until === undefined
      ? pet.vaccinated_until
      : normalizeDate(body.vaccinated_until, '疫苗到期日');
  const breed = body.breed === undefined ? pet.breed : normalizeBreed(body.breed);
  const gender = body.gender === undefined ? pet.gender : normalizeGender(body.gender);
  const birthday = body.birthday === undefined ? pet.birthday : normalizeBirthday(body.birthday);
  const weight = body.weight_kg === undefined ? pet.weight_kg : normalizeWeight(body.weight_kg);
  const neutered = body.neutered === undefined ? pet.neutered : normalizeNeutered(body.neutered);
  const notes = body.notes === undefined ? pet.notes : normalizeNotes(body.notes);

  await db.run(
    `UPDATE pets
     SET name = ?, species = ?, breed = ?, gender = ?, birthday = ?, weight_kg = ?,
         neutered = ?, vaccinated_until = ?, notes = ?
     WHERE id = ? AND user_id = ?`,
    [name, species, breed, gender, birthday, weight, neutered, vaccinatedUntil, notes, pet.id, req.user.id]
  );

  res.json({ code: 0, data: serializePet(await db.get('SELECT * FROM pets WHERE id = ?', [pet.id])) });
});

router.delete('/:id', async (req, res) => {
  const pet = await getOwnPet(req.params.id, req.user.id);
  if (!pet) return res.status(404).json({ code: 404, message: '宠物不存在' });

  // 存在未完成的寄养预约时不允许删除（AC-PET-03）
  const placeholders = UNFINISHED_STATUSES.map(() => '?').join(', ');
  const unfinished = await db.get(
    `SELECT COUNT(*) AS n FROM boarding_bookings WHERE pet_id = ? AND status IN (${placeholders})`,
    [pet.id, ...UNFINISHED_STATUSES]
  );
  if (unfinished.n > 0) {
    throw new HttpError(400, '该宠物存在未完成的寄养预约，请先处理后再删除');
  }

  await db.run('DELETE FROM pets WHERE id = ? AND user_id = ?', [pet.id, req.user.id]);
  res.json({ code: 0, data: true });
});

module.exports = router;
