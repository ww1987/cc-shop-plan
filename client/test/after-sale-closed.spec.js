import { describe, expect, it } from 'vitest';
import {
  AFTER_SALE_ACTIVE,
  AFTER_SALE_FILTERS,
  AFTER_SALE_FREIGHT_NOTE,
  afterSaleStatusMap,
  canApplyAfterSale,
} from '../src/utils/afterSale';

const order = { status: 'paid' };

describe('售后 closed 终态与重新申请（P-12 / AC-AS-14）', () => {
  it('状态映射与筛选包含 closed', () => {
    expect(afterSaleStatusMap.closed.label).toBe('已关闭');
    expect(AFTER_SALE_FILTERS.some((item) => item.value === 'closed')).toBe(true);
    expect(AFTER_SALE_ACTIVE).not.toContain('closed');
  });

  it('closed 不占用名额，允许同一订单行重新申请', () => {
    expect(canApplyAfterSale(order, { after_sale: { status: 'closed' } }).ok).toBe(true);
    expect(canApplyAfterSale(order, { after_sale: { status: 'refunded' } }).ok).toBe(false);
    expect(canApplyAfterSale(order, { after_sale: { status: 'applied' } }).ok).toBe(false);
    expect(canApplyAfterSale(order, { after_sale: { status: 'rejected' } }).ok).toBe(true);
  });

  it('退款口径说明运费不退', () => {
    expect(AFTER_SALE_FREIGHT_NOTE).toContain('运费不在退款范围内');
  });
});
