<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { cancelAfterSale, getAfterSale } from '../api/afterSales';
import { formatCents } from '../utils';
import { afterSaleStatusMap, AFTER_SALE_FREIGHT_NOTE } from '../utils/afterSale';
import { formatDateTime } from '../utils/datetime';
import { safeExternalUrl } from '../utils/url';
import StatusTag from '../components/StatusTag.vue';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();
const record = ref(null);
const loading = ref(false);
const notFound = ref(false);
const loadError = ref(false);
const cancelling = ref(false);

const closed = computed(() => ['rejected', 'cancelled', 'closed'].includes(record.value?.status));
// 关闭/拒绝/撤销后允许对同一订单行重新申请（P-12）
const canReapply = computed(() => closed.value);

function closedAlert(record) {
  if (record?.status === 'rejected') {
    return {
      title: '本次售后已被拒绝',
      description: record.reject_reason || '未填写拒绝原因，可联系客服了解详情。',
      type: 'error',
    };
  }
  if (record?.status === 'closed') {
    return {
      title: '本次售后已关闭',
      description: '退款已完成或申请已结束，该状态为终态；如需再次售后，可在订单详情重新申请。',
      type: 'info',
    };
  }
  return {
    title: '本次售后已撤销',
    description: '该商品行已释放售后名额，可在订单详情重新申请。',
    type: 'info',
  };
}
// 凭证只允许 http/https，避免 javascript: 等伪协议被渲染成可点击链接
const evidenceUrl = computed(() => safeExternalUrl(record.value?.evidence_url));
const stepActive = computed(() => {
  const map = { applied: 0, approved: 1, refunded: 3 };
  return map[record.value?.status] ?? 0;
});

