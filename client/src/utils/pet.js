export const PET_SPECIES = [
  { value: 'dog', label: '犬' },
  { value: 'cat', label: '猫' },
  { value: 'other', label: '其他' },
];

export const PRODUCT_SPECIES = [
  { value: 'dog', label: '犬' },
  { value: 'cat', label: '猫' },
  { value: 'all', label: '通用' },
];

export const PRODUCT_STAGES = [
  { value: 'puppy', label: '幼年' },
  { value: 'adult', label: '成年' },
  { value: 'senior', label: '老年' },
  { value: 'all', label: '全阶段' },
];

export const PET_GENDERS = [
  { value: 'male', label: '公' },
  { value: 'female', label: '母' },
  { value: 'unknown', label: '未填写' },
];

function labelOf(options, value) {
  return options.find((o) => o.value === value)?.label || '';
}

export const speciesLabel = (value) => labelOf(PRODUCT_SPECIES, value);
export const stageLabel = (value) => labelOf(PRODUCT_STAGES, value);
export const petSpeciesLabel = (value) => labelOf(PET_SPECIES, value);
export const genderLabel = (value) => labelOf(PET_GENDERS, value) || '未填写';

// 保质期按契约存天数（shelf_life_days），展示为「540 天」并附约值月数
export function shelfLifeLabel(days) {
  if (days === null || days === undefined || days === '') return '';
  const value = Number(days);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value % 30 === 0 && value >= 30) return `${value} 天（约 ${value / 30} 个月）`;
  return `${value} 天`;
}

export function formatAge(birthday) {
  if (!birthday) return '';
  const born = new Date(birthday);
  if (Number.isNaN(born.getTime())) return '';
  const now = new Date();
  let months = (now.getFullYear() - born.getFullYear()) * 12 + (now.getMonth() - born.getMonth());
  if (now.getDate() < born.getDate()) months -= 1;
  if (months < 0) return '';
  if (months < 12) return `${months} 个月`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return rest ? `${years} 岁 ${rest} 个月` : `${years} 岁`;
}

// 疫苗状态：用于档案卡片与后续寄养准入提示
export function vaccineStatus(dateStr) {
  if (!dateStr) return { state: 'none', label: '未登记' };
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return { state: 'none', label: '未登记' };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((target - today) / 86400000);
  if (days < 0) return { state: 'expired', label: `已过期 ${Math.abs(days)} 天`, days };
  if (days === 0) return { state: 'soon', label: '今日到期', days };
  if (days <= 30) return { state: 'soon', label: `${days} 天后到期`, days };
  return { state: 'valid', label: '有效', days };
}
