<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { createAfterSale } from '../api/afterSales';
import { formatCents } from '../utils';
import { FREIGHT_NOTE, freightText, orderFreight } from '../utils/freight';
import {
  AFTER_SALE_TYPES,
  afterSaleDeadline,
  afterSaleStatusMap,
  canApplyAfterSale,
  itemAmountCents,
} from '../utils/afterSale';
import { formatDateTime } from '../utils/datetime';
import { receiverSnapshotText } from '../utils/address';
import { safeExternalUrl } from '../utils/url';
import StatusTag from '../components/StatusTag.vue';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();
const order = ref(null);
const loading = ref(false);
const notFound = ref(false);
const loadError = ref(false);

const activeStep = computed(() => {
  const map = { pending: 0, paid: 1, shipped: 2, completed: 4 };
  return map[order.value?.status] ?? 0;
});
const isCancelled = computed(() => order.value?.status === 'cancelled');
const isAfterSaleEligible = computed(() =>
  ['paid', 'shipped', 'completed'].includes(order.value?.status)
);
const deadline = computed(() => afterSaleDeadline(order.value));

// 收件人快照：历史订单 / 手填地址订单为空串或 NULL，为空时只展示地址文本
const receiverText = computed(() => receiverSnapshotText(order.value || {}));

// 每行的申请资格：有处理中的售后时只展示进度，不再给入口
const itemStates = computed(() => {
  const map = {};
  for (const item of order.value?.items || []) {
    map[item.id] = canApplyAfterSale(order.value, item);
  }
  return map;
});

const applyDialog = ref(false);
const applyItem = ref(null);
const applyForm = reactive({ type: 'refund_only', reason: '', evidenceUrl: '' });
const applyError = ref('');
const submitting = ref(false);
const applyLimit = computed(() => (applyItem.value ? itemAmountCents(applyItem.value) : 0));

function openApply(item) {
  applyItem.value = item;
  applyForm.type = 'refund_only';
  applyForm.reason = '';
  applyForm.evidenceUrl = '';
  applyError.value = '';
  applyDialog.value = true;
}

async function submitApply() {
  applyError.value = '';
  const reason = applyForm.reason.trim();
  if (!reason) {
    applyError.value = '请填写申请原因（最多 500 字）';
    return;
  }
  const evidence = applyForm.evidenceUrl.trim();
  if (evidence && !safeExternalUrl(evidence)) {
    applyError.value = '凭证链接需以 http:// 或 https:// 开头';
    return;
  }
  submitting.value = true;
  try {
    await createAfterSale({
      orderItemId: applyItem.value.id,
      type: applyForm.type,
      reason,
      ...(evidence ? { evidenceUrl: evidence } : {}),
    });
    applyDialog.value = false;
    ElMessage.success('售后申请已提交，可在「我的售后」查看进度');
    await fetchOrder();
  } catch (e) {
    applyError.value = e.response?.data?.message || '提交失败，请稍后重试';
  } finally {
    submitting.value = false;
  }
}

