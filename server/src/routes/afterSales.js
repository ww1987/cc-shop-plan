const db = require('../db');
const { createRouter } = require('../middleware/asyncRoute');
const { authRequired } = require('../middleware/auth');
const { HttpError } = require('../services/order');
const A = require('../services/afterSale');

const router = createRouter();
router.use(authRequired);

const MAX_PAGE_SIZE = 50;
const SELLABLE_ORDER_STATUSES = ['paid', 'shipped', 'completed'];

function normalizeId(value, field) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `${field}不合法`);
  return id;
}

function normalizeText(value, { field, max, required = false }) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${field}不能为空`);
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field}必须是字符串`);
  const text = value.trim();
  if (required && !text) throw new HttpError(400, `${field}不能为空`);
  if (text.length > max) throw new HttpError(400, `${field}不能超过 ${max} 个字符`);
  return text;
}

// 凭证仅允许 http/https 外链，避免 javascript:/data: 等协议进入前端 href（存储型 XSS）
function normalizeEvidenceUrl(value) {
  const text = normalizeText(value, { field: '凭证地址', max: 500 });
  if (!text) return '';
  let parsed;
  try {
    parsed = new URL(text);
  } catch (e) {
    throw new HttpError(400, '凭证地址必须是合法的 http/https 链接');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, '凭证地址必须是合法的 http/https 链接');
  }
  return text;
}

// P-12：支持 1~3 张凭证 URL，兼容旧的单图 evidenceUrl
function normalizeEvidenceUrls(body) {
  const raw = body.evidenceUrls ?? body.evidence_urls;
  if (raw === undefined || raw === null || raw === '') {
    const legacy = normalizeEvidenceUrl(body.evidenceUrl ?? body.evidence_url);
    return { evidenceUrl: legacy, evidenceUrls: legacy ? [legacy] : [] };
  }
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 3) {
    throw new HttpError(400, '凭证地址需为 1 到 3 张');
  }
  const evidenceUrls = raw.map(normalizeEvidenceUrl);
  return { evidenceUrl: evidenceUrls[0], evidenceUrls };
}

async function detailOf(row) {
  const order = await db.get('SELECT order_no FROM orders WHERE id = ?', [row.order_id]);
  return { ...(await A.serializeAfterSale(row)), order_no: order ? order.order_no : null };
}

// 申请售后（订单 + 商品行维度）
router.post('/', async (req, res) => {
  const body = req.body || {};
  const orderItemId = normalizeId(body.orderItemId, '订单商品行 ID');
  const type = body.type;
  if (!A.AFTER_SALE_TYPES.includes(type)) {
    throw new HttpError(400, `售后类型不合法，可选：${A.AFTER_SALE_TYPES.join(' / ')}`);
  }
  const reason = normalizeText(body.reason, { field: '申请原因', max: 500, required: true });
  const evidence = normalizeEvidenceUrls(body);

  const afterSaleId = await db.withTransaction(async (tx) => {
    const item = await tx.get(
      `SELECT oi.*, o.user_id, o.status AS order_status, o.completed_at
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.id = ?`,
      [orderItemId]
    );
    if (!item) throw new HttpError(400, '订单商品行不存在');
    // 非本人订单一律 404，不泄露存在性
    if (item.user_id !== req.user.id) throw new HttpError(404, '订单不存在');

    if (!SELLABLE_ORDER_STATUSES.includes(item.order_status)) {
      throw new HttpError(400, '该订单状态不可申请售后');
    }
    if (item.order_status === 'completed') {
      // 完成时间缺失（旧库/异常数据）不放行，避免无限期售后（AC-AS-01）
      if (!A.refundDeadline(item.completed_at)) {
        throw new HttpError(400, '订单完成时间缺失，暂不可申请售后，请联系客服');
      }
      if (!A.isWithinRefundWindow(item)) {
        throw new HttpError(400, '已超过订单完成后的 7 天售后时限');
      }
    }
    if (await A.findActiveAfterSale(item.id, tx)) {
      throw new HttpError(409, '该商品售后处理中');
    }

    const itemAmountCents = item.unit_price_cents * item.quantity;
    // S4-A1：锁定订单行后统计历史累计退款，避免并发重开绕过上限
    await tx.get('SELECT id FROM order_items WHERE id = ? FOR UPDATE', [item.id]);
    const refundedCents = await A.sumRefundedCents(item.id, tx);
    if (refundedCents >= itemAmountCents) {
      throw new HttpError(400, '该商品行已全额退款，不能重复申请');
    }
    try {
      return await A.insertAfterSale(
        {
          orderId: item.order_id,
          orderItemId: item.id,
          userId: req.user.id,
          productId: item.product_id,
          productName: item.product_name,
          quantity: item.quantity,
          itemAmountCents,
          type,
          reason,
          evidenceUrl: evidence.evidenceUrl,
          evidenceUrls: evidence.evidenceUrls,
        },
        tx
      );
    } catch (e) {
      if (db.isDuplicate(e) && String(e.key || '').includes('active_item')) {
        throw new HttpError(409, '该商品售后处理中');
      }
      throw e;
    }
  });

  res.json({ code: 0, data: await detailOf(await A.getAfterSale(afterSaleId)) });
});

