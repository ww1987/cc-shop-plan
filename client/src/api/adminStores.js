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

// 后台下拉统一走管理端（包含停用门店）。
// 仅在管理端接口 404（路由未实现/不存在）时回退到公开门店列表：控制台输出一次性 warn，
// 回退结果带 public_only 标记供下拉展示「仅营业中」；401/403/5xx/网络错误一律抛出，
// 由页面提示「门店加载失败，请重试」，避免渲染半份数据造成误判。
let fallbackWarned = false;

export async function listStoresForAdmin() {
  try {
    const data = await listAdminStores();
    return (data.list || []).map((store) => ({ ...store, public_only: false }));
  } catch (e) {
    if (e.response?.status !== 404) throw e;
    if (!fallbackWarned) {
      fallbackWarned = true;
      console.warn(
        '[adminStores] /api/admin/stores 返回 404，已回退到公开门店列表（仅营业中）；该数据仅用于新建房型时选择门店。'
      );
    }
    const list = await listStores();
    return (Array.isArray(list) ? list : []).map((store) => ({ ...store, public_only: true }));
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
