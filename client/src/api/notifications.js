import api from './index';

// 站内通知（B-16 / B-18 / P-11）
// GET  /api/notifications                 列表（?unread=1 只看未读）
// GET  /api/notifications/unread-count    未读数
// POST /api/notifications/:id/read        单条已读
// POST /api/notifications/read-all        全部已读
export const listNotifications = (params) => api.get('/notifications', { params });
export const getUnreadNotificationCount = () => api.get('/notifications/unread-count');
export const markNotificationRead = (id) => api.post(`/notifications/${id}/read`);
export const markAllNotificationsRead = () => api.post('/notifications/read-all');
