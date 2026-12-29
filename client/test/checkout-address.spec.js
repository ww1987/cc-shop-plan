import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const mocks = vi.hoisted(() => ({
  api: { post: vi.fn() },
  listAddresses: vi.fn(),
  getFreightQuote: vi.fn(),
  cart: {
    items: [{ id: 1, name: '测试商品', price_cents: 1000, quantity: 2, weight_g: 0 }],
    total: 2000,
    count: 2,
    refresh: vi.fn(),
    clear: vi.fn(),
  },
  push: vi.fn(),
}));

vi.mock('../src/api/index', () => ({ default: mocks.api }));
vi.mock('../src/api/addresses', () => ({ listAddresses: mocks.listAddresses }));
vi.mock('../src/api/freight', () => ({ getFreightQuote: mocks.getFreightQuote }));
vi.mock('../src/stores/cart', () => ({ useCartStore: () => mocks.cart }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: mocks.push }) }));

import Checkout from '../src/views/Checkout.vue';

const ADDRESSES = [
  {
    id: 5,
    receiver: '张三',
    phone: '13800138000',
    province: '广东',
    city: '深圳市',
    district: '南山区',
    detail: '科技园 8 号',
    postal_code: '',
    is_default: true,
  },
  {
    id: 6,
    receiver: '李四',
    phone: '13900139000',
    province: '上海',
    city: '上海市',
    district: '静安区',
    detail: '路 2 号',
    postal_code: '',
    is_default: false,
  },
];

async function mountCheckout() {
  const wrapper = mount(Checkout);
  await flushPromises();
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  // 运费报价不在本组用例范围内，统一失败走「提交时按模板计算」兜底
  mocks.getFreightQuote.mockRejectedValue(new Error('quote skipped'));
});

describe('FE-14 结算页地址选择（契约 v4.1 §4.3）', () => {
  it('默认选中默认地址，报价省份同步为地址省，提交只带 addressId', async () => {
    mocks.listAddresses.mockResolvedValue(ADDRESSES);
    mocks.api.post.mockResolvedValue({ id: 1 });
    const wrapper = await mountCheckout();

    expect(wrapper.vm.selectedId).toBe(5);
    expect(wrapper.vm.quoteProvince).toBe('广东');

    await wrapper.vm.submitOrder();
    expect(mocks.api.post).toHaveBeenCalledWith('/orders', { addressId: 5 });
    expect(mocks.cart.clear).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith('/orders/1');
  });

  it('切到「使用新地址」后提交手填 address + province，省份不残留地址簿值', async () => {
    mocks.listAddresses.mockResolvedValue(ADDRESSES);
    mocks.api.post.mockResolvedValue({ id: 2 });
    const wrapper = await mountCheckout();

    wrapper.vm.selectManual();
    expect(wrapper.vm.selectedId).toBeNull();
    expect(wrapper.vm.quoteProvince).not.toBe('广东');

    wrapper.vm.address = '手填地址 12 号';
    wrapper.vm.province = '浙江';
    await wrapper.vm.submitOrder();
    expect(mocks.api.post).toHaveBeenCalledWith('/orders', {
      address: '手填地址 12 号',
      province: '浙江',
    });
  });

  it('未选地址且未填手填地址时拦截提交，不发请求', async () => {
    mocks.listAddresses.mockResolvedValue([]);
    const wrapper = await mountCheckout();

    await wrapper.vm.submitOrder();
    expect(mocks.api.post).not.toHaveBeenCalled();
  });

  it('地址簿加载失败回退手填，不渲染「还没有地址」空态', async () => {
    mocks.listAddresses.mockRejectedValue(new Error('boom'));
    const wrapper = await mountCheckout();

    expect(wrapper.vm.selectedId).toBeNull();
    expect(wrapper.vm.addrLoadError).toBe(true);
    expect(wrapper.find('.addr-empty-hint').exists()).toBe(false);

    wrapper.vm.address = '手填地址';
    wrapper.vm.province = '浙江';
    await wrapper.vm.submitOrder();
    expect(mocks.api.post).toHaveBeenCalledWith('/orders', {
      address: '手填地址',
      province: '浙江',
    });
  });
});
