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
export const payBooking = (id) => api.post(`/boarding/bookings/${id}/pay`);
export const getCancelQuote = (id) => api.get(`/boarding/bookings/${id}/cancel-quote`);
export const cancelBooking = (id, reason) => api.post(`/boarding/bookings/${id}/cancel`, { reason });
