const path = require('path');
const Database = require('better-sqlite3');

const db = new Database(path.join(__dirname, '..', 'shop.db'));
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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

db.exec(`
CREATE INDEX IF NOT EXISTS idx_pets_user_id ON pets(user_id);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
CREATE INDEX IF NOT EXISTS idx_room_types_store ON boarding_room_types(store_id);
CREATE INDEX IF NOT EXISTS idx_boarding_inventory_date ON boarding_inventory(stay_date);
CREATE INDEX IF NOT EXISTS idx_boarding_bookings_user ON boarding_bookings(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_boarding_bookings_status ON boarding_bookings(status, pay_deadline_at);
CREATE INDEX IF NOT EXISTS idx_boarding_bookings_pet ON boarding_bookings(pet_id, status);
`);

module.exports = db;
