import { describe, expect, it } from 'vitest';
import { DEFAULT_LOW_STOCK_THRESHOLD, isLowStock, lowStockThreshold, stockGap } from '../src/utils/stock';

describe('低库存标记（P-11 / AC-P-10~12）', () => {
  it('等于阈值也预警，高于阈值不预警', () => {
    expect(DEFAULT_LOW_STOCK_THRESHOLD).toBe(10);
    expect(isLowStock({ stock: 10, status: 'on_sale' })).toBe(true);
    expect(isLowStock({ stock: 11, status: 'on_sale' })).toBe(false);
    expect(stockGap({ stock: 4, status: 'on_sale' })).toBe(6);
  });

  it('商品级阈值覆盖全局默认', () => {
    expect(lowStockThreshold({ low_stock_threshold: 3 })).toBe(3);
    expect(isLowStock({ stock: 5, low_stock_threshold: 5, status: 'on_sale' })).toBe(true);
    expect(isLowStock({ stock: 5, low_stock_threshold: 4, status: 'on_sale' })).toBe(false);
    expect(lowStockThreshold({ low_stock_threshold: null })).toBe(DEFAULT_LOW_STOCK_THRESHOLD);
  });

  it('已下架商品不计入预警', () => {
    expect(isLowStock({ stock: 0, status: 'off_shelf' })).toBe(false);
    expect(isLowStock({ stock: 0, status: 'on_sale' })).toBe(true);
  });
});
