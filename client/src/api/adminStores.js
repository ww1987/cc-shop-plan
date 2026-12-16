import api from './index';
import { listStores } from './boarding';

// A-02 门店管理（约定接口）：
// GET    /api/admin/stores        全部门店（含停用）
// POST   /api/admin/stores        新增
// PUT    /api/admin/stores/:id    局部更新（含 status=active|inactive）
// DELETE /api/admin/stores/:id    删除（后端有预约/房型引用时应返回 400）
export const STORE_FIELDS = [
  'name',
  'address',
  'phone',
  'business_hours',
  'description',
  'image_url',
  'status',
];

function toPayload(form) {
  const payload = {};
  for (const key of STORE_FIELDS) {
    if (form[key] !== undefined) payload[key] = form[key];
  }
  return payload;
}

export async function listAdminStores(params = {}) {
  const data = await api.get('/admin/stores', { params });
  const list = Array.isArray(data) ? data : data.list || [];
  return { list, total: Array.isArray(data) ? list.length : data.total ?? list.length };
}

// 后台下拉统一走管理端（包含停用门店）；接口未就绪时回退到公开门店列表
export async function listStoresForAdmin() {
  try {
    const data = await listAdminStores();
    return data.list;
  } catch (e) {
    return listStores();
  }
}

export function createStore(form) {
  return api.post('/admin/stores', toPayload(form));
}

export function updateStore(id, form) {
  return api.put(`/admin/stores/${id}`, toPayload(form));
}

export function removeStore(id) {
  return api.delete(`/admin/stores/${id}`);
}
