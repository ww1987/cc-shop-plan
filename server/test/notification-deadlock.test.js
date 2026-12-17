// S4 审计 G-1：通知写入遇死锁必须抛出，交由 withTransaction 重试
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../src/services/notification');

const base = {
  userId: 1,
  type: 'booking_confirmed',
  title: '测试通知',
  body: '测试正文',
  dedupeKey: 'test:deadlock',
};

test('1213/1205 死锁与锁等待继续抛出', async () => {
  for (const errno of [1213, 1205]) {
    const error = Object.assign(new Error(`lock-${errno}`), { errno });
    await assert.rejects(
      N.notify(
        {
          run: async () => {
            throw error;
          },
        },
        base
      ),
      new RegExp(`lock-${errno}`)
    );
  }
});

test('其他异常仍吞掉并记录，返回 null', async () => {
  const error = Object.assign(new Error('notify-boom'), { errno: 1062 });
  const original = console.error;
  let logged = '';
  console.error = (message) => {
    logged = String(message);
  };
  try {
    const result = await N.notify(
      {
        run: async () => {
          throw error;
        },
      },
      base
    );
    assert.equal(result, null);
    assert.match(logged, /notify-boom/);
  } finally {
    console.error = original;
  }
});
