const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');

const router = createRouter();
router.use(authRequired);

const MAX_ADDRESSES = 20;
const PHONE_PATTERN = /^[0-9+\-]{6,20}$/;

function serializeAddress(row) {
  // Z-4：响应字段白名单，不透传 user_id / default_flag 等内部列
  return {
    id: row.id,
    receiver: row.receiver,
    phone: row.phone,
    province: row.province,
    city: row.city,
    district: row.district,
    detail: row.detail,
    postal_code: row.postal_code,
    is_default: Boolean(row.is_default),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// 手机号 6~20 位数字/加号/连字符（契约 §4.1，不限定大陆 11 位号段）
function normalizePhone(value) {
  if (typeof value !== 'string' || !PHONE_PATTERN.test(value.trim())) {
    throw new HttpError(400, '手机号格式不正确');
  }
  return value.trim();
}

function normalizeRequiredText(value, field, limit) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, `${field}不能为空`);
  }
  const text = value.trim();
  if (text.length > limit) throw new HttpError(400, `${field}不能超过 ${limit} 个字符`);
  return text;
}

function normalizeOptionalText(value, field, limit) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new HttpError(400, `${field}必须是字符串`);
  const text = value.trim();
  if (text.length > limit) throw new HttpError(400, `${field}不能超过 ${limit} 个字符`);
  return text;
}

// 仅 POST 全量校验；PUT 由各字段按需归一化
function normalizeInput(body) {
  return {
    receiver: normalizeRequiredText(body?.receiver, '收货人', 40),
    phone: normalizePhone(body?.phone),
    province: normalizeOptionalText(body?.province, '省份', 40),
    city: normalizeOptionalText(body?.city, '城市', 40),
    district: normalizeOptionalText(body?.district, '区县', 40),
    detail: normalizeRequiredText(body?.detail, '详细地址', 120),
    postal_code: normalizeOptionalText(body?.postalCode, '邮编', 10),
  };
}

// 本人地址不存在统一 404（跨用户与不存在不可区分）
async function findOwnAddress(tx, id, userId) {
  const row = await tx.get('SELECT * FROM user_addresses WHERE id = ? AND user_id = ?', [
    id,
    userId,
  ]);
  if (!row) throw new HttpError(404, '地址不存在');
  return row;
}