async function fetchOrder() {
  loading.value = true;
  notFound.value = false;
  loadError.value = false;
  try {
    order.value = await api.get(`/orders/${route.params.id}`);
  } catch (e) {
    order.value = null;
    if (e.response?.status === 404) notFound.value = true;
    else loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function pay() {
  await ElMessageBox.confirm(
    `确认支付 ${formatCents(order.value.total_cents)} 吗？（演示环境，不会真实扣款）`,
    '模拟支付',
    { type: 'info', confirmButtonText: '确认支付', cancelButtonText: '取消' }
  );
  order.value = await api.post(`/orders/${order.value.id}/pay`);
  ElMessage.success('支付成功');
}

async function cancel() {
  await ElMessageBox.confirm('确定取消该订单？库存将被退回。', '取消订单', { type: 'warning' });
  order.value = await api.post(`/orders/${order.value.id}/cancel`);
  ElMessage.success('订单已取消');
}

onMounted(fetchOrder);
</script>

<template>
  <div class="order-detail">
    <div class="detail-top">
      <router-link to="/orders" class="back-link"><span aria-hidden="true">←</span> 返回订单列表</router-link>
      <p class="eyebrow">Order Detail</p>
    </div>

    <LoadingSkeleton v-if="loading && !order" variant="rows" :count="3" />

    <div v-else-if="order" class="detail-card">
      <header class="detail-head">
        <div>
          <p class="eyebrow">订单号</p>
          <h1 class="order-no">{{ order.order_no }}</h1>
          <p class="order-time">下单时间：{{ formatDateTime(order.created_at) }}</p>
        </div>
        <StatusTag :status="order.status" />
      </header>

      <el-alert
        v-if="isCancelled"
        title="该订单已取消，商品库存已退回"
        type="info"
        :closable="false"
        class="alert"
      />
      <el-steps v-else :active="activeStep" finish-status="success" align-center class="steps">
        <el-step title="待支付" />
        <el-step title="已支付" />
        <el-step title="已发货" />
        <el-step title="已完成" />
      </el-steps>

      <section class="block">
        <div class="block-head">
          <h2>商品清单</h2>
          <span class="block-meta">{{ order.items.length }} 种商品</span>
        </div>
        <p v-if="deadline && isAfterSaleEligible" class="as-deadline">
          售后申请截止 {{ deadline }}（订单完成后 7 个自然日内）
        </p>
        <ul class="item-list">
          <li v-for="item in order.items" :key="item.id" class="item-row">
            <div class="item-info">
              <span class="item-name">{{ item.product_name }}</span>
              <span class="item-meta">
                {{ formatCents(item.unit_price_cents) }} × {{ item.quantity }} · 行实付
                {{ formatCents(itemAmountCents(item)) }}
              </span>
              <div v-if="item.after_sale" class="item-after-sale">
                <StatusTag :status="item.after_sale.status" :map="afterSaleStatusMap" />
                <span class="as-type">{{ item.after_sale.type_label }}</span>
                <span v-if="item.after_sale.refund_cents" class="as-refund">
                  退款 {{ formatCents(item.after_sale.refund_cents) }}
                  <template v-if="item.after_sale.refunded_at">
                    · {{ formatDateTime(item.after_sale.refunded_at) }}
                  </template>
                </span>
                <router-link :to="`/after-sales/${item.after_sale.id}`" class="as-link">
                  查看售后
                </router-link>
              </div>
              <p
                v-else-if="isAfterSaleEligible && itemStates[item.id] && !itemStates[item.id].ok && itemStates[item.id].reason"
                class="as-hint"
              >
                {{ itemStates[item.id].reason }}
              </p>
            </div>
            <div class="item-side">
              <span class="item-sub">{{ formatCents(item.unit_price_cents * item.quantity) }}</span>
              <el-button
                v-if="itemStates[item.id]?.ok"
                size="small"
                class="as-btn"
                @click="openApply(item)"
              >
                {{ item.after_sale ? '重新申请' : '申请售后' }}
              </el-button>
            </div>
          </li>
        </ul>
      </section>

      <section class="block">
        <div class="block-head">
          <h2>费用明细</h2>
        </div>
        <dl class="fee-list">
          <div class="fee-row">
            <dt>商品金额</dt>
            <dd>{{ formatCents(orderFreight(order).goodsCents) }}</dd>
          </div>
          <div class="fee-row">
            <dt>运费<template v-if="order.province">（{{ order.province }}）</template></dt>
            <dd>{{ freightText(order) }}</dd>
          </div>
          <div class="fee-row is-total">
            <dt>合计</dt>
            <dd>{{ formatCents(orderFreight(order).totalCents) }}</dd>
          </div>
        </dl>
        <p class="fee-note">{{ FREIGHT_NOTE }}</p>
      </section>

      <section class="block">
        <div class="block-head">
          <h2>收货信息</h2>
        </div>
        <p v-if="receiverText" class="receiver-line">{{ receiverText }}</p>
        <p class="address">{{ order.address || '（订单未填写收货地址）' }}</p>
      </section>

      <!-- P-09 物流信息：发货后展示承运商/运单号与节点时间线（event_time DESC） -->
      <section v-if="order.carrier || (order.shipment_events && order.shipment_events.length)" class="block">
        <div class="block-head">
          <h2>物流信息</h2>
          <span v-if="order.carrier" class="block-meta">
            {{ order.carrier }} · 运单号 <span class="ship-tracking">{{ order.tracking_no }}</span>
            <template v-if="order.shipped_at"> · 发货于 {{ formatDateTime(order.shipped_at) }}</template>
          </span>
        </div>
        <p v-if="!order.shipment_events?.length" class="ship-empty">
          暂无物流节点，商家发货后可在本页查看运输进展。
        </p>
        <el-timeline v-else class="ship-timeline">
          <el-timeline-item
            v-for="event in order.shipment_events"
            :key="event.id"
            :timestamp="formatDateTime(event.event_time)"
            placement="top"
            type="primary"
          >
            {{ event.description }}
          </el-timeline-item>
        </el-timeline>
        <p v-if="order.tracking_no" class="ship-note">
          可复制运单号 {{ order.tracking_no }} 到「{{ order.carrier }}」官网查询全程轨迹。
        </p>
      </section>

      <div class="footer-bar">
        <div class="amount">
          <span class="amount-label">订单金额</span>
          <span class="price">{{ formatCents(order.total_cents) }}</span>
        </div>
        <div class="actions">
          <el-button v-if="order.status === 'pending'" @click="cancel">取消订单</el-button>
          <el-button v-if="order.status === 'pending'" type="primary" @click="pay">模拟支付</el-button>
        </div>
      </div>
    </div>

    <div v-else-if="loadError" class="page-card">
      <EmptyState mark="!" title="订单加载失败" hint="网络开小差了，请检查网络后重试。">
        <el-button type="primary" @click="fetchOrder">重新加载</el-button>
      </EmptyState>
    </div>

    <div v-else-if="notFound" class="page-card">
      <EmptyState mark="无" title="订单不存在" hint="可能已被删除，回订单列表看看其它记录。">
        <el-button @click="router.push('/orders')">返回订单列表</el-button>
      </EmptyState>
    </div>

    <el-dialog
      v-model="applyDialog"
      title="申请售后"
      width="520px"
      :close-on-click-modal="false"
      append-to-body
    >
      <div v-if="applyItem" class="apply-body">
        <p class="apply-item">{{ applyItem.product_name }} × {{ applyItem.quantity }}</p>
        <p class="apply-limit">
          本行实付 <strong>{{ formatCents(applyLimit) }}</strong> · 退款金额由客服审核时录入，不超过该金额
        </p>
        <p class="apply-note">退款按商品实付计算，运费不在退款范围内（整单取消除外）。</p>
        <el-form label-position="top" @submit.prevent>
          <el-form-item label="售后类型">
            <el-radio-group v-model="applyForm.type">
              <el-radio v-for="type in AFTER_SALE_TYPES" :key="type.value" :value="type.value">
                {{ type.label }}
              </el-radio>
            </el-radio-group>
            <p class="apply-hint">
              {{ AFTER_SALE_TYPES.find((type) => type.value === applyForm.type)?.hint }}
            </p>
          </el-form-item>
          <el-form-item label="申请原因" required>
            <el-input
              v-model="applyForm.reason"
              type="textarea"
              :rows="3"
              maxlength="500"
              show-word-limit
              placeholder="例如：收到时外包装破损，零食袋漏气"
            />
          </el-form-item>
          <el-form-item label="凭证链接（可选）">
            <el-input v-model="applyForm.evidenceUrl" maxlength="500" placeholder="https://... 图片或截图地址" />
          </el-form-item>
        </el-form>
        <p v-if="applyError" class="apply-error" role="alert">{{ applyError }}</p>
      </div>
      <template #footer>
        <el-button @click="applyDialog = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitApply">提交申请</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.order-detail {
  min-height: 320px;
}

.detail-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 28px;
}

.detail-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 32px;
}

