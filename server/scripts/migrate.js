/**
 * 容器启动用迁移入口（OPS-01）：MySQL 未就绪时最多重试 30 次，
 * 成功后由 Dockerfile 的 CMD 继续启动 API（AC-DEP-09）。
 */
const { runMigrations } = require('../src/migrate');

// G-05：重试次数必须是正整数，配错时直接失败，避免静默 0 次后“成功”退出
function parseRetries(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const retries = Number(value);
  if (!Number.isInteger(retries) || retries <= 0) {
    console.error(`[migrate] MIGRATE_RETRIES 必须是正整数，当前值：${value}`);
    process.exit(1);
  }
  return retries;
}

const attempts = parseRetries(process.env.MIGRATE_RETRIES, 30);
const delayMs = Number(process.env.MIGRATE_RETRY_DELAY_MS || 2000);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await runMigrations();
      console.log('[migrate] 迁移完成，准备启动 API');
      process.exit(0);
    } catch (error) {
      console.error(`[migrate] 第 ${attempt}/${attempts} 次失败：${error.message || error}`);
      if (attempt === attempts) {
        console.error('[migrate] 重试次数耗尽，容器退出');
        process.exit(1);
      }
      await sleep(delayMs);
    }
  }
})();
