<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { cancelAfterSale, listAfterSales } from '../api/afterSales';
import { formatCents } from '../utils';
import { AFTER_SALE_FILTERS, afterSaleStatusMap } from '../utils/afterSale';
import { formatDateTime } from '../utils/datetime';
import StatusTag from '../components/StatusTag.vue';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const router = useRouter();
const records = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const status = ref('');
const loading = ref(false);
const loadError = ref(false);
const cancelling = ref(false);

const hasFilter = computed(() => Boolean(status.value));

async function fetchRecords() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listAfterSales({
      page: page.value,
      pageSize,
      ...(status.value ? { status: status.value } : {}),
    });
    records.value = data.list || [];
    total.value = data.total || 0;
  } catch (e) {
    records.value = [];
    total.value = 0;
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function selectStatus(value) {
  if (status.value === value) return;
  status.value = value;
  page.value = 1;
  fetchRecords();
}

function changePage(value) {
  page.value = value;
  fetchRecords();
}

async function revoke(record) {
  const confirmed = await ElMessageBox.confirm(
    `撤销后「${record.product_name}」的售后名额会释放，可以重新申请。是否撤销？`,
    '撤销售后申请',
    { type: 'warning', confirmButtonText: '确认撤销', cancelButtonText: '保留申请' }
  ).catch(() => false);
  if (!confirmed) return;
  cancelling.value = true;
  try {
    await cancelAfterSale(record.id);
    ElMessage.success('售后申请已撤销');
    await fetchRecords();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    cancelling.value = false;
  }
}

onMounted(fetchRecords);
</script>

<template>
  <div class="after-sales-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">After Sales</p>
        <h1 class="page-title">我的售后</h1>
        <p class="page-sub">
          {{ total ? `共 ${total} 笔售后 · 待处理的申请可撤销后重新提交` : '商品售出后的退款、退货进度都会记录在这里' }}
        </p>
      </div>
      <router-link to="/orders" class="back-link">我的订单 <span aria-hidden="true">→</span></router-link>
    </header>

    <div class="filter-bar" role="group" aria-label="按状态筛选售后">
      <button
        v-for="item in AFTER_SALE_FILTERS"
        :key="item.value"
        type="button"
        class="chip"
        :class="{ 'is-active': status === item.value }"
        :aria-pressed="status === item.value"
        @click="selectStatus(item.value)"
      >
        {{ item.label }}
      </button>
    </div>

    <LoadingSkeleton v-if="loading && !records.length" variant="rows" :count="3" />

    <EmptyState
      v-else-if="!loading && loadError"
      mark="!"
      title="售后记录加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchRecords">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !records.length && hasFilter"
      mark="筛"
      title="没有符合条件的售后"
      hint="换一个状态筛选，或查看全部售后记录。"
    >
      <el-button @click="selectStatus('')">查看全部</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !records.length"
      mark="售"
      title="还没有售后记录"
      hint="订单支付后，可在订单详情的商品行发起售后申请。"
    >
      <el-button type="primary" @click="router.push('/orders')">去我的订单</el-button>
    </EmptyState>

    <div v-else class="as-list">
      <article
        v-for="record in records"
        :key="record.id"
        class="as-card"
        :class="`st-${record.status}`"
      >
        <header class="card-head">
          <div class="head-left">
            <span class="as-no">{{ record.after_sale_no }}</span>
            <span class="created">申请于 {{ formatDateTime(record.applied_at) }}</span>
          </div>
          <StatusTag :status="record.status" :map="afterSaleStatusMap" />
        </header>

        <div class="card-body">
          <div class="as-main">
            <p class="product-name">{{ record.product_name }} × {{ record.quantity }}</p>
            <p class="as-meta">
              {{ record.type_label }} · 订单
              <router-link :to="`/orders/${record.order_id}`" class="order-link">
                {{ record.order_no }}
              </router-link>
            </p>
            <p class="as-reason">申请原因：{{ record.reason }}</p>
            <p v-if="record.status === 'rejected' && record.reject_reason" class="as-reason is-reject">
              拒绝原因：{{ record.reject_reason }}
            </p>
          </div>

          <div class="as-side">
            <div class="amount">
              <span class="amount-label">行实付</span>
              <strong>{{ formatCents(record.item_amount_cents) }}</strong>
            </div>
            <div v-if="record.refund_amount_cents" class="amount">
              <span class="amount-label">退款金额</span>
              <strong class="is-refund">{{ formatCents(record.refund_amount_cents) }}</strong>
            </div>
            <div class="card-actions">
              <el-button size="small" @click="router.push(`/after-sales/${record.id}`)">
                查看进度
              </el-button>
              <el-button
                v-if="record.can_cancel"
                size="small"
                type="danger"
                plain
                :loading="cancelling"
                @click="revoke(record)"
              >
                撤销申请
              </el-button>
            </div>
          </div>
        </div>
      </article>
    </div>

    <el-pagination
      v-if="total > pageSize"
      class="pager"
      layout="prev, pager, next"
      :current-page="page"
      :page-size="pageSize"
      :total="total"
      background
      @current-change="changePage"
    />
  </div>
</template>

<style scoped>
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 20px;
}

.chip {
  min-height: 34px;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--ink-soft);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.chip:hover {
  border-color: var(--brand-600);
  color: var(--brand-700);
}

.chip.is-active {
  color: var(--surface);
  background: var(--ink);
  border-color: var(--ink);
}

.as-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.as-card {
  position: relative;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 22px 26px 22px 30px;
  overflow: hidden;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.as-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: var(--line-strong);
}

.as-card.st-applied::before {
  background: var(--status-warn);
}

.as-card.st-approved::before {
  background: var(--status-info);
}

.as-card.st-refunded::before {
  background: var(--status-green);
}

.as-card.st-rejected::before {
  background: var(--status-danger);
}

.as-card.st-cancelled::before {
  background: var(--status-neutral);
}

.as-card:hover {
  border-color: var(--line-strong);
  box-shadow: var(--shadow-hover);
}

.card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--line);
}

.head-left {
  display: flex;
  align-items: baseline;
  gap: 16px;
  flex-wrap: wrap;
  min-width: 0;
}

.as-no {
  font-family: var(--font-mono);
  font-size: 12.5px;
  letter-spacing: 0.04em;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.created {
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.card-body {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 32px;
  padding-top: 16px;
}

.as-main {
  min-width: 0;
  flex: 1;
}

.product-name {
  margin: 0 0 4px;
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.as-meta {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--muted-2);
}

.order-link {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--ink-soft);
  border-bottom: 1px solid var(--line-strong);
}

.order-link:hover {
  color: var(--brand-700);
}

.as-reason {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-soft);
  overflow-wrap: anywhere;
}

.as-reason.is-reject {
  margin-top: 4px;
  color: var(--danger);
}

.as-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.amount {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.amount-label {
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--muted-2);
}

.amount strong {
  font-family: var(--font-display);
  font-size: 16px;
  font-weight: 500;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.amount strong.is-refund {
  color: var(--brand-700);
}

.card-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

.pager {
  margin-top: 20px;
  justify-content: flex-end;
}

@media (max-width: 760px) {
  .as-card {
    padding: 18px 16px 18px 20px;
  }

  .card-body {
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
  }

  .as-side {
    align-items: flex-start;
    border-top: 1px dashed var(--line);
    padding-top: 14px;
  }

  .card-actions {
    width: 100%;
  }

  .card-actions :deep(.el-button) {
    flex: 1;
  }
}
</style>
