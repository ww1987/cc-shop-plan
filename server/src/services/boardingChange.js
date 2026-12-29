const db = require('../db');
const { HttpError } = require('./order');
const B = require('./boarding');

// B-20 口径（契约 §8）：仅 confirmed 可改签；差价未补不生效（Q-09）；待补差单 30 分钟过期
const PENDING_WINDOW_MINUTES = 30;
const MAX_REASON_LENGTH = 200;

function normalizeReason(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new HttpError(400, '改签原因必须是字符串');
  const reason = value.trim();
  if (reason.length > MAX_REASON_LENGTH) {
    throw new HttpError(400, `改签原因不能超过 ${MAX_REASON_LENGTH} 个字符`);
  }
  return reason;
}

function normalizeId(value, field) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${field}不合法`);
  return id;
}

// B-20 仅允许 confirmed；checked_in 及终态 400（契约 §8.1/§8.5）
function assertChangeable(booking) {
  if (booking.status === 'checked_in') throw new HttpError(400, '已入住预约不可改签');
  if (booking.status !== 'confirmed') throw new HttpError(400, '当前预约状态不可改签');
}

// 新日期重走创建同款校验：不早于今天、离店晚于入住、晚数与可约窗口上限
function validateChangeDates(checkInRaw, checkOutRaw) {
  const checkIn = B.normalizeDate(checkInRaw, '入住日期');
  const checkOut = B.normalizeDate(checkOutRaw, '离店日期');
  const today = B.shanghaiToday();
  if (checkIn < today) throw new HttpError(400, '入住日期不能早于今天');
  if (checkOut <= checkIn) throw new HttpError(400, '离店日期必须晚于入住日期');
  const nights = B.diffDays(checkIn, checkOut);
  if (nights > B.MAX_NIGHTS) throw new HttpError(400, `单次预约最多 ${B.MAX_NIGHTS} 晚`);
  if (B.diffDays(today, checkOut) > B.MAX_ADVANCE_DAYS) {
    throw new HttpError(400, `离店日期超出最大可预约范围（${B.MAX_ADVANCE_DAYS} 天内）`);
  }
  return { checkIn, checkOut, nights };
}

async function loadTargetRoomType(targetRoomTypeId, tx = db) {
  const roomType = await tx.get(
    `SELECT rt.*, s.name AS store_name, s.status AS store_status
     FROM boarding_room_types rt JOIN stores s ON s.id = rt.store_id
     WHERE rt.id = ?`,
    [targetRoomTypeId]
  );
  if (!roomType) throw new HttpError(404, '房型不存在');
  if (roomType.status !== 'active' || roomType.store_status !== 'active') {
    throw new HttpError(400, '目标门店或房型当前不可用');
  }
  return roomType;
}

// 改签总额 = 新日期房费 + 重算附加服务；per_night 按新晚数重算，per_stay/per_unit 沿用原快照
async function recalcServices(bookingId, nights, tx = db) {
  const items = await tx.all('SELECT * FROM boarding_order_items WHERE booking_id = ?', [bookingId]);
  let totalCents = 0;
  const updates = [];
  for (const item of items) {
    let quantity = item.quantity;
    let amountCents = item.amount_cents;
    if (item.pricing_type === 'per_night') {
      quantity = nights;
      amountCents = item.unit_price_cents * nights;
    }
    totalCents += amountCents;
    if (quantity !== item.quantity || amountCents !== item.amount_cents) {
      updates.push({ id: item.id, quantity, amountCents });
    }
  }
  return { totalCents, updates };
}

/**
 * 逐晚评估新日期房态（只读或占用前校验共用）。
 * 未开放 400 / 已满 409，与创建预约同文案；data.reason 供报价接口转为 can_change=false。
 */
async function evaluateChangeNights(roomTypeId, checkIn, checkOut, tx = db) {
  const nightly = [];
  for (const date of B.enumerateStayDates(checkIn, checkOut)) {
    const row = await tx.get(
      'SELECT price_cents, available_count FROM boarding_inventory WHERE room_type_id = ? AND stay_date = ?',
      [roomTypeId, date]
    );
    if (!row) {
      throw new HttpError(400, `所选日期未开放预约（${date}）`, { reason: 'DATE_NOT_OPENED' });
    }
    nightly.push({ date, price_cents: row.price_cents });
    if (row.available_count < 1) {
      throw new HttpError(409, `所选日期已满（${date}），请调整日期或房型`, { reason: 'DATE_SOLD_OUT' });
    }
  }
  return nightly;
}

// 校验并解析改签目标：门店/房型可用、物种匹配、日期与房态可订；返回新总额所需全部数据
async function resolveChangeTarget(booking, body, tx = db) {
  const targetStoreId = normalizeId(body.targetStoreId, '目标门店 ID');
  const targetRoomTypeId = normalizeId(body.targetRoomTypeId, '目标房型 ID');
  const { checkIn, checkOut, nights } = validateChangeDates(body.checkInDate, body.checkOutDate);

  const roomType = await loadTargetRoomType(targetRoomTypeId, tx);
  if (roomType.store_id !== targetStoreId) {
    throw new HttpError(400, '目标房型不属于目标门店');
  }
  if (roomType.pet_species !== 'all' && roomType.pet_species !== booking.pet_species) {
    throw new HttpError(400, '该房型不适用于所选宠物的物种');
  }

  const nightly = await evaluateChangeNights(roomType.id, checkIn, checkOut, tx);
  const roomTotalCents = nightly.reduce((sum, item) => sum + item.price_cents, 0);
  const services = await recalcServices(booking.id, nights, tx);

  return {
    storeId: roomType.store_id,
    storeName: roomType.store_name,
    roomTypeId: roomType.id,
    roomTypeName: roomType.name,
    checkIn,
    checkOut,
    nights,
    nightly,
    roomTotalCents,
    servicesTotalCents: services.totalCents,
    serviceUpdates: services.updates,
    toTotalCents: roomTotalCents + services.totalCents,
    fromTotalCents: (booking.room_total_cents || 0) + (booking.services_total_cents || 0),
  };
}

function genChangeNo() {  const now = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join('');
  return `BC${stamp}${pad(Math.floor(Math.random() * 10000), 4)}`;
}

function serializeChange(change) {
  return {
    id: change.id,
    change_no: change.change_no,
    booking_id: change.booking_id,
    from_store_name: change.from_store_name,
    to_store_name: change.to_store_name,
    from_check_in_date: change.from_check_in_date,
    from_check_out_date: change.from_check_out_date,
    to_check_in_date: change.to_check_in_date,
    to_check_out_date: change.to_check_out_date,
    from_total_cents: change.from_total_cents,
    to_total_cents: change.to_total_cents,
    diff_cents: change.diff_cents,
    status: change.status,
    reason: change.reason,
    expires_at: change.expires_at,
    applied_at: change.applied_at,
    created_at: change.created_at,
  };
}

async function insertChange(tx, booking, target, { status, reason, createdBy, diffCents }) {
  const info = await tx.run(
    `INSERT INTO boarding_booking_changes
       (change_no, booking_id, user_id, from_store_id, to_store_id,
        from_store_name, to_store_name, from_room_type_id, to_room_type_id,
        from_room_type_name, to_room_type_name, from_check_in_date, from_check_out_date,
        to_check_in_date, to_check_out_date, from_total_cents, to_total_cents, diff_cents,
        status, reason, created_by, expires_at, applied_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
             ${status === 'pending_payment' ? 'DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)' : 'NULL'},
             ${status === 'applied' ? 'UTC_TIMESTAMP()' : 'NULL'})`,
    [
      genChangeNo(),
      booking.id,
      booking.user_id,
      booking.store_id,
      target.storeId,
      booking.store_name,
      target.storeName,
      booking.room_type_id,
      target.roomTypeId,
      booking.room_type_name,
      target.roomTypeName,
      booking.check_in_date,
      booking.check_out_date,
      target.checkIn,
      target.checkOut,
      target.fromTotalCents,
      target.toTotalCents,
      diffCents,
      status,
      reason,
      createdBy ?? null,
      ...(status === 'pending_payment' ? [PENDING_WINDOW_MINUTES] : []),
    ]
  );
  return tx.get('SELECT * FROM boarding_booking_changes WHERE id = ?', [info.insertId]);
}

/**
 * 改签生效（Q-09 补差成功 / 差价 ≤ 0 直生效）：同一事务内
 * 释放原门店逐晚房态与原笼位 → 占用目标门店房态 → 更新预约快照与金额 → 写改签日志。
 * 任一步失败整体回滚；confirmed 预约无笼位，释放笼位为安全空操作（C-10）。
 */
async function applyChange(tx, booking, target, reason) {
  await B.releaseBookingInventory(booking, tx);
  await B.releaseCageAssignments(booking.id, 'change', tx);

  for (const { date } of target.nightly) {
    const info = await tx.run(
      `UPDATE boarding_inventory SET available_count = available_count - 1
       WHERE room_type_id = ? AND stay_date = ? AND available_count >= 1`,
      [target.roomTypeId, date]
    );
    if (!info.affectedRows) {
      throw new HttpError(409, `所选日期已满（${date}），请调整日期或房型`, { reason: 'DATE_SOLD_OUT' });
    }
  }

  for (const update of target.serviceUpdates) {
    await tx.run('UPDATE boarding_order_items SET quantity = ?, amount_cents = ? WHERE id = ?', [
      update.quantity,
      update.amountCents,
      update.id,
    ]);
  }

  await tx.run(
    `UPDATE boarding_bookings
     SET store_id = ?, store_name = ?, room_type_id = ?, room_type_name = ?,
         check_in_date = ?, check_out_date = ?, nights = ?, nightly_price_snapshot = ?,
         room_total_cents = ?, services_total_cents = ?, updated_at = UTC_TIMESTAMP()
     WHERE id = ?`,
    [
      target.storeId,
      target.storeName,
      target.roomTypeId,
      target.roomTypeName,
      target.checkIn,
      target.checkOut,
      target.nights,
      JSON.stringify(target.nightly),
      target.roomTotalCents,
      target.servicesTotalCents,
      booking.id,
    ]
  );
}

async function listChanges(bookingId, tx = db) {
  const rows = await tx.all(
    'SELECT * FROM boarding_booking_changes WHERE booking_id = ? ORDER BY id DESC',
    [bookingId]
  );
  return rows.map(serializeChange);
}

// 报价（契约 §8.2）：只读、不占用房态；结构性错误直接 400/404，房态问题返回 can_change=false
async function quoteChange(booking, body, tx = db) {
  assertChangeable(booking);
  try {
    const target = await resolveChangeTarget(booking, body, tx);
    const diffCents = target.toTotalCents - target.fromTotalCents;
    return {
      from_total_cents: target.fromTotalCents,
      to_total_cents: target.toTotalCents,
      diff_cents: diffCents,
      pay_cents: Math.max(diffCents, 0),
      refund_cents: Math.max(-diffCents, 0),
      can_change: true,
      message: null,
    };
  } catch (error) {
    if (error && error.data && error.data.reason) {
      return {
        from_total_cents: (booking.room_total_cents || 0) + (booking.services_total_cents || 0),
        to_total_cents: null,
        diff_cents: null,
        pay_cents: null,
        refund_cents: null,
        can_change: false,
        message: error.message,
      };
    }
    throw error;
  }
}

// DEF-01 生效唯一判据：目标与预约当前状态一致 = 该改签已生效（并发重复提交/补差）。
// 配合预约行锁串行化，保证并发重复请求只产生一条 applied、房态只扣一次；
// 连续多次改签（目标不同于当前状态）不受影响，故不使用 booking 级/签名级 DB 唯一约束。
function targetMatchesBooking(booking, target) {
  return (
    booking.store_id === target.storeId &&
    booking.room_type_id === target.roomTypeId &&
    booking.check_in_date === target.checkIn &&
    booking.check_out_date === target.checkOut
  );
}

// 提交改签（契约 §8.3）：差价 > 0 建待补差单（预约、房态均不变）；≤ 0 同事务直接生效
async function submitChange(booking, body, { createdBy } = {}, tx = db) {
  // DEF-01：先锁预约行串行化同一预约的并发提交，后续一律以锁后的最新快照为准
  const locked = await tx.get('SELECT * FROM boarding_bookings WHERE id = ? FOR UPDATE', [
    booking.id,
  ]);
  // NEW-03：锁后快照与请求建立时快照不一致，说明该请求与其它改签/补差并发，
  // 其报价基于旧快照已不可信，直接 409，由用户刷新后重新发起
  const staleSnapshot =
    locked.store_id !== booking.store_id ||
    locked.room_type_id !== booking.room_type_id ||
    locked.check_in_date !== booking.check_in_date ||
    locked.check_out_date !== booking.check_out_date;
  if (staleSnapshot) throw new HttpError(409, '预约信息已变更，请刷新后重试');
  assertChangeable(locked);

  // NEW-01/02/03：同一预约任何时刻最多一条 pending_payment——
  // 在目标解析与差价计算之前统一校验，对 diff > 0 / = 0 / < 0 三条路径同样生效：
  // 未过期 pending 直接 409（生效路径不得绕过）；过期单自动置 cancelled 让位。
  // NEW-03：pending 用 FOR UPDATE 当前读——REPEATABLE READ 下普通读走的还是
  // 事务建立时的旧快照，看不到并发事务刚提交的 pending，会造成孤儿待补差单
  const pending = await tx.get(
    `SELECT id, expires_at <= UTC_TIMESTAMP() AS expired
     FROM boarding_booking_changes WHERE booking_id = ? AND status = 'pending_payment'
     FOR UPDATE`,
    [locked.id]
  );
  if (pending) {
    if (pending.expired) {
      await tx.run(
        "UPDATE boarding_booking_changes SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'pending_payment'",
        [pending.id]
      );
    } else {
      throw new HttpError(409, '已有待补差的改签单，请先完成支付或取消');
    }
  }

  const reason = normalizeReason(body.reason);
  const target = await resolveChangeTarget(locked, body, tx);
  const diffCents = target.toTotalCents - target.fromTotalCents;

  if (diffCents > 0) {
    try {
      const change = await insertChange(tx, locked, target, {
        status: 'pending_payment',
        reason,
        createdBy,
        diffCents,
      });
      return {
        change_id: change.id,
        status: change.status,
        pay_cents: diffCents,
        refund_cents: 0,
        expires_at: change.expires_at,
        change: serializeChange(change),
      };
    } catch (error) {
      // 生成列唯一键兜底：并发重复改签
      if (db.isDuplicate(error) && String(error.key || '').includes('pending')) {
        throw new HttpError(409, '已有待补差的改签单，请先完成支付或取消');
      }
      throw error;
    }
  }

  // DEF-01：目标与当前预约状态一致说明该改签已被（并发请求）生效，直接 409 不再动房态
  if (targetMatchesBooking(locked, target)) {
    throw new HttpError(409, '该改签已生效，请勿重复提交');
  }
  await applyChange(tx, locked, target, reason);
  const change = await insertChange(tx, locked, target, {
    status: 'applied',
    reason,
    createdBy,
    diffCents,
  });
  return {
    change_id: change.id,
    status: change.status,
    pay_cents: 0,
    refund_cents: -diffCents,
    change: serializeChange(change),
  };
}

// 补差支付（契约 §8.4）：模拟支付成功后同一事务切换占用并置 applied
async function payChange(booking, changeId, tx = db) {
  // DEF-02：先锁预约行串行化，再锁改签单行并校验状态；并发补差时后来者读到已支付 → 409
  const locked = await tx.get('SELECT * FROM boarding_bookings WHERE id = ? FOR UPDATE', [
    booking.id,
  ]);
  assertChangeable(locked);
  const change = await tx.get(
    'SELECT * FROM boarding_booking_changes WHERE id = ? AND booking_id = ? FOR UPDATE',
    [changeId, locked.id]
  );
  if (!change) throw new HttpError(404, '改签单不存在');
  if (change.status === 'applied') throw new HttpError(409, '改签单已支付');
  if (change.status === 'cancelled') throw new HttpError(400, '改签单已取消');
  const expiredRow = await tx.get(
    'SELECT expires_at <= UTC_TIMESTAMP() AS expired FROM boarding_booking_changes WHERE id = ?',
    [change.id]
  );
  if (expiredRow.expired) throw new HttpError(400, '改签单已过期，请重新报价');

  // NEW-01 防线：预约当前状态必须仍是改签单的原始快照，否则按旧报价支付会错价迁移
  const fromMatches =
    locked.store_id === change.from_store_id &&
    locked.room_type_id === change.from_room_type_id &&
    locked.check_in_date === change.from_check_in_date &&
    locked.check_out_date === change.from_check_out_date;
  if (!fromMatches) {
    throw new HttpError(409, '预约信息已变更，该改签单已失效，请重新报价');
  }

  // 以改签单记录的目标重解析：门店/房型可能已下线或房态被占，逐晚重新校验
  const target = await resolveChangeTarget(
    locked,
    {
      targetStoreId: change.to_store_id,
      targetRoomTypeId: change.to_room_type_id,
      checkInDate: change.to_check_in_date,
      checkOutDate: change.to_check_out_date,
    },
    tx
  );
  // DEF-02：锁后目标已等于当前预约状态 = 已被并发请求生效，409 不再动房态
  if (targetMatchesBooking(locked, target)) {
    throw new HttpError(409, '该改签已生效，请勿重复提交');
  }
  await applyChange(tx, locked, target, change.reason);
  const info = await tx.run(
    "UPDATE boarding_booking_changes SET status = 'applied', applied_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'pending_payment'",
    [change.id]
  );
  if (!info.affectedRows) throw new HttpError(409, '改签单已支付');
  return locked.id;
}

// 取消待补差单：仅 pending_payment 可取消；不改变房态与预约
async function cancelChange(booking, changeId, tx = db) {
  // 锁改签单行：与并发补差串行化，避免「读时 pending、提交时已支付」
  const change = await tx.get(
    'SELECT * FROM boarding_booking_changes WHERE id = ? AND booking_id = ? FOR UPDATE',
    [changeId, booking.id]
  );
  if (!change) throw new HttpError(404, '改签单不存在');
  if (change.status === 'applied') throw new HttpError(409, '改签单已支付，不能取消');
  if (change.status === 'cancelled') throw new HttpError(400, '改签单已取消');
  await tx.run(
    "UPDATE boarding_booking_changes SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?",
    [change.id]
  );
  return { change_id: change.id, status: 'cancelled' };
}

module.exports = {
  PENDING_WINDOW_MINUTES,
  normalizeId,
  assertChangeable,
  quoteChange,
  submitChange,
  payChange,
  cancelChange,
  listChanges,
  serializeChange,
};
