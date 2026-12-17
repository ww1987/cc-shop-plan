-- 004_s4_integrity.sql · S4 审计 G-2/G-3：商品重量与低库存阈值非负约束
--
-- ⚠ 半失败恢复提示：MySQL DDL 会隐式提交，本文件不是原子执行。
-- 若中途失败，请按失败位置手工补齐约束后重跑；无法判断时从备份恢复，
-- 或 DROP DATABASE 后用 db:migrate 全量重建，不要只删除 schema_migrations 记录后重试。
ALTER TABLE products
  ADD CONSTRAINT chk_products_weight_g CHECK (weight_g >= 0),
  ADD CONSTRAINT chk_products_low_stock_threshold
    CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0);
