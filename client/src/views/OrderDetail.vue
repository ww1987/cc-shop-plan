<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { formatPrice, statusLabel, statusType } from '../utils';

const route = useRoute();
const router = useRouter();
const order = ref(null);
const loading = ref(false);

const activeStep = computed(() => {
  const map = { pending: 0, paid: 1, shipped: 2, completed: 3 };
  return map[order.value?.status] ?? 0;
});
const isCancelled = computed(() => order.value?.status === 'cancelled');

async function fetchOrder() {
  loading.value = true;
  try {
    order.value = await api.get(`/orders/${route.params.id}`);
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
  <div v-loading="loading">
    <el-page-header content="订单详情" @back="router.push('/orders')" class="header" />
    <div v-if="order" class="page-card">
      <div class="head">
        <div>
          <div class="order-no">订单号：{{ order.order_no }}</div>
          <div class="muted">下单时间：{{ order.created_at }}</div>
        </div>
        <el-tag size="large" :type="statusType(order.status)">{{ statusLabel(order.status) }}</el-tag>
      </div>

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

      <h3>商品清单</h3>
      <el-table :data="order.items" size="small">
        <el-table-column prop="product_name" label="商品" min-width="200" />
        <el-table-column label="单价" width="120">
          <template #default="{ row }">{{ formatPrice(row.price) }}</template>
        </el-table-column>
        <el-table-column prop="quantity" label="数量" width="80" />
        <el-table-column label="小计" width="120">
          <template #default="{ row }">{{ formatPrice(row.price * row.quantity) }}</template>
        </el-table-column>
      </el-table>

      <h3>收货地址</h3>
      <p class="muted">{{ order.address }}</p>

      <div class="footer-bar">
        <span>订单金额：<b class="price">{{ formatPrice(order.total_amount) }}</b></span>
        <div class="actions">
          <el-button v-if="order.status === 'pending'" @click="cancel">取消订单</el-button>
          <el-button v-if="order.status === 'pending'" type="primary" @click="pay">模拟支付</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.header {
  margin-bottom: 16px;
}
.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 16px;
  border-bottom: 1px solid #ebeef5;
}
.order-no {
  font-size: 16px;
  font-weight: 600;
}
.muted {
  color: #909399;
  font-size: 13px;
  line-height: 1.7;
}
.alert,
.steps {
  margin: 20px 0;
}
h3 {
  font-size: 15px;
  margin: 24px 0 12px;
}
.price {
  color: #f56c6c;
  font-size: 18px;
}
.footer-bar {
  margin-top: 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
</style>
