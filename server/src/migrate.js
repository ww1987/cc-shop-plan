// 版本化迁移执行器：按文件名顺序执行 migrations/*.sql，schema_migrations 记录版本
const fs = require('fs');
const path = require('path');
const { createRootConnection, ensureDatabase, databaseName } = require('./db-config');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

async function runMigrations({ database = databaseName, logger = console } = {}) {
  await ensureDatabase(database);

  const connection = await createRootConnection({ multipleStatements: true });
  try {
    await connection.query("SET time_zone = '+00:00'");
    await connection.query(`USE \`${database}\``);
    await connection.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version VARCHAR(64) NOT NULL,
         applied_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
         PRIMARY KEY (version)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`
    );

    const [appliedRows] = await connection.query('SELECT version FROM schema_migrations');
    const applied = new Set(appliedRows.map((row) => row.version));

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((file) => file.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      if (applied.has(version)) continue;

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
    logger.log('[migrate] 数据库结构已是最新');
  } finally {
    await connection.end();
  }
}

module.exports = { runMigrations };

if (require.main === module) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(error.message || error);
      process.exit(1);
    });
}