.detail-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 20px;
  padding-bottom: 22px;
  border-bottom: 1px solid var(--ink);
}

.order-no {
  margin: 8px 0 6px;
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.order-time {
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.alert,
.steps {
  margin: 28px 0;
}

.steps {
  padding: 22px 0;
  border-bottom: 1px solid var(--line);
}

.block {
  padding-top: 26px;
}

.block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.block-head h2 {
  margin: 0;
  font-size: 18px;
}

.block-meta {
  font-size: 12px;
  color: var(--muted-2);
}

.item-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--line);
}

.item-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 24px;
  padding: 14px 0;
  border-bottom: 1px solid var(--line);
}

.item-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.item-name {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.item-meta {
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.item-sub {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.item-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.item-after-sale {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
}

.as-type {
  font-size: 11px;
  color: var(--muted-2);
}

.as-refund {
  font-size: 11.5px;
  color: var(--brand-700);
  font-variant-numeric: tabular-nums;
}

.as-link {
  font-size: 12px;
  color: var(--ink-soft);
  border-bottom: 1px solid var(--line-strong);
  transition: color 0.16s ease, border-color 0.16s ease;
}

.as-link:hover {
  color: var(--brand-700);
  border-color: var(--brand-600);
}

.as-hint {
  margin: 6px 0 0;
  font-size: 11.5px;
  color: var(--muted-2);
}

.as-deadline {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--muted);
}

.as-btn {
  --el-button-bg-color: transparent;
  --el-button-border-color: var(--brand-600);
  --el-button-text-color: var(--brand-700);
  --el-button-hover-bg-color: var(--brand-600);
  --el-button-hover-border-color: var(--brand-600);
  --el-button-hover-text-color: var(--surface);
}

.apply-item {
  margin: 0 0 4px;
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.apply-limit {
  margin: 0 0 18px;
  font-size: 12px;
  color: var(--muted);
}

.apply-limit strong {
  color: var(--brand-700);
  font-variant-numeric: tabular-nums;
}

.apply-note {
  margin: -8px 0 18px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted-2);
}

.apply-hint {
  flex: 0 0 100%;
  width: 100%;
  margin: 6px 0 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--muted-2);
}

.apply-error {
  margin: 0;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border: 1px solid var(--el-color-danger-light-7);
  border-radius: var(--radius-control);
}

.receiver-line {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--ink-soft);
}

