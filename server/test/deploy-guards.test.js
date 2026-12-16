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

test('生产环境使用示例占位 JWT_SECRET 时同样拒绝启动（SEC-01）', () => {
  for (const secret of ['dev-only-change-me-please-replace', 'dev-secret', 'please-change-me-now']) {
    const result = run(['src/index.js'], {
      NODE_ENV: 'production',
      JWT_SECRET: secret,
      PORT: '3199',
    });
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, `占位密钥 ${secret} 应被拒绝`);
    assert.match(output, /必须配置 JWT_SECRET/);
    assert.match(output, /占位|openssl rand -hex 32/);
  }
});

test('MIGRATE_RETRIES 非数字或非正数时启动即失败（G-05）', () => {
  for (const value of ['abc', '0', '-1', '1.5']) {
    const result = run(['scripts/migrate.js'], { MIGRATE_RETRIES: value });
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, `MIGRATE_RETRIES=${value} 应以非零码退出`);
    assert.match(output, /MIGRATE_RETRIES 必须是正整数/);
  }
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
