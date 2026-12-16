// 数据库连接配置：集中读取环境变量，迁移脚本与运行时共用
const mysql = require('mysql2/promise');

require('./env')();

const databaseName = process.env.DB_NAME || 'cc_shop';

const baseConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD === undefined ? '' : process.env.DB_PASSWORD,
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
  timezone: process.env.DB_TIMEZONE || '+00:00',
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
    timezone: process.env.DB_TIMEZONE || '+00:00',
    dateStrings: true,
    multipleStatements,
  });
}

async function ensureDatabase(name = databaseName) {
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
  const connection = await createRootConnection();
  try {
    await connection.query(`DROP DATABASE IF EXISTS \`${name}\``);
  } finally {
    await connection.end();
  }
}

module.exports = {
  databaseName,
  baseConfig,
  poolConfig,
  createRootConnection,
  ensureDatabase,
  dropDatabase,
};
