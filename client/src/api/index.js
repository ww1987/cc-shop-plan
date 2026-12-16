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
    // 错误文案：说明发生了什么 + 下一步，不暴露堆栈或内部细节
    const message = err.response
      ? err.response.data?.message ||
        (status >= 500 ? '服务暂时不可用，请稍后再试' : '请求未完成，请稍后重试')
      : '网络开小差了，请检查网络后重试';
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
