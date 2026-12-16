const app = require('./app');
const db = require('./db');
const { runMigrations } = require('./migrate');
const seed = require('./seed');

const PORT = process.env.PORT || 3000;

async function main() {
  // 先迁移后种子：迁移失败直接退出，避免空表对外服务
  await runMigrations();
  await seed();

  const server = app.listen(PORT, () => {
    console.log(`Shop API running at http://localhost:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] 收到 ${signal}，正在优雅关闭`);
    server.close(async () => {
      try {
        await db.close();
      } catch (error) {
        console.error('[server] 关闭数据库连接池失败', error);
      }
      process.exit(0);
    });
    // 兜底：连接迟迟不断开时强制退出
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch(async (error) => {
  console.error('[server] 启动失败：', error.message || error);
  try {
    await db.close();
  } catch (closeError) {
    // 启动失败时连接池可能尚未建立，忽略关闭异常
  }
  process.exit(1);
});
