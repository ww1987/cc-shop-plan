// 数据库薄封装：mysql2 连接池 + all/get/run/withTransaction
// 业务代码不直接持有连接；事务内所有 SQL 必须使用回调传入的 tx
const mysql = require('mysql2/promise');
const { poolConfig, timezone } = require('./db-config');

const pool = mysql.createPool(poolConfig);

// 双保险：会话时区与驱动配置同源，避免服务器时区影响 NOW() 等函数（M-06）
pool.on('connection', (connection) => {
  connection.query('SET time_zone = ?', [timezone]);
});

/**
 * 把驱动错误归一化：唯一键冲突统一映射为 DB_DUPLICATE，
 * 业务只判断这一种错误；key 保留冲突索引名，便于区分重试策略。
 */
function normalizeError(error) {
  if (error && error.code === 'ER_DUP_ENTRY') {
    const match = /for key '([^']+)'/.exec(error.sqlMessage || '');
    error.originalCode = error.code;
    error.code = 'DB_DUPLICATE';
    error.key = match ? match[1] : '';
  }
  return error;
}

function createExecutor(connection) {
  return {
    async all(sql, params = []) {
      try {
        const [rows] = await connection.query(sql, params);
        return rows;
      } catch (e) {
        throw normalizeError(e);
      }
    },
    async get(sql, params = []) {
      try {
        const [rows] = await connection.query(sql, params);
        return rows.length ? rows[0] : null;
      } catch (e) {
        throw normalizeError(e);
      }
    },
    async run(sql, params = []) {
      try {
        const [result] = await connection.query(sql, params);
        return {
          affectedRows: result.affectedRows,
          insertId: result.insertId,
          changedRows: result.changedRows,
        };
      } catch (e) {
        throw normalizeError(e);
      }
    },
  };
}

const executor = createExecutor(pool);
const { all, get, run } = executor;

// 事务执行一次（不重试）
async function runTransaction(fn) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await fn(createExecutor(connection));
    await connection.commit();
    return result;
  } catch (e) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      // 回滚失败不覆盖原始异常
    }
    throw normalizeError(e);
  } finally {
    connection.release();
  }
}

const RETRYABLE_ERRORS = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

function isRetryable(error) {
  return Boolean(error) && RETRYABLE_ERRORS.has(error.code);
}

/**
 * 事务入口：死锁/锁等待超时做有限次退避重试（M-04）。
 * 回调内的业务必须可重入（当前调用方均为「读→条件更新」，重试安全）。
 */
async function withTransaction(fn, { retries = 2, retryDelayMs = 25 } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await runTransaction(fn);
    } catch (e) {
      if (attempt >= retries || !isRetryable(e)) throw e;
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
    }
  }
}

function isDuplicate(error) {
  return Boolean(error) && error.code === 'DB_DUPLICATE';
}

async function ping() {
  await pool.query('SELECT 1');
}

async function close() {
  await pool.end();
}

module.exports = {
  pool,
  all,
  get,
  run,
  withTransaction,
  isDuplicate,
  isRetryable,
  normalizeError,
  ping,
  close,
};
