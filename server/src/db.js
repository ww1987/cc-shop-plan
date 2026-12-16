const path = require('path');
const Database = require('better-sqlite3');

// 数据库路径可注入（测试用独立库 / :memory:），默认仍为 server/shop.db
const dbFile = process.env.DB_PATH || path.join(__dirname, '..', 'shop.db');
const db = new Database(dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  image_url TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cart_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL DEFAULT 1,
  UNIQUE(user_id, product_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending',
  total_amount REAL NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  price REAL NOT NULL,
  quantity INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pets (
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
`);

// 增量迁移：旧库补上宠物垂类字段，不重建表、不丢数据
const productColumns = new Set(
  db.prepare('PRAGMA table_info(products)').all().map((column) => column.name)
);
const productMigrations = [
  ['species', "species TEXT NOT NULL DEFAULT 'all'"],
  ['stage', "stage TEXT NOT NULL DEFAULT 'all'"],
  ['brand', "brand TEXT NOT NULL DEFAULT ''"],
  ['shelf_life_days', 'shelf_life_days INTEGER'],
  ['status', "status TEXT NOT NULL DEFAULT 'on_sale'"],
];
for (const [column, ddl] of productMigrations) {
  if (!productColumns.has(column)) {
    db.exec(`ALTER TABLE products ADD COLUMN ${ddl}`);
  }
}

db.exec(`
-- 种子迁移标记：避免重启时重复补数据 / 覆盖管理员的删除意图
CREATE TABLE IF NOT EXISTS seed_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stores (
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

CREATE TABLE IF NOT EXISTS boarding_room_types (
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

CREATE TABLE IF NOT EXISTS boarding_inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_type_id INTEGER NOT NULL REFERENCES boarding_room_types(id) ON DELETE CASCADE,
  stay_date TEXT NOT NULL,
  total_count INTEGER NOT NULL CHECK (total_count >= 0),
  available_count INTEGER NOT NULL CHECK (available_count >= 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  UNIQUE(room_type_id, stay_date),
  CHECK (available_count <= total_count)
);

CREATE TABLE IF NOT EXISTS boarding_cages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_type_id INTEGER NOT NULL REFERENCES boarding_room_types(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'inactive')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_type_id, code)
);

CREATE TABLE IF NOT EXISTS boarding_bookings (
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

CREATE TABLE IF NOT EXISTS boarding_cage_assignments (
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

-- 笼位逐晚占用：UNIQUE(cage_id, stay_date) 作为「同一笼位同一晚只能一人」的数据库兜底（BR-11/AC-B-18）
CREATE TABLE IF NOT EXISTS boarding_cage_occupancy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cage_id INTEGER NOT NULL REFERENCES boarding_cages(id) ON DELETE CASCADE,
  stay_date TEXT NOT NULL,
  booking_id INTEGER NOT NULL REFERENCES boarding_bookings(id) ON DELETE CASCADE,
  assignment_id INTEGER NOT NULL REFERENCES boarding_cage_assignments(id) ON DELETE CASCADE,
  UNIQUE(cage_id, stay_date)
);

CREATE TABLE IF NOT EXISTS after_sales (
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
`);

// 增量迁移：切片 2 建好的库补上切片 3 字段与门店归属，不重建表
const bookingColumns = new Set(
  db.prepare('PRAGMA table_info(boarding_bookings)').all().map((column) => column.name)
);
const bookingMigrations = [
  ['cage_id', 'cage_id INTEGER REFERENCES boarding_cages(id) ON DELETE SET NULL'],
  ['cage_code', 'cage_code TEXT'],
  ['store_confirmed_at', 'store_confirmed_at TEXT'],
  ['store_confirmed_by', 'store_confirmed_by INTEGER'],
  ['checkin_at', 'checkin_at TEXT'],
  ['checkin_weight_kg', 'checkin_weight_kg REAL'],
  ['checkin_health', 'checkin_health TEXT'],
  ['checkin_belongings', 'checkin_belongings TEXT'],
  ['checkout_at', 'checkout_at TEXT'],
  ['actual_check_out_date', 'actual_check_out_date TEXT'],
  ['overdue_nights', 'overdue_nights INTEGER NOT NULL DEFAULT 0'],
  ['surcharge_cents', 'surcharge_cents INTEGER NOT NULL DEFAULT 0'],
  ['balance_cents', 'balance_cents INTEGER NOT NULL DEFAULT 0'],
  ['balance_paid_cents', 'balance_paid_cents INTEGER NOT NULL DEFAULT 0'],
  ['settled_at', 'settled_at TEXT'],
  ['reject_reason', 'reject_reason TEXT'],
  ['rejected_at', 'rejected_at TEXT'],
  ['no_show_at', 'no_show_at TEXT'],
  ['completed_at', 'completed_at TEXT'],
];
for (const [column, ddl] of bookingMigrations) {
  if (!bookingColumns.has(column)) {
    db.exec(`ALTER TABLE boarding_bookings ADD COLUMN ${ddl}`);
  }
}

const userColumns = new Set(
  db.prepare('PRAGMA table_info(users)').all().map((column) => column.name)
);
if (!userColumns.has('store_id')) {
  db.exec('ALTER TABLE users ADD COLUMN store_id INTEGER REFERENCES stores(id)');
}

// 切片 4：订单完成时间（售后 7 天时限基准），旧库按创建时间兜底回填
const orderColumns = new Set(
  db.prepare('PRAGMA table_info(orders)').all().map((column) => column.name)
);
if (!orderColumns.has('completed_at')) {
  db.exec('ALTER TABLE orders ADD COLUMN completed_at TEXT');
}
// 每次启动兜底回填：已完成但缺少完成时间的订单按创建时间计，避免售后 7 天时限失效（AC-AS-01）
db.exec("UPDATE orders SET completed_at = created_at WHERE status = 'completed' AND completed_at IS NULL");

db.exec(`
CREATE INDEX IF NOT EXISTS idx_pets_user_id ON pets(user_id);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_room_types_store ON boarding_room_types(store_id);
CREATE INDEX IF NOT EXISTS idx_boarding_inventory_date ON boarding_inventory(stay_date);
CREATE INDEX IF NOT EXISTS idx_boarding_bookings_user ON boarding_bookings(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_boarding_bookings_status ON boarding_bookings(status, pay_deadline_at);
CREATE INDEX IF NOT EXISTS idx_boarding_bookings_pet ON boarding_bookings(pet_id, status);
CREATE INDEX IF NOT EXISTS idx_boarding_bookings_store ON boarding_bookings(store_id, status);
CREATE INDEX IF NOT EXISTS idx_boarding_cages_room_type ON boarding_cages(room_type_id, status);
CREATE INDEX IF NOT EXISTS idx_cage_assignments_cage ON boarding_cage_assignments(cage_id, status, check_in_date);
CREATE INDEX IF NOT EXISTS idx_cage_assignments_booking ON boarding_cage_assignments(booking_id, status);
CREATE INDEX IF NOT EXISTS idx_cage_occupancy_booking ON boarding_cage_occupancy(booking_id);
CREATE INDEX IF NOT EXISTS idx_cage_occupancy_date ON boarding_cage_occupancy(stay_date);
CREATE INDEX IF NOT EXISTS idx_after_sales_user ON after_sales(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_after_sales_status ON after_sales(status, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_after_sales_active_item ON after_sales(order_item_id)
  WHERE status IN ('applied', 'approved', 'refunded');
`);

// 每次启动为 active 笼位占用幂等补齐逐晚行：兼容「部分已回填」的历史库，保证唯一约束始终生效
const activeAssignments = db
  .prepare(
    `SELECT id, booking_id, cage_id, check_in_date, check_out_date
     FROM boarding_cage_assignments WHERE status = 'active'`
  )
  .all();
if (activeAssignments.length) {
  const insertOccupancy = db.prepare(
    `INSERT OR IGNORE INTO boarding_cage_occupancy (cage_id, stay_date, booking_id, assignment_id)
     VALUES (?, ?, ?, ?)`
  );
  const backfill = db.transaction(() => {
    for (const assignment of activeAssignments) {
      let date = assignment.check_in_date;
      while (date < assignment.check_out_date) {
        insertOccupancy.run(assignment.cage_id, date, assignment.booking_id, assignment.id);
        const [year, month, day] = date.split('-').map(Number);
        date = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
      }
    }
  });
  backfill();
}

module.exports = db;
