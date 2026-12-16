-- 001_init.sql · CC Shop 16 张表初始结构（MySQL 8.0.30+）
-- 约定：
-- 1) 主键与所有外键列均为 BIGINT UNSIGNED，类型完全一致；
-- 2) 金额列统一为整数分 BIGINT UNSIGNED，比例列 DECIMAL(5,4)；
-- 3) 时间统一 DATETIME + UTC_TIMESTAMP()，日期统一 DATE；
-- 4) 账号/编号列使用 utf8mb4_0900_as_cs，保持大小写敏感；
-- 5) MySQL 无部分唯一索引，售后活跃行用生成列 + 唯一键等价实现。

CREATE TABLE stores (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(60) NOT NULL,
  address VARCHAR(200) NOT NULL DEFAULT '',
  phone VARCHAR(30) NOT NULL DEFAULT '',
  business_hours VARCHAR(60) NOT NULL DEFAULT '',
  description VARCHAR(1000) NOT NULL DEFAULT '',
  image_url VARCHAR(500) NOT NULL DEFAULT '',
  status VARCHAR(10) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_stores_name (name),
  CONSTRAINT chk_stores_status CHECK (status IN ('active', 'inactive'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(20) COLLATE utf8mb4_0900_as_cs NOT NULL,
  email VARCHAR(120) COLLATE utf8mb4_0900_as_cs NOT NULL,
  password_hash VARCHAR(72) NOT NULL,
  role VARCHAR(10) NOT NULL DEFAULT 'user',
  store_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_users_username (username),
  UNIQUE KEY uk_users_email (email),
  KEY idx_users_store (store_id),
  CONSTRAINT fk_users_store FOREIGN KEY (store_id) REFERENCES stores (id),
  CONSTRAINT chk_users_role CHECK (role IN ('user', 'staff', 'admin'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE categories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(50) NOT NULL,
  slug VARCHAR(50) COLLATE utf8mb4_0900_as_cs NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_categories_name (name),
  UNIQUE KEY uk_categories_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE products (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(2000) NOT NULL DEFAULT '',
  price_cents BIGINT UNSIGNED NOT NULL,
  stock INT NOT NULL DEFAULT 0,
  image_url VARCHAR(500) NOT NULL DEFAULT '',
  category_id BIGINT UNSIGNED NULL,
  species VARCHAR(10) NOT NULL DEFAULT 'all',
  stage VARCHAR(10) NOT NULL DEFAULT 'all',
  brand VARCHAR(50) NOT NULL DEFAULT '',
  shelf_life_days INT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'on_sale',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  KEY idx_products_status (status),
  KEY idx_products_category (category_id),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE cart_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  quantity INT NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uk_cart_items_user_product (user_id, product_id),
  KEY idx_cart_items_product (product_id),
  CONSTRAINT fk_cart_items_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_cart_items_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_no VARCHAR(32) COLLATE utf8mb4_0900_as_cs NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  total_cents BIGINT UNSIGNED NOT NULL,
  address VARCHAR(200) NOT NULL DEFAULT '',
  completed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_orders_order_no (order_no),
  KEY idx_orders_user (user_id, id),
  KEY idx_orders_status (status),
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE order_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NULL,
  product_name VARCHAR(120) NOT NULL,
  unit_price_cents BIGINT NOT NULL,
  quantity INT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_order_items_order (order_id),
  KEY idx_order_items_product (product_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE pets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(60) NOT NULL,
  species VARCHAR(10) NOT NULL,
  breed VARCHAR(50) NOT NULL DEFAULT '',
  gender VARCHAR(10) NOT NULL DEFAULT 'unknown',
  birthday DATE NULL,
  weight_kg DECIMAL(6,2) NULL,
  neutered TINYINT(1) NOT NULL DEFAULT 0,
  vaccinated_until DATE NOT NULL,
  notes VARCHAR(500) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  KEY idx_pets_user (user_id),
  CONSTRAINT fk_pets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT chk_pets_species CHECK (species IN ('dog', 'cat', 'other')),
  CONSTRAINT chk_pets_gender CHECK (gender IN ('male', 'female', 'unknown')),
  CONSTRAINT chk_pets_neutered CHECK (neutered IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE seed_meta (
  `key` VARCHAR(64) NOT NULL,
  `value` VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boarding_room_types (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  store_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(1000) NOT NULL DEFAULT '',
  pet_species VARCHAR(10) NOT NULL DEFAULT 'all',
  capacity INT NOT NULL DEFAULT 1,
  daily_price_cents BIGINT UNSIGNED NOT NULL,
  area_sqm DECIMAL(6,2) NULL,
  facilities VARCHAR(300) NOT NULL DEFAULT '',
  image_url VARCHAR(500) NOT NULL DEFAULT '',
  status VARCHAR(10) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_room_types_store_name (store_id, name),
  KEY idx_boarding_room_types_store (store_id),
  CONSTRAINT fk_boarding_room_types_store FOREIGN KEY (store_id) REFERENCES stores (id) ON DELETE CASCADE,
  CONSTRAINT chk_boarding_room_types_species CHECK (pet_species IN ('dog', 'cat', 'other', 'all')),
  CONSTRAINT chk_boarding_room_types_status CHECK (status IN ('active', 'inactive'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boarding_inventory (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_type_id BIGINT UNSIGNED NOT NULL,
  stay_date DATE NOT NULL,
  total_count INT NOT NULL,
  available_count INT NOT NULL,
  price_cents BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_inventory_room_date (room_type_id, stay_date),
  KEY idx_boarding_inventory_date (stay_date),
  CONSTRAINT fk_boarding_inventory_room FOREIGN KEY (room_type_id) REFERENCES boarding_room_types (id) ON DELETE CASCADE,
  CONSTRAINT chk_boarding_inventory_total CHECK (total_count >= 0),
  CONSTRAINT chk_boarding_inventory_available CHECK (available_count >= 0),
  CONSTRAINT chk_boarding_inventory_available_total CHECK (available_count <= total_count)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boarding_cages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_type_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(20) NOT NULL,
  name VARCHAR(40) NOT NULL DEFAULT '',
  status VARCHAR(12) NOT NULL DEFAULT 'active',
  note VARCHAR(200) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_cages_room_code (room_type_id, code),
  KEY idx_boarding_cages_room_status (room_type_id, status),
  CONSTRAINT fk_boarding_cages_room FOREIGN KEY (room_type_id) REFERENCES boarding_room_types (id) ON DELETE CASCADE,
  CONSTRAINT chk_boarding_cages_status CHECK (status IN ('active', 'maintenance', 'inactive'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boarding_bookings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_no VARCHAR(32) COLLATE utf8mb4_0900_as_cs NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  pet_id BIGINT UNSIGNED NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  room_type_id BIGINT UNSIGNED NOT NULL,
  store_name VARCHAR(60) NOT NULL,
  room_type_name VARCHAR(60) NOT NULL,
  pet_name VARCHAR(60) NOT NULL,
  pet_species VARCHAR(10) NOT NULL,
  check_in_date DATE NOT NULL,
  check_out_date DATE NOT NULL,
  nights INT NOT NULL,
  nightly_price_snapshot LONGTEXT NOT NULL,
  room_total_cents BIGINT UNSIGNED NOT NULL,
  deposit_rate DECIMAL(5,4) NOT NULL,
  deposit_cents BIGINT UNSIGNED NOT NULL,
  paid_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  refund_rate DECIMAL(5,4) NULL,
  refund_cents BIGINT UNSIGNED NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending_payment',
  pay_deadline_at DATETIME NOT NULL,
  paid_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  cancel_reason VARCHAR(200) NULL,
  contact_name VARCHAR(30) NOT NULL DEFAULT '',
  contact_phone VARCHAR(20) NOT NULL DEFAULT '',
  notes VARCHAR(200) NOT NULL DEFAULT '',
  cage_id BIGINT UNSIGNED NULL,
  cage_code VARCHAR(20) NULL,
  store_confirmed_at DATETIME NULL,
  store_confirmed_by BIGINT UNSIGNED NULL,
  checkin_at DATETIME NULL,
  checkin_weight_kg DECIMAL(6,2) NULL,
  checkin_health VARCHAR(500) NULL,
  checkin_belongings VARCHAR(500) NULL,
  checkout_at DATETIME NULL,
  actual_check_out_date DATE NULL,
  overdue_nights INT NOT NULL DEFAULT 0,
  surcharge_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  balance_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  balance_paid_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  settled_at DATETIME NULL,
  reject_reason VARCHAR(200) NULL,
  rejected_at DATETIME NULL,
  no_show_at DATETIME NULL,
  completed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_bookings_no (booking_no),
  KEY idx_boarding_bookings_user (user_id, id),
  KEY idx_boarding_bookings_status (status, pay_deadline_at),
  KEY idx_boarding_bookings_pet (pet_id, status),
  KEY idx_boarding_bookings_store (store_id, status),
  CONSTRAINT fk_boarding_bookings_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_boarding_bookings_pet FOREIGN KEY (pet_id) REFERENCES pets (id) ON DELETE SET NULL,
  CONSTRAINT fk_boarding_bookings_store FOREIGN KEY (store_id) REFERENCES stores (id),
  CONSTRAINT fk_boarding_bookings_room FOREIGN KEY (room_type_id) REFERENCES boarding_room_types (id),
  CONSTRAINT fk_boarding_bookings_cage FOREIGN KEY (cage_id) REFERENCES boarding_cages (id) ON DELETE SET NULL,
  CONSTRAINT chk_boarding_bookings_nights CHECK (nights > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boarding_cage_assignments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_id BIGINT UNSIGNED NOT NULL,
  cage_id BIGINT UNSIGNED NOT NULL,
  room_type_id BIGINT UNSIGNED NOT NULL,
  check_in_date DATE NOT NULL,
  check_out_date DATE NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'active',
  assigned_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  released_at DATETIME NULL,
  released_reason VARCHAR(200) NULL,
  PRIMARY KEY (id),
  KEY idx_cage_assignments_cage (cage_id, status, check_in_date),
  KEY idx_cage_assignments_booking (booking_id, status),
  CONSTRAINT fk_cage_assignments_booking FOREIGN KEY (booking_id) REFERENCES boarding_bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_cage_assignments_cage FOREIGN KEY (cage_id) REFERENCES boarding_cages (id),
  CONSTRAINT chk_cage_assignments_status CHECK (status IN ('active', 'released'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boarding_cage_occupancy (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  cage_id BIGINT UNSIGNED NOT NULL,
  stay_date DATE NOT NULL,
  booking_id BIGINT UNSIGNED NOT NULL,
  assignment_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_cage_occupancy_cage_date (cage_id, stay_date),
  KEY idx_cage_occupancy_booking (booking_id),
  KEY idx_cage_occupancy_date (stay_date),
  CONSTRAINT fk_cage_occupancy_cage FOREIGN KEY (cage_id) REFERENCES boarding_cages (id) ON DELETE CASCADE,
  CONSTRAINT fk_cage_occupancy_booking FOREIGN KEY (booking_id) REFERENCES boarding_bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_cage_occupancy_assignment FOREIGN KEY (assignment_id) REFERENCES boarding_cage_assignments (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE after_sales (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  after_sale_no VARCHAR(32) COLLATE utf8mb4_0900_as_cs NOT NULL,
  order_id BIGINT UNSIGNED NOT NULL,
  order_item_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NULL,
  product_name VARCHAR(120) NOT NULL,
  quantity INT NOT NULL,
  item_amount_cents BIGINT UNSIGNED NOT NULL,
  type VARCHAR(20) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  evidence_url VARCHAR(500) NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'applied',
  refund_cents BIGINT UNSIGNED NULL,
  reject_reason VARCHAR(500) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  refunded_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  applied_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  active_item_flag TINYINT GENERATED ALWAYS AS (
    CASE WHEN status IN ('applied', 'approved', 'refunded') THEN 1 ELSE NULL END
  ) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uk_after_sales_no (after_sale_no),
  UNIQUE KEY uk_after_sales_active_item (order_item_id, active_item_flag),
  KEY idx_after_sales_user (user_id, id),
  KEY idx_after_sales_status (status, id),
  CONSTRAINT fk_after_sales_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_after_sales_order_item FOREIGN KEY (order_item_id) REFERENCES order_items (id) ON DELETE CASCADE,
  CONSTRAINT fk_after_sales_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_after_sales_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE SET NULL,
  CONSTRAINT chk_after_sales_type CHECK (type IN ('refund_only', 'return_refund'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
