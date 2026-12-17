// 低库存预警（P-11 / BE-24）：全局默认 10 + 商品级覆盖；stock ≤ threshold 即预警
export const DEFAULT_LOW_STOCK_THRESHOLD = 10;

// 商品级阈值优先，缺失/非法时回退全局默认
export function lowStockThreshold(product, fallback = DEFAULT_LOW_STOCK_THRESHOLD) {
  const raw = product?.low_stock_threshold;
  if (raw === undefined || raw === null || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

// 已下架/删除商品不计入预警
export function isLowStock(product, fallback = DEFAULT_LOW_STOCK_THRESHOLD) {
  if (!product) return false;
  if (product.status && product.status !== 'on_sale') return false;
  return Number(product.stock || 0) <= lowStockThreshold(product, fallback);
}

// 缺口 = 阈值 − 库存，用于排序与高亮文案
export function stockGap(product, fallback = DEFAULT_LOW_STOCK_THRESHOLD) {
  const gap = lowStockThreshold(product, fallback) - Number(product.stock || 0);
  return gap > 0 ? gap : 0;
}
