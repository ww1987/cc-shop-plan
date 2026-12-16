// 旧 SQLite 结构夹具：仅用于验证「SQLite → MySQL」迁移与对账（M-02）
// 结构与 main@05fb0a6 的 server/src/db.js 保持一致（16 张表）
let DatabaseSync = null;
let sqliteAvailable = false;
try {
  ({ DatabaseSync } = require('node:sqlite'));
  sqliteAvailable = true;
} catch (e) {
  sqliteAvailable = false;
}

const DDL = `
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  store_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE
);
CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  image_url TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  species TEXT NOT NULL DEFAULT 'all',
  stage TEXT NOT NULL DEFAULT 'all',
  brand TEXT NOT NULL DEFAULT '',
  shelf_life_days INTEGER,
  status TEXT NOT NULL DEFAULT 'on_sale',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE cart_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL DEFAULT 1,
  UNIQUE(user_id, product_id)
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending',
  total_amount REAL NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  price REAL NOT NULL,
  quantity INTEGER NOT NULL
);
CREATE TABLE pets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  species TEXT NOT NULL CHECK (species IN ('dog', 'cat', 'other')),
  breed TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT 'unknown' CHECK (gender IN ('male', 'female', 'unknown')),
  birthday TEXT,
  weight_kg REAL,
  neutered INTEGER NOT NULL DEFAULT 0 CHECK (neutered IN (0, 1)),
  vaccinated_until TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE seed_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  business_hours TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE boarding_room_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  pet_species TEXT NOT NULL DEFAULT 'all' CHECK (pet_species IN ('dog', 'cat', 'other', 'all')),
  capacity INTEGER NOT NULL DEFAULT 1,
  daily_price_cents INTEGER NOT NULL,
  area_sqm REAL,
  facilities TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(store_id, name)
);
CREATE TABLE boarding_inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_type_id INTEGER NOT NULL REFERENCES boarding_room_types(id) ON DELETE CASCADE,
  stay_date TEXT NOT NULL,
  total_count INTEGER NOT NULL CHECK (total_count >= 0),
  available_count INTEGER NOT NULL CHECK (available_count >= 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  UNIQUE(room_type_id, stay_date),
  CHECK (available_count <= total_count)
);
CREATE TABLE boarding_cages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_type_id INTEGER NOT NULL REFERENCES boarding_room_types(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'inactive')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_type_id, code)
);
CREATE TABLE boarding_bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_no TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  pet_id INTEGER REFERENCES pets(id) ON DELETE SET NULL,
  store_id INTEGER NOT NULL REFERENCES stores(id),
  room_type_id INTEGER NOT NULL REFERENCES boarding_room_types(id),
  store_name TEXT NOT NULL,
  room_type_name TEXT NOT NULL,
  pet_name TEXT NOT NULL,
  pet_species TEXT NOT NULL,
  check_in_date TEXT NOT NULL,
  check_out_date TEXT NOT NULL,
  nights INTEGER NOT NULL CHECK (nights > 0),
  nightly_price_snapshot TEXT NOT NULL,
  room_total_cents INTEGER NOT NULL CHECK (room_total_cents >= 0),
  deposit_rate REAL NOT NULL,
  deposit_cents INTEGER NOT NULL CHECK (deposit_cents >= 0),
  paid_cents INTEGER NOT NULL DEFAULT 0,
  refund_rate REAL,
  refund_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  pay_deadline_at TEXT NOT NULL,
  paid_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  contact_name TEXT NOT NULL DEFAULT '',
  contact_phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  cage_id INTEGER REFERENCES boarding_cages(id) ON DELETE SET NULL,
  cage_code TEXT,
  store_confirmed_at TEXT,
  store_confirmed_by INTEGER,
  checkin_at TEXT,
  checkin_weight_kg REAL,
  checkin_health TEXT,
  checkin_belongings TEXT,
  checkout_at TEXT,
  actual_check_out_date TEXT,
  overdue_nights INTEGER NOT NULL DEFAULT 0,
  surcharge_cents INTEGER NOT NULL DEFAULT 0,
  balance_cents INTEGER NOT NULL DEFAULT 0,
  balance_paid_cents INTEGER NOT NULL DEFAULT 0,
  settled_at TEXT,
  reject_reason TEXT,
  rejected_at TEXT,
  no_show_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE boarding_cage_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES boarding_bookings(id) ON DELETE CASCADE,
  cage_id INTEGER NOT NULL REFERENCES boarding_cages(id),
  room_type_id INTEGER NOT NULL,
  check_in_date TEXT NOT NULL,
  check_out_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  released_at TEXT,
  released_reason TEXT
);
CREATE TABLE boarding_cage_occupancy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cage_id INTEGER NOT NULL REFERENCES boarding_cages(id) ON DELETE CASCADE,
  stay_date TEXT NOT NULL,
  booking_id INTEGER NOT NULL REFERENCES boarding_bookings(id) ON DELETE CASCADE,
  assignment_id INTEGER NOT NULL REFERENCES boarding_cage_assignments(id) ON DELETE CASCADE,
  UNIQUE(cage_id, stay_date)
);
CREATE TABLE after_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  after_sale_no TEXT NOT NULL UNIQUE,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  item_amount_cents INTEGER NOT NULL CHECK (item_amount_cents >= 0),
  type TEXT NOT NULL CHECK (type IN ('refund_only', 'return_refund')),
  reason TEXT NOT NULL,
  evidence_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'applied',
  refund_cents INTEGER,
  reject_reason TEXT,
  reviewed_by INTEGER,
  reviewed_at TEXT,
  refunded_at TEXT,
  cancelled_at TEXT,
  applied_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

// 每张表至少 1 行，覆盖 16 表行数、金额对账、日期/时间归一化与告警
const DATA = `
INSERT INTO stores (id, name, address, phone, business_hours, description, image_url, status, created_at)
VALUES (1, '旧门店', '旧地址 1 号', '021-0000', '09:00-21:00', '旧库门店', '', 'active', '2026-01-02 03:04:05'),
       (2, '待补全门店', '', '', '', '', '', 'active', '2026-01-02 03:04:05');