// DEF-01：写事务入口先锁住用户行（FOR UPDATE），同一用户的所有地址写操作串行化。
// 否则「先 COUNT 再 INSERT」在并发下都读到旧数量，可突破 20 条上限；
// 设默认路径（全表置 0 再置 1）在并发下也可能交叉产生两条默认或死锁。
async function lockUserRow(tx, userId) {
  await tx.run('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
}

// 默认地址唯一：事务内先把该用户所有行置 0，再把目标行置 1（设计稿 §4.4.3）。
// Z-2：置 0 的旧行不算内容变更，不刷 updated_at；只有新默认行刷新。
async function setDefault(tx, addressId, userId) {
  await tx.run('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', [userId]);
  await tx.run(
    'UPDATE user_addresses SET is_default = 1, updated_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?',
    [addressId, userId]
  );
}

router.get('/', async (req, res) => {
  // 默认地址优先，其余按 id DESC（契约 §4.2）
  const list = await db.all(
    'SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC',
    [req.user.id]
  );
  res.json({ code: 0, data: list.map(serializeAddress) });
});

router.post('/', async (req, res) => {
  const input = normalizeInput(req.body);

  const data = await db.withTransaction(async (tx) => {
    await lockUserRow(tx, req.user.id);
    const countRow = await tx.get('SELECT COUNT(*) AS n FROM user_addresses WHERE user_id = ?', [
      req.user.id,
    ]);
    if (countRow.n >= MAX_ADDRESSES) {
      throw new HttpError(400, '地址数量已达上限（20 条）');
    }
    // 第一条自动为默认；显式传 isDefault=true 时同事务取消旧默认
    const isDefault = countRow.n === 0 || req.body?.isDefault === true;
    if (isDefault && countRow.n > 0) {
      await tx.run('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', [req.user.id]);
    }
    const info = await tx.run(
      `INSERT INTO user_addresses (user_id, receiver, phone, province, city, district, detail, postal_code, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        input.receiver,
        input.phone,
        input.province,
        input.city,
        input.district,
        input.detail,
        input.postal_code,
        isDefault ? 1 : 0,
      ]
    );
    return tx.get('SELECT * FROM user_addresses WHERE id = ?', [info.insertId]);
  });

  res.json({ code: 0, data: serializeAddress(data) });
});

router.put('/:id', async (req, res) => {
  const data = await db.withTransaction(async (tx) => {
    await lockUserRow(tx, req.user.id);
    const row = await findOwnAddress(tx, req.params.id, req.user.id);

    // PUT 字段均选填：未传的字段保持原值
    const receiver = req.body?.receiver !== undefined
      ? normalizeRequiredText(req.body.receiver, '收货人', 40)
      : row.receiver;
    const phone = req.body?.phone !== undefined ? normalizePhone(req.body.phone) : row.phone;
    const province = req.body?.province !== undefined
      ? normalizeOptionalText(req.body.province, '省份', 40)
      : row.province;
    const city = req.body?.city !== undefined
      ? normalizeOptionalText(req.body.city, '城市', 40)
      : row.city;
    const district = req.body?.district !== undefined
      ? normalizeOptionalText(req.body.district, '区县', 40)
      : row.district;
    const detail = req.body?.detail !== undefined
      ? normalizeRequiredText(req.body.detail, '详细地址', 120)
      : row.detail;
    const postal_code = req.body?.postalCode !== undefined
      ? normalizeOptionalText(req.body.postalCode, '邮编', 10)
      : row.postal_code;

    // isDefault=true 切换默认；isDefault=false 不取消当前默认（契约 §4.2）
    if (req.body?.isDefault === true) {
      await setDefault(tx, row.id, req.user.id);
    }

    await tx.run(
      `UPDATE user_addresses
       SET receiver = ?, phone = ?, province = ?, city = ?, district = ?, detail = ?, postal_code = ?,
           updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND user_id = ?`,
      [receiver, phone, province, city, district, detail, postal_code, row.id, req.user.id]
    );
    return tx.get('SELECT * FROM user_addresses WHERE id = ?', [row.id]);
  });

  res.json({ code: 0, data: serializeAddress(data) });
});

router.post('/:id/default', async (req, res) => {
  const data = await db.withTransaction(async (tx) => {
    await lockUserRow(tx, req.user.id);
    const row = await findOwnAddress(tx, req.params.id, req.user.id);
    // 已是默认时幂等返回，不报错
    if (!row.is_default) await setDefault(tx, row.id, req.user.id);
    return tx.get('SELECT * FROM user_addresses WHERE id = ?', [row.id]);
  });

  res.json({ code: 0, data: serializeAddress(data) });
});

router.delete('/:id', async (req, res) => {
  const result = await db.withTransaction(async (tx) => {
    await lockUserRow(tx, req.user.id);
    const row = await findOwnAddress(tx, req.params.id, req.user.id);
    await tx.run('DELETE FROM user_addresses WHERE id = ? AND user_id = ?', [row.id, req.user.id]);

    // 删除的是默认地址：同一事务内把剩余 id 最大的一条置默认（契约 §4.1）
    let defaultId = null;
    if (row.is_default) {
      const next = await tx.get(
        'SELECT id FROM user_addresses WHERE user_id = ? ORDER BY id DESC LIMIT 1',
        [req.user.id]
      );
      if (next) {
        // Z-2：删除默认后的转移只刷新新默认行的 updated_at
        await tx.run('UPDATE user_addresses SET is_default = 1, updated_at = UTC_TIMESTAMP() WHERE id = ?', [
          next.id,
        ]);
        defaultId = next.id;
      }
    } else {
      const current = await tx.get(
        'SELECT id FROM user_addresses WHERE user_id = ? AND is_default = 1 LIMIT 1',
        [req.user.id]
      );
      defaultId = current ? current.id : null;
    }
    return { id: row.id, deleted: true, default_id: defaultId };
  });

  res.json({ code: 0, data: result });
});

module.exports = router;
