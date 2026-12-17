// 站内通知服务（B-16）：所有业务在同一事务内写入，失败只记日志不回滚主流程
const db = require('../db');

const NOTIFICATION_TYPES = [
  'booking_confirmed',
  'booking_checked_in',
  'booking_checked_out',
  'booking_cancelled',
  'booking_rejected',
  'vaccine_expiring',
  'after_sale_update',
  'low_stock_digest',
];

/**
 * 写入一条站内通知。dedupeKey 与 user_id 组成唯一键，重复触发不会新增。
 * @param {{run: Function}} tx 事务句柄或 db
 * @returns {Promise<number|null>} 新通知 ID；重复/失败返回 null
 */
async function notify(
  tx,
  { userId, type, title, body, refType = null, refId = null, dedupeKey }
) {
  if (!NOTIFICATION_TYPES.includes(type)) {
    console.error(`[notification] 未知通知类型：${type}`);
    return null;
  }
  try {
    const info = await tx.run(
      `INSERT INTO notifications (user_id, type, title, body, ref_type, ref_id, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE id = id`,
      [userId, type, title, body, refType, refId, dedupeKey]
    );
    return info.affectedRows === 1 ? info.insertId : null;
  } catch (error) {
    // 死锁/锁等待超时必须交给 withTransaction 重试，不能吞掉（G-1）
    if (error.errno === 1213 || error.errno === 1205 || ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
      throw error;
    }
    // 其他通知失败不影响主流程（需求 B-16 业务规则）
    console.error(`[notification] 写入失败（user=${userId}, type=${type}）：${error.message}`);
    return null;
  }
}

function serializeNotification(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    ref_type: row.ref_type,
    ref_id: row.ref_id,
    read_at: row.read_at,
    created_at: row.created_at,
  };
}

module.exports = { NOTIFICATION_TYPES, notify, serializeNotification };
