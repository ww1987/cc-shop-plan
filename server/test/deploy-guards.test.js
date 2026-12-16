// 部署守卫（OPS-01 / D-01）：生产缺 JWT_SECRET 必须退出；数据库未就绪时迁移需重试后退出
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const serverRoot = path.join(__dirname, '..');

function run(args, env) {
  return spawnSync(process.execPath, args, {
    cwd: serverRoot,
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, ...env },
  });
}

test('生产环境缺少 JWT_SECRET 时拒绝启动并打印固定文案（AC-DEP-08）', () => {
  const result = run(['src/index.js'], { NODE_ENV: 'production', JWT_SECRET: '', PORT: '3199' });
  assert.equal(result.status, 1, '缺 JWT_SECRET 时进程应以非零码退出');
  assert.match(`${result.stdout}${result.stderr}`, /必须配置 JWT_SECRET/);
});

test('数据库未就绪时迁移脚本重试后退出，不会静默空表启动（AC-DEP-09）', () => {
  const result = run(['scripts/migrate.js'], {
    DB_HOST: '127.0.0.1',
    DB_PORT: '3399',
    MIGRATE_RETRIES: '2',
    MIGRATE_RETRY_DELAY_MS: '50',
  });
  const output = `${result.stdout}${result.stderr}`;
  assert.equal(result.status, 1);
  assert.match(output, /第 1\/2 次失败/);
  assert.match(output, /重试次数耗尽/);
});
