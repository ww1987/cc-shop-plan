// 本地数据库运维入口：npm run db:migrate / db:seed / db:reset
const { runMigrations } = require('./migrate');
const { dropDatabase } = require('./db-config');
const db = require('./db');
const seed = require('./seed');

async function main() {
  const action = process.argv[2] || 'migrate';
  if (action === 'migrate') {
    await runMigrations();
  } else if (action === 'seed') {
    await runMigrations();
    await seed();
  } else if (action === 'reset') {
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
