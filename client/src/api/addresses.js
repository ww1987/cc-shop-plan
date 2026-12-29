import api from './index';

// P-08 / 契约 v4.1 §4.2：地址簿 CRUD 与设默认；跨用户与不存在统一 404
export function listAddresses() {
  return api.get('/addresses');
}

export function createAddress(payload) {
  return api.post('/addresses', payload);
}

export function updateAddress(id, payload) {
  return api.put(`/addresses/${id}`, payload);
}

export function setDefaultAddress(id) {
  return api.post(`/addresses/${id}/default`);
}

export function deleteAddress(id) {
  return api.delete(`/addresses/${id}`);
}