// 我的售后列表（分页）
router.get('/', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(req.query.pageSize, 10) || 10));

  const where = ['user_id = ?'];
  const params = [req.user.id];
  const { status } = req.query;
  if (status !== undefined && status !== '') {
    if (!A.AFTER_SALE_STATUSES.includes(status)) throw new HttpError(400, '未知的售后状态');
    where.push('status = ?');
    params.push(status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM after_sales ${whereSql}`, params);
  const rows = await db.all(`SELECT * FROM after_sales ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`, [
    ...params,
    pageSize,
    (page - 1) * pageSize,
  ]);
  const list = [];
  for (const row of rows) list.push(await detailOf(row));

  res.json({ code: 0, data: { list, total: totalRow.n, page, pageSize } });
});

// 售后详情（本人隔离）
router.get('/:id', async (req, res) => {
  const afterSale = await A.getAfterSale(req.params.id, req.user.id);
  if (!afterSale) return res.status(404).json({ code: 404, message: '售后单不存在' });
  res.json({ code: 0, data: await detailOf(afterSale) });
});

// 撤销申请（仅待处理）
router.post('/:id/cancel', async (req, res) => {
  const afterSaleId = await db.withTransaction(async (tx) => {
    const afterSale = await A.getAfterSale(req.params.id, req.user.id, tx);
    if (!afterSale) throw new HttpError(404, '售后单不存在');
    if (afterSale.status !== 'applied') {
      throw new HttpError(400, '当前售后状态不可撤销');
    }
    const info = await tx.run(
      `UPDATE after_sales SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(),
         updated_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'applied'`,
      [afterSale.id]
    );
    if (!info.affectedRows) throw new HttpError(409, '售后状态已被其他操作变更，请刷新后重试');
    return afterSale.id;
  });

  res.json({ code: 0, data: await detailOf(await A.getAfterSale(afterSaleId)) });
});

// 填写退货物流（退货退款单审批通过后）
router.post('/:id/return-tracking', async (req, res) => {
  const body = req.body || {};
  const carrier = normalizeText(body.carrier, { field: '物流公司', max: 50, required: true });
  const trackingNo = normalizeText(body.trackingNo, { field: '物流单号', max: 32, required: true });
  if (!/^[A-Za-z0-9]{6,32}$/.test(trackingNo)) {
    throw new HttpError(400, '物流单号需为 6-32 位字母或数字');
  }

  const afterSaleId = await db.withTransaction(async (tx) => {
    const afterSale = await A.getAfterSale(req.params.id, req.user.id, tx);
    if (!afterSale) throw new HttpError(404, '售后单不存在');
    if (afterSale.type !== 'return_refund') throw new HttpError(400, '该售后单无需填写退货物流');
    if (afterSale.status !== 'approved') throw new HttpError(400, '当前售后状态不可填写退货物流');
    await tx.run(
      `UPDATE after_sales
       SET return_carrier = ?, return_tracking_no = ?, updated_at = UTC_TIMESTAMP()
       WHERE id = ? AND status = 'approved'`,
      [carrier, trackingNo, afterSale.id]
    );
    return afterSale.id;
  });

  res.json({ code: 0, data: await detailOf(await A.getAfterSale(afterSaleId)) });
});

module.exports = router;