INSERT INTO users (id, username, email, password_hash, role, store_id, created_at)
VALUES (1, 'legacy', 'legacy@shop.local', 'hash', 'user', 1, '2026-01-02 03:04:05'),
       (2, 'oldstaff', 'oldstaff@shop.local', 'hash', 'staff', 1, '2026-01-02 03:04:05');
INSERT INTO categories (id, name, slug) VALUES (1, '旧分类', 'legacy-cat');
INSERT INTO products (id, name, description, price, stock, image_url, category_id, species, stage, brand, shelf_life_days, status, created_at)
VALUES (1, '旧商品A', '', 189.9, 10, '', 1, 'dog', 'adult', '旧品牌', 365, 'on_sale', '2026-01-02T03:04:05.000Z'),
       (2, '旧商品B', '', 39.999, 5, '', 1, 'cat', 'all', '', NULL, 'on_sale', '2026-01-02 03:04:05');
INSERT INTO cart_items (id, user_id, product_id, quantity) VALUES (1, 1, 1, 2);
INSERT INTO orders (id, order_no, user_id, status, total_amount, address, completed_at, created_at)
VALUES (1, 'SOLEGACY1', 1, 'completed', 189.9, '旧收货地址', '2026-01-03 04:05:06', '2026-01-02 03:04:05');
INSERT INTO order_items (id, order_id, product_id, product_name, price, quantity)
VALUES (1, 1, 1, '旧商品A', 189.9, 1);
INSERT INTO pets (id, user_id, name, species, breed, gender, birthday, weight_kg, neutered, vaccinated_until, notes, created_at)
VALUES (1, 1, '毛毛', 'dog', '柯基', 'male', '2020-01-01', 5.5, 1, '2027-01-01', '旧备注', '2026-01-02 03:04:05');
INSERT INTO seed_meta (key, value, created_at) VALUES ('legacy_seeded', 'done', '2026-01-02 03:04:05');
INSERT INTO boarding_room_types (id, store_id, name, description, pet_species, capacity, daily_price_cents, area_sqm, facilities, image_url, status, created_at)
VALUES (1, 1, '猫标准间', '', 'cat', 1, 9800, 2.5, '空调', '', 'active', '2026-01-02 03:04:05');
INSERT INTO boarding_inventory (id, room_type_id, stay_date, total_count, available_count, price_cents)
VALUES (1, 1, '2026-12-16', 1, 0, 9800);
INSERT INTO boarding_cages (id, room_type_id, code, name, status, note, created_at)
VALUES (1, 1, '01', '01', 'active', '', '2026-01-02 03:04:05');
INSERT INTO boarding_bookings
  (id, booking_no, user_id, pet_id, store_id, room_type_id, store_name, room_type_name, pet_name, pet_species,
   check_in_date, check_out_date, nights, nightly_price_snapshot, room_total_cents, deposit_rate, deposit_cents,
   paid_cents, refund_rate, refund_cents, status, pay_deadline_at, paid_at, cancelled_at, cancel_reason,
   contact_name, contact_phone, notes, cage_id, cage_code, store_confirmed_at, store_confirmed_by, checkin_at,
   checkin_weight_kg, checkin_health, checkin_belongings, checkout_at, actual_check_out_date, overdue_nights,
   surcharge_cents, balance_cents, balance_paid_cents, settled_at, reject_reason, rejected_at, no_show_at,
   completed_at, created_at, updated_at)
