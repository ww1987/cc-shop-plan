const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { sign, authRequired } = require('../middleware/auth');

const router = express.Router();

function publicUser(u) {
  return { id: u.id, username: u.username, email: u.email, role: u.role };
}

router.post('/register', (req, res) => {
  const { username, email, password } = req.body || {};
  if (!username || !email || !password) {
    return res.status(400).json({ code: 400, message: '用户名、邮箱、密码均为必填' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ code: 400, message: '密码至少 6 位' });
  }
  const exists = db
    .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
    .get(username, email);
  if (exists) {
    return res.status(409).json({ code: 409, message: '用户名或邮箱已被占用' });
  }
  const hash = bcrypt.hashSync(String(password), 10);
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
});

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ code: 400, message: '请输入用户名和密码' });
  }
  const user = db
    .prepare('SELECT * FROM users WHERE username = ? OR email = ?')
    .get(username, username);
  if (!user || !bcrypt.compareSync(String(password), user.password_hash)) {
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
