import api from './index';

// P-08 / 契约 v3 §8.4：公开只读运费报价，仅用于展示；下单仍由后端按同一模板重算
export function getFreightQuote({ province = '', goodsCents = 0, count, weightGram } = {}) {
  const params = { goodsCents };
  if (province) params.province = province;
  if (count !== undefined && count !== null) params.count = count;
  if (weightGram !== undefined && weightGram !== null) params.weightGram = weightGram;
  return api.get('/freight/quote', { params });
}
