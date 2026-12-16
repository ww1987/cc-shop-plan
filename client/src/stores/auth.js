import { defineStore } from 'pinia';
import api from '../api';

function readUser() {
  try {
    return JSON.parse(localStorage.getItem('shop_user')) || null;
  } catch {
    return null;
  }
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: localStorage.getItem('shop_token') || '',
    user: readUser(),
  }),
  getters: {
    isLoggedIn: (s) => !!s.token,
    isAdmin: (s) => s.user?.role === 'admin',
    isStaff: (s) => s.user?.role === 'staff',
    // 门店工作台对 staff 与 admin 均开放
    canWorkbench: (s) => ['staff', 'admin'].includes(s.user?.role),
    storeId: (s) => s.user?.store_id || null,
  },
  actions: {
    setAuth(token, user) {
      this.token = token;
      this.user = user;
      localStorage.setItem('shop_token', token);
      localStorage.setItem('shop_user', JSON.stringify(user));
    },
    async login(payload) {
      const data = await api.post('/auth/login', payload);
      this.setAuth(data.token, data.user);
      return data.user;
    },
    async register(payload) {
      const data = await api.post('/auth/register', payload);
      this.setAuth(data.token, data.user);
      return data.user;
    },
    async fetchMe() {
      const user = await api.get('/auth/me');
      this.user = user;
      localStorage.setItem('shop_user', JSON.stringify(user));
    },
    logout() {
      this.token = '';
      this.user = null;
      localStorage.removeItem('shop_token');
      localStorage.removeItem('shop_user');
    },
  },
});
