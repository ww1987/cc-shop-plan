// 版本化迁移执行器：按版本号顺序执行 migrations/*.sql，schema_migrations 记录版本
const fs = require('fs');
const path = require('path');
const { createRootConnection, ensureDatabase, databaseName, timezone } = require('./db-config');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
// 版本前缀固定 3 位，便于按字符串排序，也能及早发现命名错误
const MIGRATION_FILE_PATTERN = /^(\d{3})_[a-z0-9_]+\.sql$/;
const LOCK_TIMEOUT_SECONDS = 30;

/**
 * 发现迁移文件：校验命名、检测重复版本号。
 * 任何异常都直接失败，避免「静默漏跑某个版本」。
 */
function listMigrations() {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const byPrefix = new Map();
  for (const file of files) {
    const match = MIGRATION_FILE_PATTERN.exec(file);
    if (!match) {
      throw new Error(`迁移文件名不合法：${file}（应形如 001_init.sql）`);
    }
    if (byPrefix.has(match[1])) {
      throw new Error(`迁移版本前缀重复：${byPrefix.get(match[1])} 与 ${file}`);
    }
    byPrefix.set(match[1], file);
  }
  return files;
}

async function runMigrations({ database = databaseName, logger = console } = {}) {
  await ensureDatabase(database);

  const files = listMigrations();
  const versions = files.map((file) => file.replace(/\.sql$/, ''));
  const lockName = `cc_shop_migrate_${database}`.slice(0, 64);

  const connection = await createRootConnection({ multipleStatements: true });
  try {
    await connection.query('SET time_zone = ?', [timezone]);
    await connection.query(`USE \`${database}\``);

    // 并发启动（dev + seed + 部署探针）时串行化迁移，避免同时 ADD CONSTRAINT 互相失败
    const [lockRows] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [
      lockName,
      LOCK_TIMEOUT_SECONDS,
    ]);
    if (lockRows[0].acquired !== 1) {
      throw new Error(`获取迁移锁超时（${LOCK_TIMEOUT_SECONDS}s），可能有其他进程正在迁移`);
    }

    await connection.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version VARCHAR(64) NOT NULL,
         applied_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
         PRIMARY KEY (version)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`
    );

    const [appliedRows] = await connection.query('SELECT version FROM schema_migrations');
    const applied = new Set(appliedRows.map((row) => row.version));
    const pending = versions.filter((version) => !applied.has(version));

    logger.log(
      `[migrate] 发现 ${versions.length} 个迁移，已记录 ${applied.size} 个，待应用 ${pending.length} 个`
    );

    for (const version of pending) {
      const file = `${version}.sql`;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      logger.log(`[migrate] 应用迁移 ${version}`);
      try {
        await connection.query(sql);
        await connection.query('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
      } catch (error) {
        // 失败即中断：不记录版本，下次启动重试同一版本
        throw new Error(`迁移 ${version} 执行失败：${error.message}`);
      }
    }

    // 执行后再核对一次：文件存在但未记录即为异常状态，必须显式失败而不是打印「已是最新」
    const [recordedRows] = await connection.query('SELECT version FROM schema_migrations');
    const recorded = new Set(recordedRows.map((row) => row.version));
    const missing = versions.filter((version) => !recorded.has(version));
    if (missing.length) {
      throw new Error(`迁移版本记录不完整：${missing.join('、')}（可能被中断，请按 README 迁移半失败步骤处理）`);
    }

    logger.log(`[migrate] 数据库结构已是最新：${versions.join(', ')}`);
  } finally {
    try {
      await connection.query('SELECT RELEASE_LOCK(?)', [lockName]);
    } catch (releaseError) {
      // 连接关闭会自动释放；释放失败不影响迁移结果
    }
    await connection.end();
  }
}

module.exports = { runMigrations, listMigrations };

if (require.main === module) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(error.message || error);
      process.exit(1);
    });
}
