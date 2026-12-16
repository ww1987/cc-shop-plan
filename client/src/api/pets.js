import api from './index';

// 宠物档案按《P0 切片 1 接口契约》6.2：
// GET/POST /api/pets、GET/PUT/DELETE /api/pets/:id（仅本人，越权 404）
// 字段：name、species dog|cat|other、breed、gender、birthday、weight_kg、neutered(布尔)、vaccinated_until、notes
export function normalizePet(raw) {
  if (!raw) return raw;
  return {
    id: raw.id,
    name: raw.name ?? raw.nickname ?? '',
    species: raw.species || 'other',
    breed: raw.breed || '',
    gender: raw.gender || 'unknown',
    birthday: raw.birthday || '',
    weight_kg: raw.weight_kg ?? raw.weight ?? null,
    neutered: raw.neutered === true || Number(raw.neutered) === 1,
    vaccinated_until: raw.vaccinated_until ?? raw.vaccine_expiry ?? '',
    notes: raw.notes ?? '',
    created_at: raw.created_at,
  };
}

function toPayload(form) {
  return {
    name: form.name,
    species: form.species,
    breed: form.breed || '',
    gender: form.gender || 'unknown',
    birthday: form.birthday || null,
    weight_kg: form.weight_kg === '' || form.weight_kg === null ? null : Number(form.weight_kg),
    neutered: Boolean(form.neutered),
    vaccinated_until: form.vaccinated_until,
    notes: form.notes || '',
  };
}

export async function listPets() {
  const data = await api.get('/pets');
  const list = Array.isArray(data) ? data : data.list || [];
  return list.map(normalizePet);
}

export function createPet(form) {
  return api.post('/pets', toPayload(form)).then(normalizePet);
}

export function updatePet(id, form) {
  return api.put(`/pets/${id}`, toPayload(form)).then(normalizePet);
}

export function deletePet(id) {
  return api.delete(`/pets/${id}`);
}
