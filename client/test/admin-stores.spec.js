import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), listStores: vi.fn() }));

vi.mock('../src/api/index', () => ({ default: { get: mocks.get } }));
vi.mock('../src/api/boarding', () => ({ listStores: mocks.listStores }));

import { listStoresForAdmin } from '../src/api/adminStores';

const httpError = (status) => ({ response: { status, data: { message: 'boom' } } });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('listStoresForAdmin 错误分支（AC-E-10 ~ AC-E-12）', () => {
  it('接口正常时返回管理端全量门店（含停用）', async () => {
    mocks.get.mockResolvedValue({
      list: [
        { id: 1, name: '静安寺店', status: 'active' },
        { id: 2, name: '徐汇店', status: 'inactive' },
      ],
    });

    const stores = await listStoresForAdmin();

    expect(stores.map((store) => store.id)).toEqual([1, 2]);
    expect(stores.every((store) => store.public_only === false)).toBe(true);
    expect(mocks.listStores).not.toHaveBeenCalled();
  });

  it('500 / 403 / 网络错误必须抛出，不渲染半份数据', async () => {
    for (const error of [httpError(500), httpError(403), httpError(401), new Error('network')]) {
      mocks.get.mockRejectedValueOnce(error);
      await expect(listStoresForAdmin()).rejects.toBe(error);
    }
    expect(mocks.listStores).not.toHaveBeenCalled();
  });

  it('404 才回退公开门店列表，标记仅营业中且只 warn 一次', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.get.mockRejectedValue(httpError(404));
    mocks.listStores.mockResolvedValue([{ id: 1, name: '静安寺店', status: 'active' }]);

    const stores = await listStoresForAdmin();
    expect(stores).toHaveLength(1);
    expect(stores[0].public_only).toBe(true);
    expect(mocks.listStores).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);

    await listStoresForAdmin();
    expect(warn).toHaveBeenCalledTimes(1);

    warn.mockRestore();
  });
});
