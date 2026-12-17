import api from './index';

// 店员账号管理（G-06 / BE-26）
// GET  /api/admin/staff                     列表（含停用）
// POST /api/admin/staff                     新增（username/email/password/storeId）
// PUT  /api/admin/staff/:id                 编辑（storeId/status/email）
// POST /api/admin/staff/:id/reset-password  重置密码（管理员直接设置新密码）
export const listAdminStaff = (params = {}) => api.get('/admin/staff', { params });
export const createAdminStaff = (payload) => api.post('/admin/staff', payload);
export const updateAdminStaff = (id, payload) => api.put(`/admin/staff/${id}`, payload);
export const resetStaffPassword = (id, password) =>
  api.post(`/admin/staff/${id}/reset-password`, { password });
