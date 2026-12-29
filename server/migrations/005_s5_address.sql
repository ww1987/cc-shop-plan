-- 005_s5_address.sql · S5 P-08 地址簿与订单地址快照（BE-20）
-- 口径：设计稿 v1.2（s5/design-r2）§4.4.3 user_addresses、§5.3 005 明细、§5.2 幂等守卫模板。
-- 历史订单不回填收件人/电话，保留原 address 文本；address_id 为 NULL（§5.10）。
--
-- ⚠ 半失败恢复提示：MySQL DDL 会隐式提交，本文件不是原子执行。
-- 幂等守卫按 §5.2 模板：对象存在即跳过（DO 0），中途失败直接重跑即可补齐。

-- ---------- 收货地址簿（P-08 最小版） ----------
CREATE TABLE IF NOT EXISTS user_addresses (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  receiver VARCHAR(40) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  province VARCHAR(40) NOT NULL DEFAULT '',
  city VARCHAR(40) NOT NULL DEFAULT '',
  district VARCHAR(40) NOT NULL DEFAULT '',
  detail VARCHAR(120) NOT NULL,
  postal_code VARCHAR(10) NOT NULL DEFAULT '',
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
  default_flag TINYINT GENERATED ALWAYS AS (
    CASE WHEN is_default = 1 THEN 1 ELSE NULL END
  ) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uk_user_addresses_default (user_id, default_flag),
  KEY idx_user_addresses_user (user_id, id),
  CONSTRAINT fk_user_addresses_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT chk_user_addresses_default CHECK (is_default IN (0, 1)),
  CONSTRAINT chk_user_addresses_receiver CHECK (CHAR_LENGTH(receiver) > 0),
  CONSTRAINT chk_user_addresses_detail CHECK (CHAR_LENGTH(detail) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ---------- orders 收件人/地址簿快照列 + address 扩到 300 ----------
-- 组合 ALTER 按最终态对象（address_id 列）整条判定，存在即整条跳过
SET @ddl := IF(
  EXISTS(
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'orders'
      AND COLUMN_NAME = 'address_id'
  ),
  'DO 0',
  'ALTER TABLE orders
    ADD COLUMN receiver_name VARCHAR(40) NOT NULL DEFAULT '''' AFTER address,
    ADD COLUMN receiver_phone VARCHAR(20) NOT NULL DEFAULT '''' AFTER receiver_name,
    ADD COLUMN address_id BIGINT UNSIGNED NULL AFTER receiver_phone,
    ADD KEY idx_orders_address (address_id),
    MODIFY COLUMN address VARCHAR(300) NOT NULL DEFAULT '''''
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------- address_id 外键（user_addresses 已存在，删除地址簿不破坏订单快照） ----------
SET @ddl := IF(
  EXISTS(
    SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'orders'
      AND CONSTRAINT_NAME = 'fk_orders_address'
  ),
  'DO 0',
  'ALTER TABLE orders ADD CONSTRAINT fk_orders_address FOREIGN KEY (address_id) REFERENCES user_addresses (id) ON DELETE SET NULL'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
