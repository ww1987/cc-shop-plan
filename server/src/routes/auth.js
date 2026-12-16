const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { sign, authRequired } = require('../middleware/auth');

const router = express.Router();

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role,
    // staff 需要知道归属门店用于门店工作台展示（A-09/G-04）
    store_id: u.store_id === undefined ? null : u.store_id,
  };
}

router.post('/register', (req, res) => {
  const body = req.body || {};
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !email || !password) {
    return res.status(400).json({ code: 400, message: '用户名、邮箱、密码均为必填' });
  }
  if (!USERNAME_PATTERN.test(username)) {
    return res.status(400).json({ code: 400, message: '用户名需为 3-20 位字母、数字或下划线' });
  }
  if (!EMAIL_PATTERN.test(email) || email.length > 120) {
    return res.status(400).json({ code: 400, message: '邮箱格式不正确' });
  }
  if (password.length < 6 || password.length > 72) {
    return res.status(400).json({ code: 400, message: '密码长度需为 6-72 位' });
  }

  const exists = db
    .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
    .get(username, email);
  if (exists) {
    return res.status(409).json({ code: 409, message: '用户名或邮箱已被占用' });
  }

  const hash = bcrypt.hashSync(password, 10);
  try {
    const info = db
      .prepare('INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)')
      .run(username, email, hash, 'user');
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    res.json({
      code: 0,
      data: {
        token: sign({ id: user.id, username: user.username, role: user.role }),
        user: publicUser(user),
      },
    });
  } catch (e) {
    // 并发注册同名时“先查后插”会漏判，这里兜住唯一约束
    if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ code: 409, message: '用户名或邮箱已被占用' });
    }
    throw e;
  }
});

router.post('/login', (req, res) => {
  const body = req.body || {};
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) {
    return res.status(400).json({ code: 400, message: '请输入用户名和密码' });
  }
  const user = db
    .prepare('SELECT * FROM users WHERE username = ? OR email = ?')
    .get(username, username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ code: 401, message: '用户名或密码错误' });
  }
  res.json({
    code: 0,
    data: {
      token: sign({ id: user.id, username: user.username, role: user.role }),
      user: publicUser(user),
    },
  });
});

router.get('/me', authRequired, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(401).json({ code: 401, message: '用户不存在' });
  res.json({ code: 0, data: publicUser(user) });
});

module.exports = router;
