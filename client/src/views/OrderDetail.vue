<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { formatPrice } from '../utils';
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
    `确认支付 ${formatPrice(order.value.total_amount)} 吗？（演示环境，不会真实扣款）`,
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
          <p class="order-time">下单时间：{{ order.created_at }}</p>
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
        <ul class="item-list">
          <li v-for="item in order.items" :key="item.id" class="item-row">
            <div class="item-info">
              <span class="item-name">{{ item.product_name }}</span>
              <span class="item-meta">{{ formatPrice(item.price) }} × {{ item.quantity }}</span>
            </div>
            <span class="item-sub">{{ formatPrice(item.price * item.quantity) }}</span>
          </li>
        </ul>
      </section>

      <section class="block">
        <div class="block-head">
          <h2>收货信息</h2>
        </div>
        <p class="address">{{ order.address }}</p>
      </section>

      <div class="footer-bar">
        <div class="amount">
          <span class="amount-label">订单金额</span>
          <span class="price">{{ formatPrice(order.total_amount) }}</span>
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

.address {
  padding: 16px 18px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-soft);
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
