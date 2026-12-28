import { describe, expect, it } from 'vitest';
import { vaccineStatus, needsVaccineAttention } from '../src/utils/pet';

// 相对「今天」构造到期日，避免用例依赖运行日期
const TODAY = new Date();
TODAY.setHours(0, 0, 0, 0);

function isoAfter(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

describe('疫苗到期提醒（B-18 / AC-N-06~09）', () => {
  it('30 天内到期进入提醒档位，30 天以外不提醒', () => {
    const day30 = vaccineStatus(isoAfter(30), TODAY);
    expect(day30.days).toBe(30);
    expect(day30.level).toBe('30');
    expect(day30.state).toBe('soon');

    const day31 = vaccineStatus(isoAfter(31), TODAY);
    expect(day31.level).toBe('ok');
    expect(day31.state).toBe('valid');
    expect(needsVaccineAttention({ vaccinated_until: isoAfter(31) })).toBe(false);
  });

  it('7 天、到期当天与已过期分别标记', () => {
    expect(vaccineStatus(isoAfter(7), TODAY)).toMatchObject({ level: '7', days: 7, state: 'soon' });
    expect(vaccineStatus(isoAfter(0), TODAY)).toMatchObject({
      level: 'today',
      label: '今日到期',
      days: 0,
    });
    expect(vaccineStatus(isoAfter(-1), TODAY)).toMatchObject({
      level: 'expired',
      state: 'expired',
      days: -1,
    });
    expect(vaccineStatus(isoAfter(-16), TODAY).label).toBe('已过期 16 天');
  });

  it('未登记疫苗不计入提醒', () => {
    expect(vaccineStatus('', TODAY)).toMatchObject({ level: 'none', days: null });
    expect(vaccineStatus(null, TODAY)).toMatchObject({ level: 'none' });
    expect(needsVaccineAttention({ vaccinated_until: '' })).toBe(false);
  });

  it('寄养预约页按已过期禁用宠物', () => {
    expect(vaccineStatus(isoAfter(-1), TODAY).state).toBe('expired');
    expect(vaccineStatus(isoAfter(1), TODAY).state).toBe('soon');
  });
});
