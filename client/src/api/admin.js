import api from './index';
import { normalizeProduct } from './products';

// 后台商品按《P0 切片 1 接口契约》6.4：
// GET    /api/admin/products            { list, total, page, pageSize }，默认不含 deleted
// POST   /api/admin/products            新增（species/stage/brand/shelf_life_days/status）
// PUT    /api/admin/products/:id        局部更新；上下架也用该接口传 status=on_sale|off_shelf
// DELETE /api/admin/products/:id        软删除（status=deleted）
const PRODUCT_FIELDS = [
  'name',
  'description',
  'price',
  'stock',
  'image_url',
  'category_id',
  'species',
  'stage',
  'brand',
  'shelf_life_days',
  'low_stock_threshold',
  'status',
];

// 低库存阈值（P-11）：留空表示沿用全局默认，提交 null
function normalizeThreshold(value) {
  return value === null || value === undefined || value === '' ? null : Number(value);
}

function toPayload(form) {
  const payload = {};
  for (const key of PRODUCT_FIELDS) {
    if (form[key] !== undefined) payload[key] = form[key];
  }
  payload.price = Number(payload.price || 0);
  payload.stock = Number(payload.stock || 0);
  payload.category_id = payload.category_id || null;
  payload.shelf_life_days = form.shelf_life_days ? Number(form.shelf_life_days) : null;
  payload.low_stock_threshold = normalizeThreshold(form.low_stock_threshold);
  return payload;
}

export async function listAdminProducts(params = {}) {
  const data = await api.get('/admin/products', { params: { pageSize: 100, ...params } });
  const list = Array.isArray(data) ? data : data.list || [];
  return { list: list.map(normalizeProduct), total: Array.isArray(data) ? list.length : data.total ?? list.length };
}

export function createProduct(form) {
  return api.post('/admin/products', toPayload(form)).then(normalizeProduct);
}

// 编辑只提交变更字段：避免把未修改的 stock 一并回写，覆盖他人并发库存调整
export function updateProduct(id, form) {
  const payload = {};
  for (const key of PRODUCT_FIELDS) {
    if (form[key] !== undefined) payload[key] = form[key];
  }
  if ('price' in payload) payload.price = Number(payload.price || 0);
  if ('stock' in payload) payload.stock = Number(payload.stock || 0);
  if ('category_id' in payload) payload.category_id = payload.category_id || null;
  if ('shelf_life_days' in payload) {
    payload.shelf_life_days = form.shelf_life_days ? Number(form.shelf_life_days) : null;
  }
  if ('low_stock_threshold' in payload) {
    payload.low_stock_threshold = normalizeThreshold(form.low_stock_threshold);
  }
  return api.put(`/admin/products/${id}`, payload).then(normalizeProduct);
}

export function setProductStatus(id, status) {
  return api.put(`/admin/products/${id}`, { status }).then(normalizeProduct);
}

export function removeProduct(id) {
  return api.delete(`/admin/products/${id}`);
}

// 物流发货（P-09，BC-06）：仅 paid 可发货；发货必填承运商与运单号
export function shipOrder(id, payload) {
  return api.post(`/admin/orders/${id}/ship`, payload);
}

// 追加物流节点：仅 shipped/completed；eventTime 缺省取当前时间
export function addShipmentEvent(id, payload) {
  return api.post(`/admin/orders/${id}/shipment-events`, payload);
}