async function fetchRecord() {
  loading.value = true;
  notFound.value = false;
  loadError.value = false;
  try {
    record.value = await getAfterSale(route.params.id);
  } catch (e) {
    record.value = null;
    if (e.response?.status === 404) notFound.value = true;
    else loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function revoke() {
  const confirmed = await ElMessageBox.confirm(
    '撤销后本次申请失效，该商品行可以重新发起售后。是否撤销？',
    '撤销售后申请',
    { type: 'warning', confirmButtonText: '确认撤销', cancelButtonText: '保留申请' }
  ).catch(() => false);
  if (!confirmed) return;
  cancelling.value = true;
  try {
    record.value = await cancelAfterSale(record.value.id);
    ElMessage.success('售后申请已撤销');
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    cancelling.value = false;
  }
}

onMounted(fetchRecord);
</script>

<template>
  <div class="after-sale-detail">
    <div class="detail-top">
      <router-link to="/after-sales" class="back-link">
        <span aria-hidden="true">←</span> 返回我的售后
      </router-link>
      <p class="eyebrow">After Sale Detail</p>
    </div>

    <LoadingSkeleton v-if="loading && !record" variant="rows" :count="3" />

    <div v-else-if="record" class="detail-card">
      <header class="detail-head">
        <div>
          <p class="eyebrow">售后单号</p>
          <h1 class="as-no">{{ record.after_sale_no }}</h1>
          <p class="as-time">申请时间：{{ formatDateTime(record.applied_at) }}</p>
        </div>
        <StatusTag :status="record.status" :map="afterSaleStatusMap" />
      </header>

      <el-alert
        v-if="closed"
        :title="closedAlert(record).title"
        :description="closedAlert(record).description"
        :type="closedAlert(record).type"
        :closable="false"
        class="alert"
      />
      <el-steps v-else :active="stepActive" finish-status="success" align-center class="steps">
        <el-step title="待处理" />
        <el-step title="已同意" />
        <el-step title="已退款" />
      </el-steps>

      <section class="block">
        <div class="block-head">
          <h2>售后商品</h2>
          <router-link :to="`/orders/${record.order_id}`" class="order-link">
            订单 {{ record.order_no }} <span aria-hidden="true">→</span>
          </router-link>
        </div>
        <div class="product-row">
          <div>
            <p class="product-name">{{ record.product_name }}</p>
            <p class="product-meta">{{ record.type_label }} · 数量 × {{ record.quantity }}</p>
          </div>
          <div class="product-amount">
            <span class="amount-label">行实付</span>
            <strong>{{ formatCents(record.item_amount_cents) }}</strong>
          </div>
        </div>
      </section>

      <section class="block">
        <div class="block-head">
          <h2>申请信息</h2>
        </div>
        <dl class="info-grid">
          <div class="info-item">
            <dt>售后类型</dt>
            <dd>{{ record.type_label }}</dd>
          </div>
          <div class="info-item">
            <dt>当前状态</dt>
            <dd>{{ record.status_label }}</dd>
          </div>
          <div class="info-item">
            <dt>退款金额</dt>
            <dd :class="{ 'is-refund': record.refund_cents }">
              {{ record.refund_cents ? formatCents(record.refund_cents) : '待审核确认' }}
            </dd>
          </div>
          <div class="info-item">
            <dt>审批人</dt>
            <dd>{{ record.approver_name || '—' }}</dd>
          </div>
          <div v-if="record.reviewed_at" class="info-item">
            <dt>审批时间</dt>
            <dd>{{ formatDateTime(record.reviewed_at) }}</dd>
          </div>
          <div v-if="record.refunded_at" class="info-item">
            <dt>退款时间</dt>
            <dd>{{ formatDateTime(record.refunded_at) }}</dd>
          </div>
          <div v-if="record.cancelled_at" class="info-item">
            <dt>撤销时间</dt>
            <dd>{{ formatDateTime(record.cancelled_at) }}</dd>
          </div>
          <div v-if="record.closed_at" class="info-item">
            <dt>关闭时间</dt>
            <dd>{{ formatDateTime(record.closed_at) }}</dd>
          </div>
        </dl>
        <p class="freight-note">{{ AFTER_SALE_FREIGHT_NOTE }}</p>

        <div class="reason-block">
          <p class="reason-label">申请原因</p>
          <p class="reason-text">{{ record.reason }}</p>
        </div>

        <div v-if="record.evidence_url" class="evidence">
          <span class="reason-label">凭证</span>
          <a
            v-if="evidenceUrl"
            :href="evidenceUrl"
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
          >
            {{ record.evidence_url }}
          </a>
          <span v-else class="evidence-unsafe">
            链接不可访问（仅支持 http/https）：{{ record.evidence_url }}
          </span>
        </div>
      </section>

      <div class="footer-bar">
        <p class="footer-hint">
          {{ record.can_cancel ? '待处理的售后可以撤销，撤销后可重新申请。' : '演示环境不产生真实退款打款。' }}
        </p>
        <div class="actions">
          <el-button @click="router.push(`/orders/${record.order_id}`)">查看订单</el-button>
          <el-button v-if="canReapply" type="primary" @click="router.push(`/orders/${record.order_id}`)">
            重新申请
          </el-button>
          <el-button
            v-if="record.can_cancel"
            type="danger"
            plain
            :loading="cancelling"
            @click="revoke"
          >
            撤销申请
          </el-button>
        </div>
      </div>
    </div>

    <div v-else-if="loadError" class="page-card">
      <EmptyState mark="!" title="售后单加载失败" hint="网络开小差了，请检查网络后重试。">
        <el-button type="primary" @click="fetchRecord">重新加载</el-button>
      </EmptyState>
    </div>

    <div v-else-if="notFound" class="page-card">
      <EmptyState mark="无" title="售后单不存在" hint="可能不属于当前账号，或已被删除。">
        <el-button @click="router.push('/after-sales')">返回我的售后</el-button>
      </EmptyState>
    </div>
  </div>
</template>

<style scoped>
.after-sale-detail {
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

.as-no {
  margin: 8px 0 6px;
  font-family: var(--font-mono);
  font-size: 22px;
  font-weight: 500;
  letter-spacing: 0.02em;
  overflow-wrap: anywhere;
}

.as-time {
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

.order-link {
  font-size: 12px;
  color: var(--ink-soft);
  border-bottom: 1px solid var(--line-strong);
  transition: color 0.16s ease, border-color 0.16s ease;
}

.order-link:hover {
  color: var(--brand-700);
  border-color: var(--brand-600);
}

.product-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 16px 18px;
  background: var(--surface-2);
  border: 1px solid var(--line);
}

.product-name {
  margin: 0 0 4px;
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.product-meta {
  margin: 0;
  font-size: 12px;
  color: var(--muted-2);
}

.product-amount {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-shrink: 0;
}

.amount-label {
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--muted-2);
}

.product-amount strong {
  font-family: var(--font-display);
  font-size: 18px;
  font-weight: 500;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.info-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px 24px;
  margin: 0 0 22px;
  padding: 18px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.info-item dt {
  margin-bottom: 4px;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--muted-2);
}

.info-item dd {
  margin: 0;
  font-size: 13px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.info-item dd.is-refund {
  color: var(--brand-700);
  font-weight: 600;
}

.reason-block {
  margin-bottom: 16px;
}

.reason-label {
  display: block;
  margin-bottom: 6px;
  font-size: 11px;
  letter-spacing: 0.1em;  color: var(--muted-2);
}

.reason-text {
  margin: 0;
  padding: 14px 16px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-soft);
  background: var(--surface-2);
  border-left: 2px solid var(--brand-600);
  overflow-wrap: anywhere;
}

.evidence {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 12px;
}

.evidence a {
  color: var(--brand-700);
  border-bottom: 1px solid var(--brand-100);
  overflow-wrap: anywhere;
}

.evidence-unsafe {
  color: var(--danger);
  overflow-wrap: anywhere;
}

.footer-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
  margin-top: 28px;
  padding-top: 20px;
  border-top: 1px solid var(--ink);
}

.footer-hint {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}

.actions {
  display: flex;
  gap: 10px;
}

.freight-note {
  margin-top: 12px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted-2);
}

@media (max-width: 760px) {
  .detail-card {
    padding: 22px 18px;
  }

  .as-no {
    font-size: 16px;
  }

  .steps :deep(.el-step__title) {
    font-size: 11px;
  }

  .info-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .product-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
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
