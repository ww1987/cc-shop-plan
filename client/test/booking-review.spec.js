// B-21 评价前端口径：仅 completed 可评（Q-10）、一单一评不可改、表单校验与均分展示
import { describe, expect, it } from 'vitest';
import {
  canReview,
  ratingAvgText,
  ratingCountText,
  reviewBlockedReason,
  reviewSubmitErrorText,
  toReviewPayload,
  validateReviewForm,
} from '../src/utils/review';

const BOOKING = (overrides = {}) => ({ id: 1, status: 'completed', review: null, ...overrides });

describe('仅 completed 预约可评价（Q-10）', () => {
  it('completed 且未评价时可评价', () => {
    expect(canReview(BOOKING())).toBe(true);
    expect(reviewBlockedReason(BOOKING())).toBe('');
  });

  it('checked_out / confirmed / cancelled 一律不可评价', () => {
    for (const status of ['checked_out', 'confirmed', 'checked_in', 'cancelled', 'rejected']) {
      const booking = BOOKING({ status });
      expect(canReview(booking)).toBe(false);
      expect(reviewBlockedReason(booking)).toBe('完成寄养后才可评价');
    }
  });

  it('已评价的 completed 预约不可再评（一单一评、不可修改）', () => {
    const booking = BOOKING({ review: { id: 9, rating: 5, status: 'visible' } });
    expect(canReview(booking)).toBe(false);
    expect(reviewBlockedReason(booking)).toBe('该预约已评价，评价提交后不可修改');
  });

  it('预约未加载时不可评价', () => {
    expect(canReview(null)).toBe(false);
    expect(reviewBlockedReason(null)).toBe('预约信息加载中');
  });
});

describe('评价表单校验（与后端契约 §9 同口径）', () => {
  it('评分必须是 1~5 的整数', () => {
    for (const rating of [0, 6, 4.5, -1]) {
      expect(validateReviewForm({ rating })).toBe('评分必须是 1~5 的整数');
    }
    expect(validateReviewForm({ rating: undefined })).toBe('评分必须是 1~5 的整数');
  });

  it('内容超 500 字拒绝', () => {
    expect(validateReviewForm({ rating: 5, content: '好'.repeat(501) })).toBe(
      '评价内容不能超过 500 字'
    );
    expect(validateReviewForm({ rating: 5, content: '好'.repeat(500) })).toBe('');
  });

  it('照片最多 3 张且必须是 http/https 链接', () => {
    expect(
      validateReviewForm({
        rating: 5,
        photoUrls: ['https://a.com/1.jpg', 'https://a.com/2.jpg', 'https://a.com/3.jpg', 'https://a.com/4.jpg'],
      })
    ).toBe('照片最多 3 张');
    expect(validateReviewForm({ rating: 5, photoUrls: ['ftp://a.com/1.jpg'] })).toBe(
      '照片地址必须是合法的 http/https 链接'
    );
  });

  it('合法边界：仅评分或评分 + 内容 + 照片均通过', () => {
    expect(validateReviewForm({ rating: 5 })).toBe('');
    expect(
      validateReviewForm({ rating: 4, content: '照顾得很好', photoUrls: ['https://example.com/a.jpg'] })
    ).toBe('');
  });
});

describe('提交载荷与展示口径', () => {
  it('空内容与空照片不下发', () => {
    expect(toReviewPayload({ rating: 5, content: '  ', photoUrls: ['', '  '] })).toEqual({ rating: 5 });
    expect(
      toReviewPayload({ rating: 3, content: '不错', photoUrls: [' https://a.com/1.jpg ', ''] })
    ).toEqual({ rating: 3, content: '不错', photoUrls: ['https://a.com/1.jpg'] });
  });

  it('门店均分保留 1 位小数，无评价时展示占位', () => {
    expect(ratingAvgText({ rating_avg: 4, rating_count: 3 })).toBe('4.0');
    expect(ratingAvgText({ rating_avg: 3.75, rating_count: 4 })).toBe('3.8');
    expect(ratingAvgText({ rating_avg: null, rating_count: 0 })).toBe('暂无评分');
    expect(ratingCountText({ rating_count: 0 })).toBe('暂无评价');
    expect(ratingCountText({ rating_count: 3 })).toBe('3 条评价');
  });

  it('评价提交失败透传后端 message（409 已评价 / 400 校验）', () => {
    expect(
      reviewSubmitErrorText({ response: { status: 409, data: { message: '该预约已评价' } } })
    ).toBe('该预约已评价');
    expect(
      reviewSubmitErrorText({ response: { status: 400, data: { message: '完成寄养后才可评价' } } })
    ).toBe('完成寄养后才可评价');
    expect(reviewSubmitErrorText({ response: { status: 500, data: {} } })).toBe('评价提交失败，请稍后重试');
  });
});
