// S1-D5：死锁重试的常驻用例（构造 MySQL 1213/1205 错误码）
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers/env');

function codedError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

test('withTransaction 对死锁/锁等待超时有限重试，非重试错误立即抛出（S1-D5）', async () => {
  // 1213：第一次死锁，第二次成功
  let deadlockAttempts = 0;
  const result = await db.withTransaction(
    async () => {
      deadlockAttempts += 1;
      if (deadlockAttempts === 1) throw codedError('ER_LOCK_DEADLOCK');
      return 'ok';
    },
    { retries: 2, retryDelayMs: 1 }
  );
  assert.equal(result, 'ok');
  assert.equal(deadlockAttempts, 2, '死锁应重试一次后成功');

  // 1205：重试到上限后抛出，共 1 + retries 次
  let timeoutAttempts = 0;
  await assert.rejects(
    db.withTransaction(
      async () => {
        timeoutAttempts += 1;
        throw codedError('ER_LOCK_WAIT_TIMEOUT');
      },
      { retries: 2, retryDelayMs: 1 }
    ),
    /ER_LOCK_WAIT_TIMEOUT/
  );
  assert.equal(timeoutAttempts, 3, '锁等待超时应按 retries 上限重试');

  // 普通业务错误不重试
  let otherAttempts = 0;
  await assert.rejects(
    db.withTransaction(
      async () => {
        otherAttempts += 1;
        throw codedError('ER_BAD_FIELD_ERROR');
      },
      { retries: 2, retryDelayMs: 1 }
    ),
    /ER_BAD_FIELD_ERROR/
  );
  assert.equal(otherAttempts, 1, '非 1213/1205 不应重试');

  // 默认参数下连续两次 1213 仍可在第 3 次成功
  let attempts = 0;
  const eventually = await db.withTransaction(async () => {
    attempts += 1;
    if (attempts < 3) throw codedError('ER_LOCK_DEADLOCK');
    return attempts;
  });
  assert.equal(eventually, 3);
});
