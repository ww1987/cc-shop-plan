-- 002: 金额/数量列的无符号与 CHECK 约束（S1-D2 / M-12）
-- 说明：MySQL DDL 自动提交；本迁移若中途失败且版本未记录，需按 README「迁移半失败」步骤重建库。

ALTER TABLE order_items
  MODIFY COLUMN unit_price_cents BIGINT UNSIGNED NOT NULL,
  ADD CONSTRAINT chk_order_items_quantity CHECK (quantity > 0),
  ADD CONSTRAINT chk_order_items_price CHECK (unit_price_cents >= 0);

ALTER TABLE cart_items
  ADD CONSTRAINT chk_cart_items_quantity CHECK (quantity > 0);

ALTER TABLE products
  ADD CONSTRAINT chk_products_stock CHECK (stock >= 0);

ALTER TABLE orders
  ADD CONSTRAINT chk_orders_total CHECK (total_cents >= 0);

ALTER TABLE after_sales
  ADD CONSTRAINT chk_after_sales_item_amount CHECK (item_amount_cents >= 0),
  ADD CONSTRAINT chk_after_sales_refund CHECK (refund_cents >= 0);
