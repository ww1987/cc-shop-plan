// 数据库薄封装：mysql2 连接池 + all/get/run/withTransaction
// 业务代码不直接持有连接；事务内所有 SQL 必须使用回调传入的 tx
const mysql = require('mysql2/promise');
const { poolConfig } = require('./db-config');

const pool = mysql.createPool(poolConfig);

// 双保险：会话时区固定 UTC，避免服务器时区影响 NOW() 等函数
pool.on('connection', (connection) => {
  connection.query("SET time_zone = '+00:00'");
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

async function withTransaction(fn) {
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
  normalizeError,
  ping,
  close,
};
