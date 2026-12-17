import { describe, expect, it } from 'vitest';
import {
  notificationTarget,
  notificationType,
  notificationTypeMap,
  unreadBadge,
  unreadCountOf,
} from '../src/utils/notification';

describe('站内通知映射（B-16）', () => {
  it('覆盖预约、订单、售后、疫苗与库存五类通知', () => {
    expect(notificationTypeMap.booking_confirmed.label).toBe('预约已确认');
    expect(notificationTypeMap.after_sale_update.label).toBe('售后进度');
    expect(notificationTypeMap.vaccine_expiring.label).toBe('疫苗提醒');
    expect(notificationTypeMap.low_stock_digest.label).toBe('库存预警');
    expect(notificationTypeMap.order_paid.label).toBe('订单已支付');
    expect(notificationType('unknown_type').label).toBe('通知');
  });

  it('按引用类型跳转到对应详情', () => {
    expect(notificationTarget({ ref_type: 'boarding_booking', ref_id: 8 })).toBe('/boarding/bookings/8');
    expect(notificationTarget({ ref_type: 'order', ref_id: 3 })).toBe('/orders/3');
    expect(notificationTarget({ ref_type: 'after_sale', ref_id: 2 })).toBe('/after-sales/2');
    expect(notificationTarget({ ref_type: 'pet', ref_id: 1 })).toBe('/pets');
    expect(notificationTarget({ ref_type: 'product', ref_id: 5 })).toBe('/admin/products');
    expect(notificationTarget({ ref_type: 'unknown', ref_id: 1 })).toBe('');
    // 引用缺失时回到列表，避免死链
    expect(notificationTarget({ ref_type: 'order', ref_id: null })).toBe('/orders');
  });

  it('未读数兼容数字与对象两种返回', () => {
    expect(unreadCountOf(3)).toBe(3);
    expect(unreadCountOf({ unread: 5 })).toBe(5);
    expect(unreadCountOf({ count: '2' })).toBe(2);
    expect(unreadCountOf(null)).toBe(0);
    expect(unreadBadge(3)).toBe('3');
    expect(unreadBadge(120)).toBe('99+');
  });
});
