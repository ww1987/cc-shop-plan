import axios from 'axios';
import { ElMessage } from 'element-plus';

const api = axios.create({ baseURL: '/api', timeout: 10000 });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('shop_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res.data.data,
  (err) => {
    const status = err.response?.status;
    const message = err.response?.data?.message || '请求失败，请稍后重试';
    if (status === 401) {
      localStorage.removeItem('shop_token');
      localStorage.removeItem('shop_user');
      if (!location.pathname.startsWith('/login')) {
        location.href = `/login?redirect=${encodeURIComponent(location.pathname + location.search)}`;
      }
    }
    ElMessage.error(message);
    return Promise.reject(err);
  }
);

export default api;
