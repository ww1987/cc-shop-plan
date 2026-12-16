import { defineStore } from 'pinia';
import api from '../api';
import { useAuthStore } from './auth';

export const useCartStore = defineStore('cart', {
  state: () => ({ items: [] }),
  getters: {
    count: (s) => s.items.reduce((sum, i) => sum + i.quantity, 0),
    total: (s) => s.items.reduce((sum, i) => sum + i.price_cents * i.quantity, 0),
  },
  actions: {
    async refresh() {
      if (!useAuthStore().isLoggedIn) {
        this.items = [];
        return;
      }
      this.items = await api.get('/cart');
    },
    setItems(items) {
      this.items = items;
    },
    clear() {
      this.items = [];
    },
  },
});
