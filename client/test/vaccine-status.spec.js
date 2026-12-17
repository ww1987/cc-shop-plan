import { describe, expect, it } from 'vitest';
import { vaccineStatus, needsVaccineAttention } from '../src/utils/pet';

const TODAY = new Date('2026-12-17T09:00:00');

describe('疫苗到期提醒（B-18 / AC-N-06~09）', () => {
  it('30 天内到期进入提醒档位，30 天以外不提醒', () => {
    const day30 = vaccineStatus('2027-01-16', TODAY);
    expect(day30.days).toBe(30);
    expect(day30.level).toBe('30');
    expect(day30.state).toBe('soon');

    const day31 = vaccineStatus('2027-01-17', TODAY);
    expect(day31.level).toBe('ok');
    expect(day31.state).toBe('valid');
    expect(needsVaccineAttention({ vaccinated_until: '2027-01-17' })).toBe(false);
  });

  it('7 天、到期当天与已过期分别标记', () => {
    expect(vaccineStatus('2026-12-24', TODAY)).toMatchObject({ level: '7', days: 7, state: 'soon' });
    expect(vaccineStatus('2026-12-17', TODAY)).toMatchObject({
      level: 'today',
      label: '今日到期',
      days: 0,
    });
    expect(vaccineStatus('2026-12-16', TODAY)).toMatchObject({
      level: 'expired',
      state: 'expired',
      days: -1,
    });
    expect(vaccineStatus('2026-12-01', TODAY).label).toBe('已过期 16 天');
  });

  it('未登记疫苗不计入提醒', () => {
    expect(vaccineStatus('', TODAY)).toMatchObject({ level: 'none', days: null });
    expect(vaccineStatus(null, TODAY)).toMatchObject({ level: 'none' });
    expect(needsVaccineAttention({ vaccinated_until: '' })).toBe(false);
  });

  it('寄养预约页按已过期禁用宠物', () => {
    expect(vaccineStatus('2026-12-16', TODAY).state).toBe('expired');
    expect(vaccineStatus('2026-12-18', TODAY).state).toBe('soon');
  });
});