VALUES
  (1, 'BOLEGACY1', 1, 1, 1, 1, '旧门店', '猫标准间', '毛毛', 'dog',
   '2026-12-16', '2026-12-17', 1, '[{"date":"2026-12-16","price_cents":9800}]', 9800, 0.3, 2940,
   2940, NULL, NULL, 'checked_out', '2026-12-15 10:00:00', '2026-12-15 09:00:00', NULL, NULL,
   '旧联系人', '13800000000', '', 1, '01', '2026-12-15 09:30:00', 2, '2026-12-16 09:00:00',
   5.5, '健康', '无', '2026-12-17 09:00:00', '2026-12-17', 0,
   0, 6860, 0, NULL, NULL, NULL, NULL,
   '2026-12-17 09:10:00', '2026-01-02 03:04:05', '2026-12-17 09:10:00');
INSERT INTO boarding_cage_assignments (id, booking_id, cage_id, room_type_id, check_in_date, check_out_date, status, assigned_at, released_at, released_reason)
VALUES (1, 1, 1, 1, '2026-12-16', '2026-12-17', 'released', '2026-12-16 09:00:00', '2026-12-17 09:00:00', 'check_out');
INSERT INTO boarding_cage_occupancy (id, cage_id, stay_date, booking_id, assignment_id)
VALUES (1, 1, '2026-12-16', 1, 1);
INSERT INTO after_sales
  (id, after_sale_no, order_id, order_item_id, user_id, product_id, product_name, quantity, item_amount_cents,
   type, reason, evidence_url, status, refund_cents, reject_reason, reviewed_by, reviewed_at, refunded_at,
   cancelled_at, applied_at, updated_at)
VALUES
  (1, 'ASLEGACY1', 1, 1, 1, 1, '旧商品A', 1, 18990,
   'refund_only', '旧售后', '', 'refunded', 10000, NULL, 2, '2026-01-03 04:00:00', '2026-01-03 05:00:00',
   NULL, '2026-01-03 03:00:00', '2026-01-03 05:00:00');
`;

function createLegacyDb(file) {
  if (!sqliteAvailable) throw new Error('node:sqlite 不可用');
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(DDL);
    db.exec(DATA);
  } finally {
    if (typeof db.close === 'function') db.close();
  }
}

module.exports = { createLegacyDb, sqliteAvailable, LEGACY_TABLE_COUNT: 16 };