.address {
  padding: 16px 18px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-soft);
}

.ship-tracking {
  font-family: var(--font-mono);
  color: var(--ink-soft);
}

.ship-empty {
  margin: 0;
  font-size: 12.5px;
  color: var(--muted-2);
}

.ship-timeline {
  padding: 6px 4px 0;
  max-width: 560px;
}

.ship-timeline :deep(.el-timeline-item__content) {
  font-size: 13px;
  color: var(--ink-soft);
}

.ship-note {
  margin-top: 12px;
  font-size: 11.5px;
  color: var(--muted-2);
}

.fee-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fee-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 12.5px;
  color: var(--ink-soft);
}

.fee-row dd {
  font-variant-numeric: tabular-nums;
}

.fee-row.is-total {
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px dashed var(--line-strong);
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.fee-note {
  margin-top: 10px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted-2);
}

.footer-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
  margin-top: 30px;
  padding-top: 22px;
  border-top: 1px solid var(--ink);
}

.amount {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.amount-label {
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--muted);
}

.amount .price {
  font-size: 30px;
}

.actions {
  display: flex;
  gap: 12px;
}

@media (max-width: 760px) {
  .detail-card {
    padding: 22px 18px;
  }

  .item-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 10px;
  }

  .item-side {
    width: 100%;
    align-items: center;
    flex-direction: row;
    justify-content: space-between;
  }

  .order-no {
    font-size: 18px;
  }

  .steps :deep(.el-step__title) {
    font-size: 11px;
  }

  .footer-bar {
    align-items: flex-start;
    flex-direction: column;
  }

  .actions {
    width: 100%;
  }

  .actions :deep(.el-button) {
    flex: 1;
  }
}
</style>
