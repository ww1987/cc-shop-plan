-- 008_s5_logistics_change_review.sql · S5 P-09 物流节点 / B-20 寄养改签 / B-21 离店评价
-- 口径：设计稿 v1.2（s5/design-r2）§4.2、§4.5、§5.6 008 明细；契约 v4.2（s5/req-r2）§7/§8/§9。
-- 只建 3 张新表 + 给 orders 加发货列；不改 boarding_bookings 状态机（待补差期间仍 confirmed、房态不变）。
-- 006/007 不阻塞：本文件只引用既有表（orders/users/stores/boarding_bookings/boarding_room_types）。
--
-- ⚠ 半失败恢复提示：MySQL DDL 会隐式提交，本文件不是原子执行。
-- 幂等守卫按设计 §5.2 模板：对象存在即跳过（DO 0），中途失败直接重跑即可补齐。

-- ---------- P-09 物流节点（C-01 补遗表） ----------
CREATE TABLE IF NOT EXISTS order_shipment_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL,
  event_time DATETIME NOT NULL,
  description VARCHAR(200) NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  KEY idx_order_shipment_events_order (order_id, event_time, id),
  CONSTRAINT fk_order_shipment_events_order FOREIGN KEY (order_id)
    REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_order_shipment_events_user FOREIGN KEY (created_by)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT chk_order_shipment_events_desc CHECK (CHAR_LENGTH(description) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------- B-20 改签日志与待补差价 ----------
CREATE TABLE IF NOT EXISTS boarding_booking_changes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  change_no VARCHAR(32) COLLATE utf8mb4_0900_as_cs NOT NULL,
  booking_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  from_store_id BIGINT UNSIGNED NULL,
  to_store_id BIGINT UNSIGNED NULL,
  from_store_name VARCHAR(60) NOT NULL DEFAULT '',
  to_store_name VARCHAR(60) NOT NULL DEFAULT '',
  from_room_type_id BIGINT UNSIGNED NULL,
  to_room_type_id BIGINT UNSIGNED NULL,
  from_room_type_name VARCHAR(60) NOT NULL DEFAULT '',
  to_room_type_name VARCHAR(60) NOT NULL DEFAULT '',
  from_check_in_date DATE NOT NULL,
  from_check_out_date DATE NOT NULL,
  to_check_in_date DATE NOT NULL,
  to_check_out_date DATE NOT NULL,
  from_total_cents BIGINT UNSIGNED NOT NULL,
  to_total_cents BIGINT UNSIGNED NOT NULL,
  diff_cents BIGINT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending_payment',
  reason VARCHAR(200) NOT NULL DEFAULT '',
  created_by BIGINT UNSIGNED NULL,
  expires_at DATETIME NULL,
  applied_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  pending_flag TINYINT GENERATED ALWAYS AS (
    CASE WHEN status = 'pending_payment' THEN 1 ELSE NULL END
  ) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uk_booking_changes_no (change_no),
  UNIQUE KEY uk_booking_changes_pending (booking_id, pending_flag),
  KEY idx_booking_changes_booking (booking_id, id),
  KEY idx_booking_changes_status (status, expires_at),
  CONSTRAINT fk_booking_changes_booking FOREIGN KEY (booking_id)
    REFERENCES boarding_bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_booking_changes_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_booking_changes_from_store FOREIGN KEY (from_store_id)
    REFERENCES stores (id) ON DELETE SET NULL,
  CONSTRAINT fk_booking_changes_to_store FOREIGN KEY (to_store_id)
    REFERENCES stores (id) ON DELETE SET NULL,
  CONSTRAINT fk_booking_changes_from_room FOREIGN KEY (from_room_type_id)
    REFERENCES boarding_room_types (id) ON DELETE SET NULL,
  CONSTRAINT fk_booking_changes_to_room FOREIGN KEY (to_room_type_id)
    REFERENCES boarding_room_types (id) ON DELETE SET NULL,
  CONSTRAINT fk_booking_changes_creator FOREIGN KEY (created_by)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT chk_booking_changes_status CHECK (status IN ('pending_payment', 'applied', 'cancelled')),
  CONSTRAINT chk_booking_changes_dates CHECK (to_check_out_date > to_check_in_date),
  CONSTRAINT chk_booking_changes_diff CHECK (
    CAST(to_total_cents AS SIGNED) - CAST(from_total_cents AS SIGNED) = diff_cents
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------- B-21 离店评价 ----------
CREATE TABLE IF NOT EXISTS boarding_reviews (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  booking_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  store_id BIGINT UNSIGNED NOT NULL,
  rating TINYINT UNSIGNED NOT NULL,
  content VARCHAR(500) NOT NULL DEFAULT '',
  photo_urls JSON NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'visible',
  hidden_reason VARCHAR(200) NULL,
  hidden_by BIGINT UNSIGNED NULL,
  hidden_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  PRIMARY KEY (id),
  UNIQUE KEY uk_boarding_reviews_booking (booking_id),
  KEY idx_boarding_reviews_store (store_id, status, id),
  KEY idx_boarding_reviews_user (user_id, id),
  CONSTRAINT fk_boarding_reviews_booking FOREIGN KEY (booking_id)
    REFERENCES boarding_bookings (id) ON DELETE CASCADE,
  CONSTRAINT fk_boarding_reviews_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_boarding_reviews_store FOREIGN KEY (store_id)
    REFERENCES stores (id) ON DELETE CASCADE,
  CONSTRAINT fk_boarding_reviews_hidden_by FOREIGN KEY (hidden_by)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT chk_boarding_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT chk_boarding_reviews_status CHECK (status IN ('visible', 'hidden'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------- orders 发货信息列（P-09 发货必填；历史已发货订单保持 NULL） ----------
-- 组合 ALTER 按最终态对象（carrier 列）整条判定，存在即整条跳过
SET @ddl := IF(
  EXISTS(
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'orders'
      AND COLUMN_NAME = 'carrier'
  ),
  'DO 0',
  'ALTER TABLE orders
    ADD COLUMN carrier VARCHAR(50) NULL AFTER completed_at,
    ADD COLUMN tracking_no VARCHAR(32) NULL AFTER carrier,
    ADD COLUMN shipped_at DATETIME NULL AFTER tracking_no'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
