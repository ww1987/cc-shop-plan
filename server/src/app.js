const express = require('express');
const cors = require('cors');
const db = require('./db');
const { asyncRoute } = require('./middleware/asyncRoute');

const app = express();

const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // 无 Origin（curl、同源、服务端调用）放行；其余按白名单
      callback(null, !origin || allowedOrigins.includes(origin));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '100kb' }));

// 健康检查：不鉴权、不写日志，供容器与 CI 探针使用
app.get(
  '/api/health',
  asyncRoute(async (req, res) => {
    try {
      const row = await db.get('SELECT UTC_TIMESTAMP() AS now');
      res.json({
        code: 0,
        data: {
          status: 'ok',
          db: 'up',
          version: require('../package.json').version,
          time: row.now,
        },
      });
    } catch (error) {
      res.status(503).json({ code: 503, message: '数据库不可用' });
    }
  })
);

app.use('/api/auth', require('./routes/auth'));
app.use('/api/products', require('./routes/products'));
app.use('/api/categories', require('./routes/categories'));
app.use('/api/cart', require('./routes/cart'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/addresses', require('./routes/addresses'));
app.use('/api/freight', require('./routes/freight'));
app.use('/api/after-sales', require('./routes/afterSales'));
app.use('/api/pets', require('./routes/pets'));
app.use('/api/stores', require('./routes/stores'));
app.use('/api/room-types', require('./routes/roomTypes'));
app.use('/api/boarding', require('./routes/boarding'));
app.use('/api/staff', require('./routes/staff'));
app.use('/api/staff/boarding', require('./routes/staffBoarding'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/admin', require('./routes/admin'));

app.use((req, res) => {
  res.status(404).json({ code: 404, message: '接口不存在' });
});

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ code: 400, message: '请求体不是合法的 JSON' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ code: 413, message: '请求体过大' });
  }
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status >= 500) {
    console.error(err);
    return res.status(500).json({ code: 500, message: '服务器内部错误' });
  }
  res.status(status).json({ code: status, message: err.message, ...(err.data ? { data: err.data } : {}) });
});

module.exports = app;
