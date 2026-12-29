import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const mocks = vi.hoisted(() => ({
  listAddresses: vi.fn(),
  createAddress: vi.fn(),
  updateAddress: vi.fn(),
  deleteAddress: vi.fn(),
  setDefaultAddress: vi.fn(),
  message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  confirm: vi.fn(),
}));

vi.mock('../src/api/addresses', () => mocks);
vi.mock('element-plus', () => ({
  ElMessage: mocks.message,
  ElMessageBox: { confirm: mocks.confirm },
}));

import Addresses from '../src/views/Addresses.vue';

const ADDR = (id, overrides = {}) => ({
  id,
  receiver: '张三',
  phone: '13800138000',
  province: '上海',
  city: '上海市',
  district: '静安区',
  detail: `路 ${id} 号`,
  postal_code: '',
  is_default: id === 1,
  ...overrides,
});

async function mountPage(list) {
  mocks.listAddresses.mockResolvedValue(list);
  const wrapper = mount(Addresses);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('FE-14 地址簿页（最小挂载测试）', () => {
  it('新增：第一条地址自动 isDefault=true，提交载荷与表单一致', async () => {
    const wrapper = await mountPage([]);
    wrapper.vm.openCreate();
    Object.assign(wrapper.vm.form, {
      receiver: '张三',
      phone: '13800138000',
      province: '上海',
      city: '上海市',
      district: '静安区',
      detail: '路 1 号',
      postalCode: '200000',
    });
    mocks.createAddress.mockResolvedValue({ id: 1 });

    await wrapper.vm.save();
    expect(mocks.createAddress).toHaveBeenCalledWith(
      expect.objectContaining({
        receiver: '张三',
        phone: '13800138000',
        detail: '路 1 号',
        postalCode: '200000',
        isDefault: true,
      })
    );
    expect(mocks.message.success).toHaveBeenCalledWith('地址已添加');
    expect(wrapper.vm.dialogVisible).toBe(false);
  });

  it('表单校验复用 validateAddressForm：非法手机号不发请求', async () => {
    const wrapper = await mountPage([]);
    wrapper.vm.openCreate();
    Object.assign(wrapper.vm.form, { receiver: '张三', phone: '138abc', detail: '路 1 号' });

    await wrapper.vm.save();
    expect(mocks.createAddress).not.toHaveBeenCalled();
    expect(wrapper.vm.formError).toBe('手机号格式不正确');
  });

  it('编辑：PUT 载荷携带修改后的字段与保留字段', async () => {
    const addr = ADDR(1);
    const wrapper = await mountPage([addr]);
    wrapper.vm.openEdit(wrapper.vm.addresses[0]);
    wrapper.vm.form.phone = '021-63200000';
    mocks.updateAddress.mockResolvedValue({ ...addr, phone: '021-63200000' });

    await wrapper.vm.save();
    expect(mocks.updateAddress).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ phone: '021-63200000', receiver: '张三' })
    );
    expect(mocks.createAddress).not.toHaveBeenCalled();
  });

  it('删除：确认后调用 DELETE，取消不调用', async () => {
    const addr = ADDR(1);
    const wrapper = await mountPage([addr]);

    mocks.confirm.mockRejectedValueOnce('cancel');
    await wrapper.vm.remove(wrapper.vm.addresses[0]);
    expect(mocks.deleteAddress).not.toHaveBeenCalled();

    mocks.confirm.mockResolvedValueOnce('ok');
    mocks.deleteAddress.mockResolvedValue({ id: 1, deleted: true, default_id: null });
    await wrapper.vm.remove(wrapper.vm.addresses[0]);
    expect(mocks.deleteAddress).toHaveBeenCalledWith(1);
    expect(mocks.message.success).toHaveBeenCalledWith('已删除');
  });

  it('满 20 条时禁用「新增地址」按钮', async () => {
    const list = Array.from({ length: 20 }, (_, i) =>
      ADDR(i + 1, { detail: `测试路 ${i} 号`, is_default: i === 0 })
    );

    // 对照：未满 20 条时没有任何 disabled="true" 的按钮
    const wrapper2 = await mountPage([ADDR(1)]);
    const disabledCount2 = wrapper2
      .findAll('el-button-stub')
      .filter((btn) => btn.attributes('disabled') === 'true').length;
    expect(disabledCount2).toBe(0);

    const wrapper1 = await mountPage(list);
    const disabledCount1 = wrapper1
      .findAll('el-button-stub')
      .filter((btn) => btn.attributes('disabled') === 'true').length;
    expect(disabledCount1).toBe(1);
  });
});
