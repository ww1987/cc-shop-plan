import api from './index';

// 管理端：房型、笼位、价格日历与寄养预约（仅 admin）
export const listAdminRoomTypes = (params) => api.get('/admin/boarding/room-types', { params });
export const createAdminRoomType = (payload) => api.post('/admin/boarding/room-types', payload);
export const updateAdminRoomType = (id, payload) => api.put(`/admin/boarding/room-types/${id}`, payload);

export const listAdminCages = (params) => api.get('/admin/boarding/cages', { params });
export const createAdminCage = (payload) => api.post('/admin/boarding/cages', payload);
export const updateAdminCage = (id, payload) => api.put(`/admin/boarding/cages/${id}`, payload);
export const deleteAdminCage = (id) => api.delete(`/admin/boarding/cages/${id}`);

export const getAdminInventory = (params) => api.get('/admin/boarding/inventory', { params });
export const updateAdminInventory = (payload) => api.put('/admin/boarding/inventory', payload);

export const listAdminBoardings = (params) => api.get('/admin/boarding/bookings', { params });
export const expirePendingBoardings = () => api.post('/admin/boarding/expire-pending');
