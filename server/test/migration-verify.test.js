// M-02：把「16 表行数 + 关键金额逐行 + 孤儿/负值」对账固化为可跑测试
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mysql = require('mysql2/promise');

const schema = `cc_shop_migtest_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
// 先加载 server/.env，再对仍未定义的变量填测试默认值：优先级为 进程环境变量 > .env > 默认值
require('../src/env')();
if (process.env.DB_HOST === undefined) process.env.DB_HOST = '127.0.0.1';
if (process.env.DB_PORT === undefined) process.env.DB_PORT = '3306';
if (process.env.DB_USER === undefined) process.env.DB_USER = 'root';
if (process.env.DB_PASSWORD === undefined) process.env.DB_PASSWORD = '';
// 测试 schema 必须在 .env 之后强制指定，避免误用 .env 里的业务库名
process.env.DB_NAME = schema;

const { createLegacyDb, sqliteAvailable } = require('./fixtures/legacy-sqlite');
const { ensureDatabase, dropDatabase, databaseName, baseConfig, timezone } = require('../src/db-config');
const { runMigrations } = require('../src/migrate');
const {
  migrateFromSqlite,
  verifyMigration,
  parseArgs,
  validateOptions,
  TABLES,
} = require('../scripts/migrate-sqlite-to-mysql');

const skip = sqliteAvailable ? false : '需要 Node 22.5+（node:sqlite）';
const silent = { log: () => {} };
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-shop-mig-'));
const sqliteFile = path.join(tmpDir, 'legacy.db');

async function withTarget(fn) {
  const connection = await mysql.createConnection({
    ...baseConfig,
    database: databaseName,
    charset: 'utf8mb4',
    timezone,
    dateStrings: true,
  });
  try {
    return await fn(connection);
  } finally {
    await connection.end();
  }
}

async function readCounts() {
  return withTarget(async (connection) => {
    const counts = {};
    for (const table of TABLES) {
      const [rows] = await connection.query(`SELECT COUNT(*) AS n FROM \`${table.name}\``);
      counts[table.name] = rows[0].n;
    }
    return counts;
  });
}

test.before(async () => {
  if (!sqliteAvailable) return;
  createLegacyDb(sqliteFile);
  await ensureDatabase();
  await runMigrations({ database: databaseName, logger: silent });
});

