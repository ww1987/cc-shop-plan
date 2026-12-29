// 测试专用环境：每个测试文件运行在独立进程与独立 MySQL schema，互不干扰
const { before, after } = require('node:test');

const schema = `cc_shop_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
// 先加载 server/.env（src/db-config 内部还会再加载一次，已定义变量不会被覆盖），
// 再对仍未定义的变量填测试默认值：优先级为 进程环境变量 > .env > 测试默认值。
// 之前是先填默认值再加载 .env，导致 .env 的 DB_PASSWORD 等永远不生效。
require('../../src/env')();
if (process.env.DB_HOST === undefined) process.env.DB_HOST = '127.0.0.1';
if (process.env.DB_PORT === undefined) process.env.DB_PORT = '3306';
if (process.env.DB_USER === undefined) process.env.DB_USER = 'root';
if (process.env.DB_PASSWORD === undefined) process.env.DB_PASSWORD = '';
// 测试 schema 必须在 .env 之后强制指定，避免误用 .env 里的业务库名
process.env.DB_NAME = schema;
process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

// T-08：固定进程内「今天」为加载时刻，避免用例跨午夜时前后取到不同日期。
// 路由与断言同进程，冻结后双方看到的 Asia/Shanghai 自然日完全一致。
const FIXED_NOW = Date.now();
Date.now = () => FIXED_NOW;

// 注意：db/seed 必须在设置 DB_NAME 之后再 require
const db = require('../../src/db');
const { ensureDatabase, dropDatabase, databaseName } = require('../../src/db-config');
const { runMigrations } = require('../../src/migrate');
const seed = require('../../src/seed');

before(async () => {
  await ensureDatabase();
  await runMigrations({ database: databaseName, logger: { log: () => {} } });
  await seed();
});

after(async () => {
  try {
    await db.close();
  } catch (e) {
    // 连接池已关闭时忽略
  }
  await dropDatabase();
});

module.exports = { db, schema };
