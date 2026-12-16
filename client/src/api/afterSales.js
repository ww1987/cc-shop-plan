import api from './index';

// 售后（P0 切片 4 接口契约）
// 用户：POST /api/after-sales、GET /api/after-sales、GET /api/after-sales/:id、POST /api/after-sales/:id/cancel
// 管理：GET /api/admin/after-sales、POST /api/admin/after-sales/:id/{approve,reject,refund}
export const createAfterSale = (payload) => api.post('/after-sales', payload);
export const listAfterSales = (params) => api.get('/after-sales', { params });
export const getAfterSale = (id) => api.get(`/after-sales/${id}`);
export const cancelAfterSale = (id) => api.post(`/after-sales/${id}/cancel`);

export const listAdminAfterSales = (params) => api.get('/admin/after-sales', { params });
export const approveAfterSale = (id, refundAmountCents) =>
  api.post(`/admin/after-sales/${id}/approve`, { refundAmountCents });
export const rejectAfterSale = (id, reason) => api.post(`/admin/after-sales/${id}/reject`, { reason });
export const refundAfterSale = (id) => api.post(`/admin/after-sales/${id}/refund`);