test.after(async () => {
  try {
    if (sqliteAvailable) await dropDatabase(databaseName);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('迁移后 16 表行数与关键金额逐行对账通过', { skip }, async () => {
  const migrated = await migrateFromSqlite({ sqlite: sqliteFile, logger: silent });
  assert.equal(migrated.ok, true);

  const countChecks = migrated.checks.filter((check) => check.name.endsWith('行数'));
  assert.equal(countChecks.length, 16);
  assert.ok(
    countChecks.every((check) => check.ok),
    `行数不一致：${JSON.stringify(countChecks.filter((check) => !check.ok))}`
  );

  const moneyChecks = migrated.checks.filter((check) => check.name.includes('逐行金额'));
  assert.ok(moneyChecks.length >= 7, '应覆盖商品/订单/订单行/售后/寄养金额');
  assert.ok(moneyChecks.every((check) => check.ok));

  // E-02：空地址门店迁移为「待补全」并进入告警清单
  assert.ok(
    migrated.warnings.some((warning) => warning.includes('stores.address#2')),
    '空地址门店应产生告警'
  );
  await withTarget(async (connection) => {
    const [stores] = await connection.query('SELECT address FROM stores WHERE id = 2');
    assert.equal(stores[0].address, '待补全');
  });

  // 金额换算抽查：189.9 元 → 18990 分
  await withTarget(async (connection) => {
    const [products] = await connection.query('SELECT price_cents FROM products WHERE id = 1');
    assert.equal(products[0].price_cents, 18990);
    const [orders] = await connection.query('SELECT total_cents FROM orders WHERE id = 1');
    assert.equal(orders[0].total_cents, 18990);
    const [items] = await connection.query('SELECT unit_price_cents FROM order_items WHERE id = 1');
    assert.equal(items[0].unit_price_cents, 18990);
  });
});

test('--verify 为只读对账：已迁移库可重复复核且不写库', { skip }, async () => {
  const before = await readCounts();
  const first = await verifyMigration({ sqlite: sqliteFile, logger: silent });
  assert.equal(first.ok, true);

  const second = await verifyMigration({ sqlite: sqliteFile, logger: silent });
  assert.equal(second.ok, true);

  const after = await readCounts();
  assert.deepEqual(after, before, '--verify 不得修改任何表数据');
});

test('--verify 不允许与 --force / --dry-run 组合', async () => {
  assert.throws(() => validateOptions({ verify: true, force: true }), /不能与 --force/);
  assert.throws(() => validateOptions({ verify: true, dryRun: true }), /不能与 --force/);
  assert.deepEqual(parseArgs(['--sqlite', '/tmp/x.db', '--verify']), {
    sqlite: path.resolve('/tmp/x.db'),
    dryRun: false,
    verify: true,
    force: false,
  });
});

test('目标库非空时导入明确报错并提示 db:reset / --force', { skip }, async () => {
  await assert.rejects(
    () => migrateFromSqlite({ sqlite: sqliteFile, logger: silent }),
    (error) => {
      assert.match(error.message, /非空/);
      assert.match(error.message, /db:reset -- --yes/);
      assert.match(error.message, /--force/);
      return true;
    }
  );
});

test('对账能检出金额差异并返回 FAIL', { skip }, async () => {
  await withTarget(async (connection) => {
    await connection.query('UPDATE products SET price_cents = price_cents + 1 WHERE id = 1');
  });
  try {
    const result = await verifyMigration({ sqlite: sqliteFile, logger: silent });
    assert.equal(result.ok, false);
    const failed = result.checks.find((check) => check.name.includes('products 逐行金额'));
    assert.equal(failed.ok, false);
    assert.match(failed.detail, /price_cents/);
  } finally {
    await withTarget(async (connection) => {
      await connection.query('UPDATE products SET price_cents = price_cents - 1 WHERE id = 1');
    });
  }
});

test('已有库仅记录 001 时，db:migrate 会补应用后续版本并改为无符号（回归）', { skip }, async () => {
  const upgradeSchema = `${schema}_upgrade`;
  await ensureDatabase(upgradeSchema);

  // 模拟「在 1289d2c 建库、只记录 001_init」的历史库
  const setup = await mysql.createConnection({
    ...baseConfig,
    charset: 'utf8mb4',
    timezone,
    dateStrings: true,
    multipleStatements: true,
  });
  try {
    await setup.query(`USE \`${upgradeSchema}\``);
    await setup.query(fs.readFileSync(path.join(__dirname, '..', 'migrations', '001_init.sql'), 'utf8'));
    await setup.query(
      `CREATE TABLE schema_migrations (
         version VARCHAR(64) NOT NULL,
         applied_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
         PRIMARY KEY (version)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`
    );
    await setup.query("INSERT INTO schema_migrations (version) VALUES ('001_init')");
  } finally {
    await setup.end();
  }

  await runMigrations({ database: upgradeSchema, logger: silent });

  const check = await mysql.createConnection({
    ...baseConfig,
    database: upgradeSchema,
    charset: 'utf8mb4',
    timezone,
    dateStrings: true,
  });
  try {
    const [versions] = await check.query('SELECT version FROM schema_migrations ORDER BY version');
    assert.deepEqual(
      versions.map((row) => row.version),
      [
        '001_init',
        '002_money_unsigned_checks',
        '003_s4_operations',
        '004_s4_integrity',
        '005_s5_address',
        '008_s5_logistics_change_review',
      ]
    );

    const [columns] = await check.query(
      `SELECT COLUMN_TYPE FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'order_items' AND COLUMN_NAME = 'unit_price_cents'`,
      [upgradeSchema]
    );
    assert.equal(columns[0].COLUMN_TYPE, 'bigint unsigned');

    const [constraints] = await check.query(
      `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'order_items' AND CONSTRAINT_TYPE = 'CHECK'
       ORDER BY CONSTRAINT_NAME`,
      [upgradeSchema]
    );
    assert.deepEqual(
      constraints.map((row) => row.CONSTRAINT_NAME),
      ['chk_order_items_price', 'chk_order_items_quantity']
    );
  } finally {
    await check.end();
    await dropDatabase(upgradeSchema);
  }
});
