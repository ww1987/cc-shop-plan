import api from './index';

// 门店与房型（公开）
export const listStores = () => api.get('/stores');
export const getStore = (id) => api.get(`/stores/${id}`);
export const getRoomType = (id) => api.get(`/room-types/${id}`);
export const getRoomCalendar = (id, params) => api.get(`/room-types/${id}/calendar`, { params });

// 可订校验与预约
export const checkAvailability = (params) => api.get('/boarding/availability', { params });
export const createBooking = (payload) => api.post('/boarding/bookings', payload);
export const listBookings = (params) => api.get('/boarding/bookings', { params });
export const getBooking = (id) => api.get(`/boarding/bookings/${id}`);
// 日报（B-17 契约 v3 §6.3）：预约详情已聚合 daily_reports，独立接口用于兜底刷新
export const listBookingReports = (id) => api.get(`/boarding/bookings/${id}/daily-reports`);
export const payBooking = (id) => api.post(`/boarding/bookings/${id}/pay`);
export const getCancelQuote = (id) => api.get(`/boarding/bookings/${id}/cancel-quote`);
export const cancelBooking = (id, reason) => api.post(`/boarding/bookings/${id}/cancel`, { reason });

// 跨店改签（B-20，契约 v4.2 §8）
export const getChangeQuote = (id, params) =>
  api.get(`/boarding/bookings/${id}/change-quote`, { params });
export const submitChange = (id, payload) => api.post(`/boarding/bookings/${id}/change`, payload);
export const payBookingChange = (id, changeId) =>
  api.post(`/boarding/bookings/${id}/changes/${changeId}/pay`);
export const cancelBookingChange = (id, changeId) =>
  api.post(`/boarding/bookings/${id}/changes/${changeId}/cancel`);

// 离店评价（B-21，契约 §9）
export const createBookingReview = (id, payload) =>
  api.post(`/boarding/bookings/${id}/review`, payload);
export const listStoreReviews = (storeId, params) =>
  api.get(`/stores/${storeId}/reviews`, { params });
