import api from './index';

// 商品字段按《P0 切片 1 接口契约》适配：
// species dog|cat|all、stage puppy|adult|senior|all、brand、shelf_life_days、status on_sale|off_shelf|deleted
export function normalizeProduct(raw) {
  if (!raw) return raw;
  const status = raw.status ?? (Number(raw.is_active) === 0 ? 'off_shelf' : 'on_sale');
  return {
    ...raw,
    species: raw.species || 'all',
    stage: raw.stage || 'all',
    brand: raw.brand || '',
    shelf_life_days: raw.shelf_life_days ?? null,
    status,
    isActive: status === 'on_sale',
  };
}

export async function listProducts(params) {
  const data = await api.get('/products', { params });
  return { ...data, list: (data.list || []).map(normalizeProduct) };
}

export function getProduct(id) {
  return api.get(`/products/${id}`).then(normalizeProduct);
}

export function listCategories() {
  return api.get('/categories');
}
