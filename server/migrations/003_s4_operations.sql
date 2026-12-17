-- 003_s4_operations.sql · S4 运营闭环
-- 通知 / 寄养日报 / 附加服务 / 运费模板 / 低库存 / 售后 closed / 店员账号状态
-- 约定沿用 001：主键 BIGINT UNSIGNED、金额整数分、DATETIME(UTC)、日期 DATE
--
-- ⚠ 半失败恢复提示：MySQL DDL 会隐式提交，本文件不是原子执行。
-- 若中途失败，请按失败位置手工补齐已建表/列后重跑；无法判断时从备份恢复，
-- 或 DROP DATABASE 后用 db:migrate 全量重建，不要只删除 schema_migrations 记录后重试。

-- ---------- 站内通知（B-16） ----------
CREATE TABLE notifications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  type VARCHAR(30) NOT NULL,
  title VARCHAR(120) NOT NULL,
  body VARCHAR(1000) NOT NULL,
  ref_type VARCHAR(30) NULL,
  ref_id BIGINT UNSIGNED NULL,
  dedupe_key VARCHAR(160) COLLATE utf8mb4_0900_as_cs NOT NULL,
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_notifications_user_dedupe (user_id, dedupe_key),
  KEY idx_notifications_user_read (user_id, read_at, id),
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------- 寄养每日日报（B-17） ----------
CREATE TABLE boarding_daily_reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  report_date DATE NOT NULL,
  content VARCHAR(500) NOT NULL,
  photo_urls JSON NOT NULL,
  eating VARCHAR(10) NULL,
  drinking VARCHAR(10) NULL,
  poop VARCHAR(10) NULL,
  spirit VARCHAR(10) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_daily_reports_booking_date (booking_id, report_date),
  KEY idx_boarding_daily_reports_store (store_id, report_date),
  CONSTRAINT fk_daily_reports_booking FOREIGN KEY (booking_id) REFERENCES boarding_bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_daily_reports_store FOREIGN KEY (store_id) REFERENCES stores (id),
  CONSTRAINT fk_daily_reports_user FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT chk_daily_reports_eating CHECK (eating IS NULL OR eating IN ('good', 'normal', 'poor', 'refused')),
  CONSTRAINT chk_daily_reports_drinking CHECK (drinking IS NULL OR drinking IN ('good', 'normal', 'poor')),
  CONSTRAINT chk_daily_reports_poop CHECK (poop IS NULL OR poop IN ('normal', 'soft', 'hard', 'none')),
  CONSTRAINT chk_daily_reports_spirit CHECK (spirit IS NULL OR spirit IN ('good', 'normal', 'poor'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------- 附加服务目录与预约子项（B-19） ----------
CREATE TABLE boarding_services (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(60) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  pricing_type VARCHAR(20) NOT NULL,
  price_cents BIGINT UNSIGNED NOT NULL,
  pet_species VARCHAR(10) NOT NULL DEFAULT 'all',
  status VARCHAR(10) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_services_name (name),
  CONSTRAINT chk_boarding_services_pricing CHECK (pricing_type IN ('per_stay', 'per_night', 'per_unit')),
  CONSTRAINT chk_boarding_services_species CHECK (pet_species IN ('dog', 'cat', 'other', 'all')),
  CONSTRAINT chk_boarding_services_status CHECK (status IN ('active', 'inactive'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE boarding_order_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_id BIGINT UNSIGNED NOT NULL,
  service_id BIGINT UNSIGNED NULL,
  service_name VARCHAR(60) NOT NULL,
  pricing_type VARCHAR(20) NOT NULL,
  unit_price_cents BIGINT UNSIGNED NOT NULL,
  quantity INT NOT NULL,
  amount_cents BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  KEY idx_boarding_order_items_booking (booking_id),
  CONSTRAINT fk_boarding_order_items_booking FOREIGN KEY (booking_id) REFERENCES boarding_bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_boarding_order_items_service FOREIGN KEY (service_id) REFERENCES boarding_services (id) ON DELETE SET NULL,
  CONSTRAINT chk_boarding_order_items_quantity CHECK (quantity >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE boarding_bookings
  ADD COLUMN services_total_cents BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER room_total_cents;

-- ---------- 运费模板（P-08） ----------
CREATE TABLE freight_templates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(60) NOT NULL,
  calc_type VARCHAR(20) NOT NULL,
  first_unit DECIMAL(8,2) NOT NULL DEFAULT 1.00,
  additional_step DECIMAL(8,2) NOT NULL DEFAULT 1.00,
  first_unit_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  additional_unit_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  free_over_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  status VARCHAR(10) NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_freight_templates_name (name),
  CONSTRAINT chk_freight_templates_type CHECK (calc_type IN ('by_piece', 'by_weight', 'free_over')),
  CONSTRAINT chk_freight_templates_status CHECK (status IN ('active', 'inactive')),
  CONSTRAINT chk_freight_templates_first CHECK (first_unit > 0),
  CONSTRAINT chk_freight_templates_step CHECK (additional_step > 0),
  CONSTRAINT chk_freight_templates_default CHECK (is_default IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE freight_template_regions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  template_id BIGINT UNSIGNED NOT NULL,
  province VARCHAR(40) COLLATE utf8mb4_0900_as_cs NOT NULL,
  surcharge_cents BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_freight_template_regions (template_id, province),
  CONSTRAINT fk_freight_template_regions_template FOREIGN KEY (template_id) REFERENCES freight_templates (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------- 低库存阈值（P-11） ----------
ALTER TABLE products
  ADD COLUMN low_stock_threshold INT NULL AFTER stock,
  ADD COLUMN weight_g INT NOT NULL DEFAULT 0 AFTER shelf_life_days;

-- ---------- 订单运费（P-08） ----------
ALTER TABLE orders
  ADD COLUMN freight_cents BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER total_cents,
  ADD COLUMN province VARCHAR(40) NOT NULL DEFAULT '' AFTER address;

-- ---------- 店员账号状态（G-06） ----------
ALTER TABLE users
  ADD COLUMN status VARCHAR(10) NOT NULL DEFAULT 'active' AFTER role,
  ADD CONSTRAINT chk_users_status CHECK (status IN ('active', 'disabled'));

-- ---------- 售后增强（P-12） ----------
ALTER TABLE after_sales
  ADD COLUMN return_carrier VARCHAR(50) NULL AFTER reject_reason,
  ADD COLUMN return_tracking_no VARCHAR(32) NULL AFTER return_carrier,
  ADD COLUMN evidence_urls JSON NULL AFTER evidence_url,
  ADD COLUMN closed_at DATETIME NULL AFTER cancelled_at;
