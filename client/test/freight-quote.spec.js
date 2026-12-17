import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const push = vi.hoisted(() => vi.fn());

vi.mock('../src/api', () => ({ default: api }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('../src/stores/cart', () => ({
  useCartStore: () => ({
    items: [{ id: 1, name: '鸡肉干', price_cents: 3000, quantity: 2 }],
    count: 2,
    total: 6000,
    refresh: vi.fn(),
    clear: vi.fn(),
  }),
}));

import Checkout from '../src/views/Checkout.vue';
import { getFreightQuote } from '../src/api/freight';
import { freeShippingGap, normalizeFreightQuote } from '../src/utils/freight';

const QUOTE = {
  goods_cents: 6000,
  freight_cents: 800,
  total_cents: 6800,
  free_shipping: false,
  remote: false,
  rule_name: '默认按件运费',
  message: null,
};

describe('运费报价（P-08 / 契约 v3 §8.4）', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    push.mockReset();
    localStorage.clear();
  });

  it('取报价时带 province、goodsCents 与件数', async () => {
    api.get.mockResolvedValue({ ...QUOTE });
    await getFreightQuote({ province: '新疆', goodsCents: 3000, count: 3 });
    expect(api.get).toHaveBeenCalledWith('/freight/quote', {
      params: { province: '新疆', goodsCents: 3000, count: 3 },
    });

    api.get.mockClear();
    await getFreightQuote({ goodsCents: 100 });
    expect(api.get).toHaveBeenCalledWith('/freight/quote', { params: { goodsCents: 100 } });
  });

  it('出参归一：偏远、包邮与提示文案', () => {
    const quote = normalizeFreightQuote({
      ...QUOTE,
      freight_cents: 2200,
      total_cents: 8200,
      remote: true,
      message: '未配置启用的运费模板，当前按免运费处理',
    });
    expect(quote).toMatchObject({
      goodsCents: 6000,
      freightCents: 2200,
      totalCents: 8200,
      freeShipping: false,
      remote: true,
      ruleName: '默认按件运费',
      message: '未配置启用的运费模板，当前按免运费处理',
    });
    expect(normalizeFreightQuote(null)).toBeNull();
  });

  it('包邮差额：有门槛按门槛减商品金额，无门槛返回 null', () => {
    const withFreeOver = normalizeFreightQuote({ ...QUOTE, free_over_cents: 9900 });
    expect(freeShippingGap(withFreeOver)).toBe(3900);
    expect(freeShippingGap(normalizeFreightQuote(QUOTE))).toBeNull();
    expect(
      freeShippingGap(normalizeFreightQuote({ ...QUOTE, freight_cents: 0, free_shipping: true }))
    ).toBe(0);
  });

  it('结算页展示报价与包邮差额', async () => {
    api.get.mockResolvedValue({ ...QUOTE, free_over_cents: 9900 });
    const wrapper = mount(Checkout);
    await flushPromises();
    await nextTick();

    expect(wrapper.text()).toContain('¥8.00');
    expect(wrapper.text()).toContain('再买 ¥39.00 可免运费');
    expect(wrapper.text()).toContain('¥68.00');
  });

  it('报价失败回退说明且不阻塞下单', async () => {
    api.get.mockRejectedValue(new Error('500'));
    api.post.mockResolvedValue({ id: 9 });
    const wrapper = mount(Checkout);
    await flushPromises();
    await nextTick();

    expect(wrapper.text()).toContain('运费暂无法报价');
    expect(wrapper.vm.quoteError).toBe(true);

    wrapper.vm.address = '上海市静安区测试路 1 号';
    wrapper.vm.province = '上海';
    await wrapper.vm.submitOrder();
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith('/orders', {
      address: '上海市静安区测试路 1 号',
      province: '上海',
    });
    expect(push).toHaveBeenCalledWith('/orders/9');
  });
});
