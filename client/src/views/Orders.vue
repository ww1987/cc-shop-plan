<script setup>
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import api from '../api';
import { formatPrice, statusLabel, statusType } from '../utils';

const router = useRouter();
const orders = ref([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, pageSize: 10 });

async function fetchOrders() {
  loading.value = true;
  try {
    const data = await api.get('/orders', { params: query });
    orders.value = data.list;
    total.value = data.total;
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
  <div class="page-card" v-loading="loading">
    <h2 class="title">我的订单</h2>
    <el-empty v-if="!loading && !orders.length" description="还没有订单">
      <el-button type="primary" @click="router.push('/')">去逛逛</el-button>
    </el-empty>

    <el-card v-for="order in orders" :key="order.id" shadow="never" class="order-card">
      <div class="order-head">
        <div>
          <span class="order-no">订单号：{{ order.order_no }}</span>
          <span class="order-time">{{ order.created_at }}</span>
        </div>
        <el-tag :type="statusType(order.status)">{{ statusLabel(order.status) }}</el-tag>
      </div>
      <div class="order-body">
        <div class="order-items">
          <div v-for="item in order.items" :key="item.id" class="order-item">
            {{ item.product_name }} × {{ item.quantity }}
          </div>
        </div>
        <div class="order-side">
          <div class="order-total">合计：<b class="price">{{ formatPrice(order.total_amount) }}</b></div>
          <el-button size="small" @click="router.push(`/orders/${order.id}`)">查看详情</el-button>
        </div>
      </div>
    </el-card>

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
.title {
  margin: 0 0 20px;
}
.order-card {
  margin-bottom: 16px;
}
.order-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 12px;
  border-bottom: 1px solid #ebeef5;
}
.order-no {
  font-weight: 600;
  margin-right: 16px;
}
.order-time {
  color: #909399;
  font-size: 13px;
}
.order-body {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 12px;
}
.order-items {
  color: #606266;
  font-size: 14px;
}
.order-item {
  line-height: 1.8;
}
.order-side {
  text-align: right;
}
.price {
  color: #f56c6c;
}
.order-total {
  margin-bottom: 8px;
}
.pagination {
  justify-content: center;
  margin-top: 8px;
}
</style>
