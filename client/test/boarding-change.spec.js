// B-20 改签前端口径：报价软失败展示、待补差未生效提示（Q-09）、提交/补差失败文案
import { describe, expect, it } from 'vitest';
import {
  CHANGE_STATUS_MAP,
  changeQuoteView,
  changeRouteText,
  changeSubmitErrorText,
  pendingChangeNotice,
} from '../src/utils/boardingChange';

describe('报价视图：can_change=false 时软失败展示', () => {
  it('报价软失败：blocked=true，展示后端原因，不给出金额按钮', () => {
    const view = changeQuoteView({
      can_change: false,
      message: '所选日期已满（2026-12-30），请调整日期或房型',
      from_total_cents: 20000,
    });
    expect(view.blocked).toBe(true);
    expect(view.message).toBe('所选日期已满（2026-12-30），请调整日期或房型');
    expect(view.payText).toBe('');
    expect(view.refundText).toBe('');
  });

  it('报价软失败缺省 message 时给出兜底文案', () => {
    expect(changeQuoteView({ can_change: false }).message).toContain('暂不可改签');
  });

  it('报价成功：差价 > 0 展示需补金额（契约 §8.2 派生值）', () => {
    const view = changeQuoteView({
      can_change: true,
      from_total_cents: 40000,
      to_total_cents: 46000,
      diff_cents: 6000,
      pay_cents: 6000,
      refund_cents: 0,
      message: null,
    });
    expect(view.blocked).toBe(false);
    expect(view.diffText).toBe('需补差价 ¥60.00');
    expect(view.payText).toBe('¥60.00');
    expect(view.refundText).toBe('');
  });

  it('报价成功：差价 < 0 展示将退金额', () => {
    const view = changeQuoteView({
      can_change: true,
      diff_cents: -4000,
      pay_cents: 0,
      refund_cents: 4000,
    });
    expect(view.diffText).toBe('将退差价 ¥40.00');
    expect(view.payText).toBe('');
    expect(view.refundText).toBe('¥40.00');
  });

  it('报价为空时返回 null，页面不渲染报价面板', () => {
    expect(changeQuoteView(null)).toBeNull();
  });
});

describe('Q-09 待补差不生效提示', () => {
  const CHANGE = {
    id: 5,
    status: 'pending_payment',
    diff_cents: 6000,
    from_store_name: '爪爪寄养·静安店',
    to_store_name: '爪爪寄养·徐汇店',
    from_check_in_date: '2026-12-20',
    from_check_out_date: '2026-12-22',
    to_check_in_date: '2026-12-21',
    to_check_out_date: '2026-12-23',
  };

  it('待补差单提示明确「预约未变更」', () => {
    const notice = pendingChangeNotice(CHANGE);
    expect(notice).toContain('需补差价 ¥60.00');
    expect(notice).toContain('未变更');
  });

  it('负差价提示退差金额', () => {
    expect(pendingChangeNotice({ ...CHANGE, diff_cents: -3000 })).toContain('将退差价 ¥30.00');
  });

  it('非 pending 状态不提示', () => {
    expect(pendingChangeNotice({ ...CHANGE, status: 'applied' })).toBe('');
    expect(pendingChangeNotice(null)).toBe('');
  });
});

describe('提交/补差失败文案（含 409）', () => {
  it('409 重复提交展示后端 message', () => {
    const error = { response: { status: 409, data: { message: '已有待补差的改签单，请先完成支付或取消' } } };
    expect(changeSubmitErrorText(error)).toBe('已有待补差的改签单，请先完成支付或取消');
  });

  it('409 满房与 400 过期同样透传后端文案', () => {
    expect(
      changeSubmitErrorText({ response: { status: 409, data: { message: '所选日期已满（2026-12-30），请调整日期或房型' } } })
    ).toContain('所选日期已满');
    expect(
      changeSubmitErrorText({ response: { status: 400, data: { message: '改签单已过期，请重新报价' } } })
    ).toBe('改签单已过期，请重新报价');
  });

  it('无后端 message 时按状态兜底', () => {
    expect(changeSubmitErrorText({ response: { status: 500, data: {} } })).toBe('改签提交失败，请稍后重试');
    expect(changeSubmitErrorText(new Error('network'))).toBe('网络开小差了，请检查网络后重试');
  });
});

describe('改签记录展示', () => {
  it('路由摘要拼接原/新门店与日期', () => {
    expect(
      changeRouteText({
        from_store_name: '爪爪寄养·静安店',
        from_check_in_date: '2026-12-20',
        from_check_out_date: '2026-12-22',
        to_store_name: '爪爪寄养·徐汇店',
        to_check_in_date: '2026-12-21',
        to_check_out_date: '2026-12-23',
      })
    ).toBe('爪爪寄养·静安店 2026-12-20 ~ 2026-12-22 → 爪爪寄养·徐汇店 2026-12-21 ~ 2026-12-23');
  });

  it('状态映射覆盖 pending_payment / applied / cancelled', () => {
    expect(CHANGE_STATUS_MAP.pending_payment.label).toBe('待补差价');
    expect(CHANGE_STATUS_MAP.applied.label).toBe('已生效');
    expect(CHANGE_STATUS_MAP.cancelled.label).toBe('已取消');
  });
});
