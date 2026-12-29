import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../src/api/index', () => ({ default: mocks }));

import {
  createAddress,
  deleteAddress,
  listAddresses,
  setDefaultAddress,
  updateAddress,
} from '../src/api/addresses';
import { addressFullText, receiverSnapshotText, validateAddressForm } from '../src/utils/address';

const validForm = {
  receiver: '张三',
  phone: '13800138000',
  province: '上海',
  city: '上海市',
  district: '静安区',
  detail: '测试路 1 号 101 室',
  postalCode: '200000',
  isDefault: false,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('地址表单校验（契约 v4.1 §4.1，与后端 400 文案一致）', () => {
  it('完整合法表单通过校验', () => {
    expect(validateAddressForm(validForm)).toBe('');
  });

  it('手机号允许 6~20 位数字、加号、连字符', () => {
    expect(validateAddressForm({ ...validForm, phone: '13800138000' })).toBe('');
    expect(validateAddressForm({ ...validForm, phone: '+86-138-0013-8000' })).toBe('');
    expect(validateAddressForm({ ...validForm, phone: '12345' })).toBe('手机号格式不正确');
    expect(validateAddressForm({ ...validForm, phone: '1380013800' + '1'.repeat(11) })).toBe(
      '手机号格式不正确'
    );
    expect(validateAddressForm({ ...validForm, phone: '138abc0000' })).toBe('手机号格式不正确');
    expect(validateAddressForm({ ...validForm, phone: '' })).toBe('手机号格式不正确');
  });

  it('收货人必填且 ≤ 40 字', () => {
    expect(validateAddressForm({ ...validForm, receiver: '' })).toBe('收货人不能为空');
    expect(validateAddressForm({ ...validForm, receiver: '张'.repeat(41) })).toBe(
      '收货人不能超过 40 个字符'
    );
  });

  it('省/市/区 ≤ 40 字，详细地址必填且 ≤ 120 字，邮编 ≤ 10 字', () => {
    expect(validateAddressForm({ ...validForm, province: '省'.repeat(41) })).toBe(
      '省份不能超过 40 个字符'
    );
    expect(validateAddressForm({ ...validForm, city: '市'.repeat(41) })).toBe(
      '城市不能超过 40 个字符'
    );
    expect(validateAddressForm({ ...validForm, district: '区'.repeat(41) })).toBe(
      '区县不能超过 40 个字符'
    );
    expect(validateAddressForm({ ...validForm, detail: '' })).toBe('详细地址不能为空');
    expect(validateAddressForm({ ...validForm, detail: '路'.repeat(121) })).toBe(
      '详细地址不能超过 120 个字符'
    );
    expect(validateAddressForm({ ...validForm, postalCode: '1'.repeat(11) })).toBe(
      '邮编不能超过 10 个字符'
    );
  });
});

describe('地址快照文本（与后端下单快照口径一致）', () => {
  it('province + city + district + detail 依次拼接', () => {
    expect(addressFullText(validForm)).toBe('上海上海市静安区测试路 1 号 101 室');
  });

  it('缺省字段按空串处理', () => {
    expect(addressFullText({ detail: '测试路 1 号' })).toBe('测试路 1 号');
    expect(addressFullText({})).toBe('');
  });
});

describe('订单收件人快照展示（P-09，兼容空串）', () => {
  it('姓名与电话齐全时以 · 连接', () => {
    expect(
      receiverSnapshotText({ receiver_name: '张三', receiver_phone: '13800138000' })
    ).toBe('张三 · 13800138000');
  });

  it('只有姓名或只有电话时单独展示', () => {
    expect(receiverSnapshotText({ receiver_name: '张三', receiver_phone: '' })).toBe('张三');
    expect(receiverSnapshotText({ receiver_name: '', receiver_phone: '13800138000' })).toBe(
      '13800138000'
    );
  });

  it('历史订单 / 手填地址的空串与 NULL 都返回空串，不渲染 undefined', () => {
    expect(receiverSnapshotText({ receiver_name: '', receiver_phone: '' })).toBe('');
    expect(receiverSnapshotText({})).toBe('');
    expect(receiverSnapshotText({ receiver_name: null, receiver_phone: null })).toBe('');
    expect(receiverSnapshotText({ receiver_name: '  ', receiver_phone: null })).toBe('');
  });
});

describe('地址簿 API 封装（契约 v4.1 §4.2）', () => {
  it('列表走 GET /addresses', async () => {
    mocks.get.mockResolvedValue([{ id: 1, is_default: true }]);
    await expect(listAddresses()).resolves.toEqual([{ id: 1, is_default: true }]);
    expect(mocks.get).toHaveBeenCalledWith('/addresses');
  });

  it('新增走 POST /addresses 并透传表单（含 isDefault）', async () => {
    mocks.post.mockResolvedValue({ id: 3 });
    await expect(createAddress(validForm)).resolves.toEqual({ id: 3 });
    expect(mocks.post).toHaveBeenCalledWith('/addresses', validForm);
  });

  it('编辑走 PUT /addresses/:id', async () => {
    mocks.put.mockResolvedValue({ id: 3 });
    await expect(updateAddress(3, { phone: '13900139000' })).resolves.toEqual({ id: 3 });
    expect(mocks.put).toHaveBeenCalledWith('/addresses/3', { phone: '13900139000' });
  });

  it('设默认走 POST /addresses/:id/default', async () => {
    mocks.post.mockResolvedValue({ id: 3, is_default: true });
    await expect(setDefaultAddress(3)).resolves.toEqual({ id: 3, is_default: true });
    expect(mocks.post).toHaveBeenCalledWith('/addresses/3/default');
  });

  it('删除走 DELETE /addresses/:id', async () => {
    mocks.delete.mockResolvedValue({ id: 3, deleted: true, default_id: null });
    await expect(deleteAddress(3)).resolves.toEqual({ id: 3, deleted: true, default_id: null });
    expect(mocks.delete).toHaveBeenCalledWith('/addresses/3');
  });
});
