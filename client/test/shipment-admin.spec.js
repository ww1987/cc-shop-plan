// P-09 管理端发货表单（BC-06）：paid → shipped 必须走发货表单，承运商 + 运单号必填
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPut: vi.fn(),
  shipOrder: vi.fn(),
  message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock('../src/api/index', () => ({ default: { get: mocks.apiGet, put: mocks.apiPut } }));
vi.mock('../src/api/admin', () => ({ shipOrder: mocks.shipOrder }));
vi.mock('element-plus', () => ({ ElMessage: mocks.message }));

import OrderManage from '../src/views/admin/OrderManage.vue';

const ORDER = {
  id: 1,
  order_no: 'CO20261229001',
  status: 'paid',
  total_cents: 18990,
  address: '上海市静安区测试路 1 号',
  items: [{ id: 11, product_name: '测试商品', quantity: 1, unit_price_cents: 18990 }],
  carrier: null,
  tracking_no: null,
  shipped_at: null,
  shipment_events: [],
};

async function mountPage(list = [ORDER]) {
  mocks.apiGet.mockResolvedValue({ list, total: list.length });
  const wrapper = mount(OrderManage);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('BC-06：paid 订单变更状态到 shipped 走发货表单', () => {
  it('shipped 不再直接 PUT /status，而是打开发货对话框', async () => {
    const wrapper = await mountPage();
    await wrapper.vm.changeStatus(ORDER, 'shipped');
    expect(mocks.apiPut).not.toHaveBeenCalled();
    expect(wrapper.vm.shipVisible).toBe(true);
    expect(wrapper.vm.shipOrderRow.id).toBe(ORDER.id);
  });

  it('其它状态流转仍走 PUT /status', async () => {
    const wrapper = await mountPage();
    mocks.apiPut.mockResolvedValue({});
    await wrapper.vm.changeStatus({ ...ORDER, status: 'shipped' }, 'completed');
    expect(mocks.apiPut).toHaveBeenCalledWith('/admin/orders/1/status', { status: 'completed' });
    expect(mocks.message.success).toHaveBeenCalledWith('订单状态已更新');
  });
});

describe('发货表单校验与提交', () => {
  it('承运商与运单号必填，运单号 6~32 位字母数字', async () => {
    const wrapper = await mountPage();
    wrapper.vm.openShip(ORDER);

    wrapper.vm.shipForm.carrier = '';
    wrapper.vm.shipForm.trackingNo = 'SF123456';
    expect(wrapper.vm.validateShipForm()).toBe('请填写快递公司');

    wrapper.vm.shipForm.carrier = '顺丰';
    wrapper.vm.shipForm.trackingNo = '';
    expect(wrapper.vm.validateShipForm()).toBe('请填写运单号');

    wrapper.vm.shipForm.trackingNo = 'SF-123';
    expect(wrapper.vm.validateShipForm()).toBe('运单号必须是 6~32 位字母数字');

    wrapper.vm.shipForm.trackingNo = 'SF12345';
    expect(wrapper.vm.validateShipForm()).toBe('');
  });

  it('校验失败不提交；成功时调用 shipOrder 并刷新列表', async () => {
    const wrapper = await mountPage();
    wrapper.vm.openShip(ORDER);

    wrapper.vm.shipForm.carrier = '顺丰';
    wrapper.vm.shipForm.trackingNo = 'SF123';
    await wrapper.vm.confirmShip();
    expect(mocks.shipOrder).not.toHaveBeenCalled();
    expect(wrapper.vm.shipError).toBe('运单号必须是 6~32 位字母数字');

    wrapper.vm.shipForm.trackingNo = 'SF1234567890';
    wrapper.vm.shipForm.description = '已揽收';
    mocks.shipOrder.mockResolvedValue({});
    await wrapper.vm.confirmShip();
    expect(mocks.shipOrder).toHaveBeenCalledWith(ORDER.id, {
      carrier: '顺丰',
      trackingNo: 'SF1234567890',
      description: '已揽收',
    });
    expect(wrapper.vm.shipVisible).toBe(false);
    expect(mocks.message.success).toHaveBeenCalledWith('发货成功，订单已置为已发货');
    expect(mocks.apiGet).toHaveBeenCalledTimes(2); // mount + 提交后刷新
  });

  it('后端发货失败时展示错误且不关闭对话框', async () => {
    const wrapper = await mountPage();
    wrapper.vm.openShip(ORDER);
    wrapper.vm.shipForm.carrier = '顺丰';
    wrapper.vm.shipForm.trackingNo = 'SF123456';
    mocks.shipOrder.mockRejectedValue({
      response: { status: 400, data: { message: '当前订单状态不可发货' } },
    });
    await wrapper.vm.confirmShip();
    expect(wrapper.vm.shipError).toBe('当前订单状态不可发货');
    expect(wrapper.vm.shipVisible).toBe(true);
  });
});
