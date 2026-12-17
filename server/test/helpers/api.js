// 测试用 API 夹具：统一登录、建数据、断言前的公共调用
const request = require('supertest');
const app = require('../../src/app');
const B = require('../../src/services/boarding');

// T-08：整轮测试共用同一个「今天」，配合 env.js 冻结的 Date.now 消除跨午夜 flake
const TODAY = B.shanghaiToday();
const today = () => TODAY;
const addDays = (date, days) => B.addDays(date, days);
const auth = (token) => ({ Authorization: `Bearer ${token}` });

async function login(username, password) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  if (res.status !== 200) throw new Error(`登录失败 ${username}: ${res.status} ${res.text}`);
  return res.body.data.token;
}

let seq = 0;

// 每个用例用独立账号，避免购物车/订单/预约互相干扰
async function newUser() {
  seq += 1;
  const username = `t${String(Date.now()).slice(-8)}${String(seq).padStart(2, '0')}`;
  const res = await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@test.local`, password: 'pass1234' });
  if (res.status !== 200) throw new Error(`注册失败: ${res.status} ${res.text}`);
  return { token: res.body.data.token, user: res.body.data.user, username };
}

async function createProduct(adminToken, { name = '测试商品', price = 10, stock = 10, ...rest } = {}) {
  const res = await request(app)
    .post('/api/admin/products')
    .set(auth(adminToken))
    .send({ name, price, stock, ...rest });
  if (res.status !== 200) throw new Error(`创建商品失败: ${res.status} ${res.text}`);
  return res.body.data;
}

async function addToCart(token, productId, quantity = 1) {
  const res = await request(app).post('/api/cart').set(auth(token)).send({ productId, quantity });
  if (res.status !== 200) throw new Error(`加入购物车失败: ${res.status} ${res.text}`);
  return res.body.data;
}

const createOrder = (token, address = '上海市静安区测试路 1 号') =>
  request(app).post('/api/orders').set(auth(token)).send({ address });

async function createPet(token, overrides = {}) {
  const res = await request(app)
    .post('/api/pets')
    .set(auth(token))
    .send({
      name: '毛毛',
      species: 'dog',
      vaccinated_until: addDays(today(), 200),
      ...overrides,
    });
  if (res.status !== 200) throw new Error(`创建宠物失败: ${res.status} ${res.text}`);
  return res.body.data;
}

let roomSeq = 0;
async function createRoomType(
  adminToken,
  { storeId = 1, name, cageCount = 1, openDays = 30, price = 100, species = 'all' } = {}
) {
  roomSeq += 1;
  const res = await request(app)
    .post('/api/admin/boarding/room-types')
    .set(auth(adminToken))
    .send({
      storeId,
      name: name || `测试房型${Date.now()}${roomSeq}`,
      petSpecies: species,
      capacity: 1,
      dailyPrice: price,
      cageCount,
      openDays,
    });
  if (res.status !== 200) throw new Error(`创建房型失败: ${res.status} ${res.text}`);
  return res.body.data;
}

async function listCages(adminToken, roomTypeId) {
  const res = await request(app)
    .get('/api/admin/boarding/cages')
    .query({ roomTypeId })
    .set(auth(adminToken));
  if (res.status !== 200) throw new Error(`查询笼位失败: ${res.status} ${res.text}`);
  return res.body.data.list;
}

const createBooking = (
  token,
  {
    roomTypeId,
    petId,
    checkIn = today(),
    checkOut,
    contactName = '张三',
    contactPhone = '13800000000',
    services,
  }
) =>
  request(app)
    .post('/api/boarding/bookings')
    .set(auth(token))
    .send({
      roomTypeId,
      petId,
      checkInDate: checkIn,
      checkOutDate: checkOut,
      contactName,
      contactPhone,
      ...(services ? { services } : {}),
    });

async function createPaidBooking(token, options) {
  const res = await createBooking(token, options);
  if (res.status !== 200) throw new Error(`创建预约失败: ${res.status} ${res.text}`);
  const id = res.body.data.id;
  const pay = await request(app).post(`/api/boarding/bookings/${id}/pay`).set(auth(token));
  if (pay.status !== 200) throw new Error(`支付定金失败: ${pay.status} ${pay.text}`);
  return pay.body.data;
}

const payBooking = (token, id) =>
  request(app).post(`/api/boarding/bookings/${id}/pay`).set(auth(token));

async function inventory(adminToken, roomTypeId, from = today(), to = addDays(today(), 9)) {
  const res = await request(app)
    .get('/api/admin/boarding/inventory')
    .query({ roomTypeId, from, to })
    .set(auth(adminToken));
  if (res.status !== 200) throw new Error(`查询房态失败: ${res.status} ${res.text}`);
  return res.body.data;
}

const inventoryByDate = (data) => new Map(data.days.map((day) => [day.date, day]));

module.exports = {
  request,
  app,
  B,
  auth,
  today,
  addDays,
  login,
  newUser,
  createProduct,
  addToCart,
  createOrder,
  createPet,
  createRoomType,
  listCages,
  createBooking,
  createPaidBooking,
  payBooking,
  inventory,
  inventoryByDate,
};
