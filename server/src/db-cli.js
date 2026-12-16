// 本地数据库运维入口：npm run db:migrate / db:seed / db:reset
const { runMigrations } = require('./migrate');
const { dropDatabase, databaseName } = require('./db-config');
const db = require('./db');
const seed = require('./seed');

async function main() {
  const action = process.argv[2] || 'migrate';
  const flags = process.argv.slice(3);

  if (action === 'migrate') {
    console.log(`[db] 目标库：${databaseName}`);
    await runMigrations();
  } else if (action === 'seed') {
    console.log(`[db] 目标库：${databaseName}`);
    await runMigrations();
    await seed();
  } else if (action === 'reset') {
    // 破坏性操作必须显式确认，避免 DB_NAME 误配时删错库（M-05）
    if (!flags.includes('--yes') && !flags.includes('-y')) {
      throw new Error(
        `将删除数据库 ${databaseName} 并重建。确认后执行：npm run db:reset -- --yes`
      );
    }
    console.log(`[db] 删除并重建数据库：${databaseName}`);
    await dropDatabase();
    await runMigrations();
    await seed();
    console.log('[db] 已重建数据库并写入种子数据');
  } else {
    throw new Error(`未知命令：${action}（可选 migrate / seed / reset）`);
  }
}

main()
  .then(async () => {
    await db.close();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error(error.message || error);
    try {
      await db.close();
    } catch (closeError) {
      // 连接池未建立时忽略
    }
    process.exit(1);
  });
