// 数据库连接配置：集中读取环境变量，迁移脚本与运行时共用
const mysql = require('mysql2/promise');

require('./env')();

const databaseName = process.env.DB_NAME || 'cc_shop';
const timezone = process.env.DB_TIMEZONE || '+00:00';

if (!/^[+-]\d{2}:\d{2}$/.test(timezone)) {
  throw new Error(`DB_TIMEZONE 格式不合法：${timezone}（应形如 +00:00）`);
}

// 库名会拼进 DDL，先做白名单校验，避免 DB_NAME 配错/注入
function assertDatabaseName(name) {
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error(`数据库名不合法：${name}（仅允许字母、数字、下划线）`);
  }
  return name;
}

assertDatabaseName(databaseName);

const baseConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD === undefined ? '' : process.env.DB_PASSWORD,
  // MySQL 8 默认 caching_sha2_password：无 TLS 的内网连接需允许获取 RSA 公钥才能完成首次认证。
  // 对外部数据库建议启用 TLS 或设置 DB_ALLOW_PUBLIC_KEY_RETRIEVAL=false。
  allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL !== 'false',
};

const poolSize = Number(process.env.DB_POOL_SIZE || 10);

const poolConfig = {
  ...baseConfig,
  database: databaseName,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: poolSize,
  maxIdle: poolSize,
  idleTimeout: 60000,
  queueLimit: 0,
  // 日期/时间列统一返回字符串，避免驱动转成本地时区的 Date
  dateStrings: true,
  // 驱动侧与会话侧使用同一个时区来源（M-06）
  timezone,
  supportBigNumbers: true,
  bigNumberStrings: false,
  decimalNumbers: true,
  multipleStatements: false,
};

// 迁移/建库专用连接：不指定 database，可开启多语句
async function createRootConnection({ multipleStatements = false } = {}) {
  return mysql.createConnection({
    ...baseConfig,
    charset: 'utf8mb4',
    timezone,
    dateStrings: true,
    multipleStatements,
  });
}

async function ensureDatabase(name = databaseName) {
  assertDatabaseName(name);
  // 已有库直接复用：应用账号通常只有本库权限，不应依赖 CREATE DATABASE 权限
  try {
    const probe = await mysql.createConnection({
      ...baseConfig,
      database: name,
      charset: 'utf8mb4',
      timezone,
    });
    await probe.end();
    return;
  } catch (error) {
    if (error.code !== 'ER_BAD_DB_ERROR') throw error;
  }

  const connection = await createRootConnection();
  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
    );
  } finally {
    await connection.end();
  }
}

async function dropDatabase(name = databaseName) {
  assertDatabaseName(name);
  const connection = await createRootConnection();
  try {
    await connection.query(`DROP DATABASE IF EXISTS \`${name}\``);
  } finally {
    await connection.end();
  }
}

module.exports = {
  databaseName,
  timezone,
  baseConfig,
  poolConfig,
  createRootConnection,
  ensureDatabase,
  dropDatabase,
  assertDatabaseName,
};
