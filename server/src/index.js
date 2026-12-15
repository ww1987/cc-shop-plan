const app = require('./app');
require('./seed')();

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Shop API running at http://localhost:${PORT}`);
});
