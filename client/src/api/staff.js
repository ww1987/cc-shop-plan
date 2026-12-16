import api from './index';

// 门店工作台：预约列表 / 详情 / 状态推进（staff 仅本门店，admin 全部门店）
export const listStaffBookings = (params) => api.get('/staff/boarding/bookings', { params });
export const getStaffBooking = (id) => api.get(`/staff/boarding/bookings/${id}`);

// 入住登记时的可选笼位（同房型、指定区间空闲）
export const listStaffCages = (params) => api.get('/staff/boarding/cages', { params });

export const confirmStaffBooking = (id) => api.post(`/staff/boarding/bookings/${id}/confirm`);
export const rejectStaffBooking = (id, reason) =>
  api.post(`/staff/boarding/bookings/${id}/reject`, { reason });
export const checkInStaffBooking = (id, payload) =>
  api.post(`/staff/boarding/bookings/${id}/check-in`, payload);
export const changeStaffCage = (id, payload) =>
  api.post(`/staff/boarding/bookings/${id}/change-cage`, payload);
export const checkOutStaffBooking = (id, payload) =>
  api.post(`/staff/boarding/bookings/${id}/check-out`, payload);
export const settleStaffBalance = (id, amount) =>
  api.post(`/staff/boarding/bookings/${id}/settle-balance`, amount === undefined ? {} : { amount });
export const completeStaffBooking = (id) => api.post(`/staff/boarding/bookings/${id}/complete`);
export const markStaffNoShow = (id, reason) =>
  api.post(`/staff/boarding/bookings/${id}/no-show`, { reason });
