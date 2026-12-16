import { describe, expect, it } from 'vitest';
import {
  cageConflictMessage,
  cageOccupiedNotice,
  conflictDatesOf,
  conflictTotalOf,
  isActualCheckOutDisabled,
  occupiedDatesText,
  validateActualCheckOut,
} from '../src/utils/boarding';

const BOOKING = { check_in_date: '2026-12-10' };

describe('离店日期规则', () => {
  it('预约未加载时全部禁用', () => {
    expect(isActualCheckOutDisabled(null, '2026-12-16', '2026-12-16')).toBe(true);
    expect(isActualCheckOutDisabled({}, '2026-12-16', '2026-12-16')).toBe(true);
  });

  it('早于入住日或晚于今天都禁用，区间内可选', () => {
    expect(isActualCheckOutDisabled(BOOKING, '2026-12-09', '2026-12-16')).toBe(true);
    expect(isActualCheckOutDisabled(BOOKING, '2026-12-10', '2026-12-16')).toBe(false);
    expect(isActualCheckOutDisabled(BOOKING, '2026-12-16', '2026-12-16')).toBe(false);
    expect(isActualCheckOutDisabled(BOOKING, '2026-12-17', '2026-12-16')).toBe(true);
  });

  it('提交前二次校验返回具体文案', () => {
    expect(validateActualCheckOut(null, '2026-12-16', '2026-12-16')).toContain('暂不能办理离店');
    expect(validateActualCheckOut(BOOKING, '', '2026-12-16')).toBe('请选择实际离店日期');
    expect(validateActualCheckOut(BOOKING, '2026-12-09', '2026-12-16')).toBe(
      '实际离店日期不能早于入住日期'
    );
    expect(validateActualCheckOut(BOOKING, '2026-12-17', '2026-12-16')).toBe(
      '实际离店日期不能晚于今天（Asia/Shanghai）'
    );
    expect(validateActualCheckOut(BOOKING, '2026-12-12', '2026-12-16')).toBe('');
  });
});

describe('笼位冲突文案（AC-E-13 / AC-E-14）', () => {
  it('统一文案与后端逐字一致', () => {
    expect(cageConflictMessage('2026-12-20')).toBe(
      '该笼位在 2026-12-20 已被占用，请更换笼位或调整日期'
    );
    expect(cageConflictMessage('2026-12-20T00:00:00.000Z')).toBe(
      '该笼位在 2026-12-20 已被占用，请更换笼位或调整日期'
    );
  });

  it('占用日期最多列前 3 个并给出总数', () => {
    expect(occupiedDatesText(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'])).toBe(
      '12-20、12-21、12-22 等 4 天'
    );
    expect(occupiedDatesText(['2026-12-21', '2026-12-20', '2026-12-22'])).toBe(
      '12-20、12-21、12-22'
    );
    expect(occupiedDatesText([])).toBe('');
  });

  it('停用/删除提示包含冲突日期', () => {
    const notice = cageOccupiedNotice(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']);
    expect(notice).toContain('12-20、12-21、12-22 等 4 天');
    expect(cageOccupiedNotice([])).toBe('');
  });

  it('从 409 响应中读取 conflict_dates', () => {
    const error = { response: { status: 409, data: { conflict_dates: ['2026-12-20', '2026-12-21'] } } };
    expect(conflictDatesOf(error)).toEqual(['2026-12-20', '2026-12-21']);
    expect(conflictDatesOf({ response: { status: 409, data: {} } })).toEqual([]);
    expect(conflictDatesOf(undefined)).toEqual([]);
  });

  it('日期被截断到 10 条时，天数优先取 conflict_total', () => {
    const dates = Array.from(
      { length: 10 },
      (_, index) => `2027-01-${String(index + 1).padStart(2, '0')}`
    );

    expect(occupiedDatesText(dates, 15)).toBe('01-01、01-02、01-03 等 15 天');
    expect(cageOccupiedNotice(dates, 15)).toContain('等 15 天');

    // 缺失 conflict_total 时回退数组长度
    expect(occupiedDatesText(dates)).toBe('01-01、01-02、01-03 等 10 天');
    expect(occupiedDatesText(dates, 0)).toBe('01-01、01-02、01-03 等 10 天');
  });

  it('从 409 响应中读取 conflict_total', () => {
    expect(conflictTotalOf({ response: { data: { conflict_total: 15 } } })).toBe(15);
    expect(conflictTotalOf({ response: { data: { conflict_total: '15' } } })).toBe(15);
    expect(conflictTotalOf({ response: { data: {} } })).toBe(0);
    expect(conflictTotalOf({ response: { data: { conflict_total: null } } })).toBe(0);
    expect(conflictTotalOf(undefined)).toBe(0);
  });
});
