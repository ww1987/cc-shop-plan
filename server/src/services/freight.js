// 运费模板与计算（P-08）：三种计费并存 + 偏远区域加价；金额四舍五入到分
const db = require('../db');

const CALC_TYPES = ['by_piece', 'by_weight', 'free_over'];
const TEMPLATE_STATUSES = ['active', 'inactive'];

function serializeTemplate(row, regions = []) {
  return {
    id: row.id,
    name: row.name,
    calc_type: row.calc_type,
    first_unit: Number(row.first_unit),
    additional_step: Number(row.additional_step),
    first_unit_cents: row.first_unit_cents,
    additional_unit_cents: row.additional_unit_cents,
    free_over_cents: row.free_over_cents,
    is_default: Boolean(row.is_default),
    status: row.status,
    regions: regions.map((region) => ({
      province: region.province,
      surcharge_cents: region.surcharge_cents,
    })),
    created_at: row.created_at,
  };
}

async function listRegions(templateId, tx = db) {
  return tx.all(
    'SELECT province, surcharge_cents FROM freight_template_regions WHERE template_id = ? ORDER BY id',
    [templateId]
  );
}

async function getTemplate(id, tx = db) {
  const row = await tx.get('SELECT * FROM freight_templates WHERE id = ?', [id]);
  if (!row) return null;
  return serializeTemplate(row, await listRegions(row.id, tx));
}

// 当前生效模板：启用的默认模板优先，否则取最近启用的一个
async function getActiveTemplate(tx = db) {
  const row = await tx.get(
    `SELECT * FROM freight_templates WHERE status = 'active'
     ORDER BY is_default DESC, id DESC LIMIT 1`
  );
  if (!row) return null;
  return { ...row, regions: await listRegions(row.id, tx) };
}

/**
 * 计算运费（分）。无模板返回 0。
 * @param {{calc_type:string, first_unit:number, additional_step:number,
 *          first_unit_cents:number, additional_unit_cents:number,
 *          free_over_cents:number, regions:Array}} template
 * @param {{goodsCents:number, pieceCount:number, weightGrams:number, province?:string}} order
 */
function computeFreightCents(template, { goodsCents, pieceCount, weightGrams, province = '' }) {
  if (!template) return 0;

  const firstUnit = Number(template.first_unit) || 1;
  const step = Number(template.additional_step) || 1;
  let baseCents = 0;

  if (template.calc_type === 'by_piece') {
    // 报价场景可不传件数：无商品时不收首件运费
    if (pieceCount <= 0) return 0;
    const extra = Math.max(0, pieceCount - firstUnit);
    baseCents = template.first_unit_cents + Math.ceil(extra / step) * template.additional_unit_cents;
  } else if (template.calc_type === 'by_weight') {
    // 报价场景可不传重量：无重量时不收首重运费
    if (weightGrams <= 0) return 0;
    // 重量向上取整到 0.01kg 后再按首重/续重计算
    const weightKg = Math.ceil((weightGrams / 1000) * 100) / 100;
    const extra = Math.max(0, weightKg - firstUnit);
    baseCents = template.first_unit_cents + Math.ceil(extra / step) * template.additional_unit_cents;
  } else if (template.calc_type === 'free_over') {
    baseCents =
      template.free_over_cents > 0 && goodsCents >= template.free_over_cents
        ? 0
        : template.first_unit_cents;
  }

  const region = (template.regions || []).find((item) => item.province === province);
  const surcharge = region ? region.surcharge_cents : 0;
  return Math.round(baseCents) + Math.round(surcharge);
}

module.exports = {
  CALC_TYPES,
  TEMPLATE_STATUSES,
  serializeTemplate,
  listRegions,
  getTemplate,
  getActiveTemplate,
  computeFreightCents,
};
