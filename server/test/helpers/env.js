// 测试专用环境：每个测试文件运行在独立进程，各自建临时 SQLite 库，互不干扰，也不碰 server/shop.db
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-shop-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

// T-08：固定进程内「今天」为加载时刻，避免用例跨午夜时前后取到不同日期。
// 路由与断言同进程，冻结后双方看到的 Asia/Shanghai 自然日完全一致。
const FIXED_NOW = Date.now();
Date.now = () => FIXED_NOW;

// 注意：db/seed 必须在设置 DB_PATH 之后再 require
const db = require('../../src/db');
require('../../src/seed')();

process.on('exit', () => {
  try {
    db.close();
  } catch (e) {
    // 已关闭时忽略
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    // 临时目录清理失败不影响测试结论
  }
});

module.exports = { db, dir };
