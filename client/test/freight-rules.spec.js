import { describe, expect, it } from 'vitest';
import { FREIGHT_NOTE, freightText, orderFreight } from '../src/utils/freight';

describe('订单运费拆分（P-08 / 契约 v3 §8）', () => {
  it('优先使用后端 goods_cents，总额 = 商品 + 运费', () => {
    const data = orderFreight({ goods_cents: 30000, freight_cents: 1400, total_cents: 31400 });
    expect(data).toEqual({ goodsCents: 30000, freightCents: 1400, totalCents: 31400 });
  });

  it('历史订单缺少 goods_cents 时按 total − freight 回退', () => {
    expect(orderFreight({ total_cents: 9900, freight_cents: 0 })).toEqual({
      goodsCents: 9900,
      freightCents: 0,
      totalCents: 9900,
    });
    expect(orderFreight({ total_cents: 6770, freight_cents: 800 }).goodsCents).toBe(5970);
  });

  it('运费为 0 展示免运费，否则展示金额', () => {
    expect(freightText({ freight_cents: 0, total_cents: 9900 })).toBe('免运费');
    expect(freightText({ freight_cents: 800, total_cents: 6770 })).toBe('¥8.00');
  });

  it('退款口径说明不退运费', () => {
    expect(FREIGHT_NOTE).toContain('不退运费');
  });
});
