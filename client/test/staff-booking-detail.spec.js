import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';

const api = vi.hoisted(() => ({
  getStaffBooking: vi.fn(),
  listStaffCages: vi.fn(),
  checkInStaffBooking: vi.fn(),
  changeStaffCage: vi.fn(),
  checkOutStaffBooking: vi.fn(),
  completeStaffBooking: vi.fn(),
  confirmStaffBooking: vi.fn(),
  markStaffNoShow: vi.fn(),
  rejectStaffBooking: vi.fn(),
  settleStaffBalance: vi.fn(),
}));

vi.mock('../src/api/staff', () => api);
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: '7' } }),
  useRouter: () => ({ push: vi.fn() }),
}));

import StaffBookingDetail from '../src/views/staff/StaffBookingDetail.vue';

const BOOKING = {
  id: 7,
  booking_no: 'B202612160001',
  status: 'checked_in',
  store_name: '静安寺店',
  room_type_id: 3,
  room_type_name: '猫咪标准间',
  cage_id: 11,
  cage_code: 'C1',
  check_in_date: '2026-12-10',
  check_out_date: '2026-12-15',
  nights: 5,
  room_total_cents: 60000,
  deposit_cents: 18000,
  balance_cents: 42000,
  balance_paid_cents: 0,
  nightly: [{ date: '2026-12-14', price_cents: 12000 }],
};

const day = (iso) => new Date(`${iso}T00:00:00`);

function mountDetail() {
  return mount(StaffBookingDetail);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('离店日期禁用矩阵（AC-E-16）', () => {
  it('预约未加载时所有日期都禁用', async () => {
    api.getStaffBooking.mockReturnValue(new Promise(() => {}));
    const wrapper = mountDetail();
    await flushPromises();

    expect(wrapper.vm.booking).toBeNull();
    expect(wrapper.vm.disableCheckOutDate(day('2026-12-09'))).toBe(true);
    expect(wrapper.vm.disableCheckOutDate(day('2026-12-10'))).toBe(true);
    expect(wrapper.vm.disableCheckOutDate(day('2026-12-16'))).toBe(true);
  });

  it('早于入住日与晚于今天（上界）不可选，区间内可选', async () => {
    api.getStaffBooking.mockResolvedValue(BOOKING);
    const wrapper = mountDetail();
    await flushPromises();

    expect(wrapper.vm.disableCheckOutDate(day('2026-12-09'))).toBe(true);
    expect(wrapper.vm.disableCheckOutDate(day('2026-12-10'))).toBe(false);
    expect(wrapper.vm.disableCheckOutDate(day('2099-12-31'))).toBe(true);
  });

  it('提交前二次校验拦截越界日期，不发请求', async () => {
    api.getStaffBooking.mockResolvedValue(BOOKING);
    const wrapper = mountDetail();
    await flushPromises();

    wrapper.vm.checkOutForm.actualCheckOutDate = '2026-12-01';
    await wrapper.vm.submitCheckOut();
    expect(api.checkOutStaffBooking).not.toHaveBeenCalled();

    wrapper.vm.checkOutForm.actualCheckOutDate = '2099-12-31';
    await wrapper.vm.submitCheckOut();
    expect(api.checkOutStaffBooking).not.toHaveBeenCalled();
  });

  it('合法离店日期可提交并携带实际离店日', async () => {
    api.getStaffBooking.mockResolvedValue(BOOKING);
    api.checkOutStaffBooking.mockResolvedValue({ ...BOOKING, status: 'checked_out' });
    const wrapper = mountDetail();
    await flushPromises();

    wrapper.vm.checkOutForm.actualCheckOutDate = '2026-12-12';
    await wrapper.vm.submitCheckOut();
    expect(api.checkOutStaffBooking).toHaveBeenCalledWith(7, {
      actualCheckOutDate: '2026-12-12',
    });
  });
});

describe('选笼列表 excludeBookingId（AC-E-17）', () => {
  const CAGES = {
    list: [
      { id: 11, code: 'C1', name: 'C1' },
      { id: 12, code: 'C2', name: 'C2' },
    ],
  };

  it('换笼时带上本单 bookingId，排除自身占用', async () => {
    api.getStaffBooking.mockResolvedValue(BOOKING);
    api.listStaffCages.mockResolvedValue(CAGES);
    const wrapper = mountDetail();
    await flushPromises();

    await wrapper.vm.openChangeCage();

    expect(api.listStaffCages).toHaveBeenCalledTimes(1);
    const params = api.listStaffCages.mock.calls[0][0];
    expect(params.excludeBookingId).toBe(7);
    expect(wrapper.vm.cageOptions).toHaveLength(2);
    expect(wrapper.vm.cageOptions.map((cage) => cage.code)).toEqual(['C1', 'C2']);
  });

  it('入住选笼不带 excludeBookingId', async () => {
    api.getStaffBooking.mockResolvedValue({ ...BOOKING, status: 'confirmed', cage_id: null, cage_code: null });
    api.listStaffCages.mockResolvedValue(CAGES);
    const wrapper = mountDetail();
    await flushPromises();

    await wrapper.vm.openCheckIn();

    expect(api.listStaffCages).toHaveBeenCalledTimes(1);
    const params = api.listStaffCages.mock.calls[0][0];
    expect('excludeBookingId' in params).toBe(false);
    // 默认选中第一个空闲笼位
    expect(wrapper.vm.checkInForm.cageId).toBe(11);
  });
});
