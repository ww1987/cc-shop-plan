const jwt = require('jsonwebtoken');
const db = require('../db');

const DEFAULT_SECRET = 'dev-secret';
// SEC-01：仓库内公开过的示例/占位密钥，生产环境一律拒绝
const PLACEHOLDER_SECRETS = new Set(['dev-secret', 'dev-only-change-me-please-replace']);
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_SECRET;
const isProduction = process.env.NODE_ENV === 'production';

function isPlaceholderSecret(secret) {
  const value = String(secret || '').trim().toLowerCase();
  return (
    !value ||
    PLACEHOLDER_SECRETS.has(value) ||
    value.includes('change-me') ||
    value.includes('dev-only')
  );
}

// 默认/占位密钥等同于无鉴权：生产环境必须显式配置独立随机密钥，否则拒绝启动
if (isProduction && isPlaceholderSecret(process.env.JWT_SECRET)) {
  // 文案固定，供 AC-DEP-08 / SEC-01 在容器日志中断言
  throw new Error(
    '生产环境必须配置 JWT_SECRET 环境变量（独立随机密钥，禁止使用示例占位值），可用 openssl rand -hex 32 生成'
  );
}
if (!isProduction && isPlaceholderSecret(process.env.JWT_SECRET)) {
  console.warn('[auth] 正在使用默认/占位 JWT_SECRET，仅限本地开发，请勿用于生产环境');
}

function sign(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

async function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ code: 401, message: '请先登录' });

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return res.status(401).json({ code: 401, message: '登录已过期，请重新登录' });
  }

  // 角色与账号状态以数据库为准，避免降权、停用或删号后旧 token 仍生效
  const user = await db.get(
    'SELECT id, username, role, store_id, status FROM users WHERE id = ?',
    [payload.id]
  );
  if (!user) return res.status(401).json({ code: 401, message: '登录状态已失效，请重新登录' });
  if (user.status && user.status !== 'active') {
    return res.status(401).json({ code: 401, message: '登录状态已失效，请重新登录' });
  }

  req.user = user;
  next();
}

function adminRequired(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ code: 403, message: '需要管理员权限' });
  }
  next();
}

// 门店侧接口：staff 与 admin 可用，普通用户拒绝
function staffRequired(req, res, next) {
  if (req.user.role !== 'staff' && req.user.role !== 'admin') {
    return res.status(403).json({ code: 403, message: '需要门店店员或管理员权限' });
  }
  next();
}

module.exports = { sign, authRequired, adminRequired, staffRequired, JWT_SECRET };
