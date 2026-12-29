<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api';
import { formatCents } from '../utils';
import { receiverSnapshotText } from '../utils/address';
import { formatDateTime } from '../utils/datetime';
import StatusTag from '../components/StatusTag.vue';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const router = useRouter();
const orders = ref([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, pageSize: 10 });
const loadError = ref(false);

// 收件人快照每单只算一次；历史订单/手填地址为空串，模板按空值跳过渲染
const receiverTexts = computed(() =>
  Object.fromEntries(orders.value.map((o) => [o.id, receiverSnapshotText(o)]))
);

async function fetchOrders() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await api.get('/orders', { params: query });
    orders.value = data.list;
    total.value = data.total;
  } catch (e) {
    orders.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function changePage(page) {
  query.page = page;
  fetchOrders();
}

onMounted(fetchOrders);
</script>

<template>
  <div class="orders-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">My Orders</p>
        <h1 class="page-title">我的订单</h1>
        <p class="page-sub">
          {{ orders.length ? `共 ${orders.length} 笔订单 · 待支付订单可取消` : '这里会记录你的每一笔订单' }}
        </p>
      </div>
      <router-link to="/" class="back-link">继续挑选 <span aria-hidden="true">→</span></router-link>
    </header>

    <LoadingSkeleton v-if="loading && !orders.length" variant="rows" :count="2" />

    <EmptyState
      v-else-if="!loading && loadError"
      mark="!"
      title="订单加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchOrders">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !orders.length"
      mark="单"
      title="还没有订单"
      hint="下单后可以在这里查看支付、发货与完成状态。"
    >
      <el-button type="primary" @click="router.push('/')">去逛逛</el-button>
    </EmptyState>

    <div v-else class="order-list">
      <article
        v-for="order in orders"
        :key="order.id"
        class="order-card"
        :class="`st-${order.status}`"
      >
        <header class="order-head">
          <div class="order-id">
            <span class="order-no">{{ order.order_no }}</span>
            <span class="order-time">{{ formatDateTime(order.created_at) }}</span>
          </div>
          <StatusTag :status="order.status" />
        </header>

        <div class="order-body">
          <ul class="order-items">
            <li v-for="item in order.items" :key="item.id">
              <span class="oi-name">{{ item.product_name }}</span>
              <span class="oi-qty">× {{ item.quantity }}</span>
            </li>
          </ul>
          <!-- 收件人快照：历史订单 / 手填地址为空串，为空时不渲染该行 -->
          <p v-if="receiverTexts[order.id]" class="order-receiver">
            收件人 {{ receiverTexts[order.id] }}
          </p>

          <div class="order-side">
            <div class="order-total">
              <span class="total-label">合计</span>
              <span class="price">{{ formatCents(order.total_cents) }}</span>
            </div>
            <el-button class="detail-btn" size="small" @click="router.push(`/orders/${order.id}`)">
              查看详情
            </el-button>
          </div>
        </div>
      </article>
    </div>

    <el-pagination
      v-if="total > query.pageSize"
      class="pagination"
      layout="prev, pager, next"
      :current-page="query.page"
      :page-size="query.pageSize"
      :total="total"
      @current-change="changePage"
    />
  </div>
</template>

<style scoped>
.order-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.order-card {
  position: relative;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 22px 26px 22px 30px;
  overflow: hidden;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.order-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: var(--line-strong);
}

.order-card.st-pending::before {
  background: var(--status-warn);
}

.order-card.st-paid::before {
  background: var(--status-info);
}

.order-card.st-shipped::before {
  background: var(--status-brand);
}

.order-card.st-completed::before {
  background: var(--status-green);
}

.order-card.st-cancelled::before {
  background: var(--status-neutral);
}

.order-card:hover {
  border-color: var(--line-strong);
  box-shadow: var(--shadow-hover);
}

.order-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--line);
}

.order-id {
  display: flex;
  align-items: baseline;
  gap: 16px;
  flex-wrap: wrap;
}

.order-no {
  font-family: var(--font-mono);
  font-size: 13px;
  letter-spacing: 0.04em;
  color: var(--ink);
}

.order-time {
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.order-body {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 32px;
  padding-top: 16px;
}

.order-items {
  list-style: none;
  margin: 0;
  padding: 0;
  min-width: 0;
  flex: 1;
}

.order-items li {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 3px 0;
  font-size: 13px;
  color: var(--ink-soft);
}

.order-receiver {
  margin: 8px 0 0;
  padding-top: 8px;
  border-top: 1px dashed var(--line);
  font-size: 12px;
  color: var(--muted-2);
}

.oi-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oi-qty {
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.order-side {
  display: flex;
  align-items: center;
  gap: 20px;
  flex-shrink: 0;
}

.order-total {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.total-label {
  font-size: 11px;
  letter-spacing: 0.14em;
  color: var(--muted-2);
}

.order-total .price {
  font-size: 22px;
}

.detail-btn {
  --el-button-bg-color: transparent;
  --el-button-border-color: var(--line-strong);
  --el-button-text-color: var(--ink);
  --el-button-hover-bg-color: var(--ink);
  --el-button-hover-border-color: var(--ink);
  --el-button-hover-text-color: var(--surface);
}

@media (max-width: 760px) {
  .order-card {
    padding: 18px 16px 18px 20px;
  }

  .order-body {
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
  }

  .order-side {
    justify-content: space-between;
    border-top: 1px dashed var(--line);
    padding-top: 14px;
  }
}
.pagination {
  justify-content: center;
  margin-top: 8px;
}
</style>
