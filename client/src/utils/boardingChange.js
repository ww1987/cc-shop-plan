// 寄养改签（B-20）展示口径：报价软失败、待补差提示、提交失败文案
// 与后端契约 v4.2 §8 对齐：差价 > 0 需补差，pending 期间预约与房态均不变（Q-09）
import { formatCents } from './index';

export const CHANGE_STATUS_MAP = {
  pending_payment: { label: '待补差价', tone: 'warn' },
  applied: { label: '已生效', tone: 'green' },
  cancelled: { label: '已取消', tone: 'neutral' },
};

// 报价结果 → 展示视图：can_change=false（软失败）时 blocked=true，带后端原因
export function changeQuoteView(quote) {
  if (!quote) return null;
  if (!quote.can_change) {
    return {
      blocked: true,
      message: quote.message || '当前条件暂不可改签，请调整门店、房型或日期',
      fromTotalCents: quote.from_total_cents ?? null,
      diffText: '',
      payText: '',
      refundText: '',
    };
  }
  const { diff_cents: diff, pay_cents: pay, refund_cents: refund } = quote;
  return {
    blocked: false,
    message: '',
    fromTotalCents: quote.from_total_cents ?? null,
    diffText:
      diff > 0 ? `需补差价 ${formatCents(diff)}` : diff < 0 ? `将退差价 ${formatCents(-diff)}` : '无差价',
    payText: pay > 0 ? formatCents(pay) : '',
    refundText: refund > 0 ? formatCents(refund) : '',
  };
}

// 待补差单的未生效提示（Q-09：差价未补不生效）
export function pendingChangeNotice(change) {
  if (!change || change.status !== 'pending_payment') return '';
  const diff = Number(change.diff_cents || 0);
  const amount = diff > 0 ? `需补差价 ${formatCents(diff)}` : diff < 0 ? `将退差价 ${formatCents(-diff)}` : '无差价';
  return `存在待补差的改签单（${amount}）：在补差完成前，预约信息与房态均未变更。`;
}

// 提交/补差失败文案：优先后端 message（409 已有待补差单、409 满房、400 已过期等）
export function changeSubmitErrorText(error) {
  return (
    error?.response?.data?.message ||
    (error?.response ? '改签提交失败，请稍后重试' : '网络开小差了，请检查网络后重试')
  );
}

// 改签单摘要行：爪爪·静安店 12-20 ~ 12-22 → 爪爪·徐汇店 12-21 ~ 12-23
export function changeRouteText(change) {
  if (!change) return '';
  return `${change.from_store_name} ${change.from_check_in_date} ~ ${change.from_check_out_date} → ${
    change.to_store_name
  } ${change.to_check_in_date} ~ ${change.to_check_out_date}`;
}
