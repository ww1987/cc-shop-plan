<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../../api';
import { formatPrice, statusLabel, statusType } from '../../utils';

const orders = ref([]);
const loading = ref(false);

const nextStatusMap = {
  pending: ['paid', 'cancelled'],
  paid: ['shipped'],
  shipped: ['completed'],
  completed: [],
  cancelled: [],
};

async function fetchOrders() {
  loading.value = true;
  try {
    orders.value = await api.get('/admin/orders');
  } finally {
    loading.value = false;
  }
}

async function changeStatus(order, status) {
  await api.put(`/admin/orders/${order.id}/status`, { status });
  ElMessage.success('订单状态已更新');
  fetchOrders();
}

onMounted(fetchOrders);
</script>

<template>
  <div>
    <div class="toolbar">
      <h2>订单管理</h2>
      <el-button @click="fetchOrders">刷新</el-button>
    </div>

    <el-table v-loading="loading" :data="orders" row-key="id">
      <el-table-column type="expand">
        <template #default="{ row }">
          <div class="expand">
            <div v-for="item in row.items" :key="item.id" class="expand-item">
              {{ item.product_name }} × {{ item.quantity }} — {{ formatPrice(item.price * item.quantity) }}
            </div>
            <div class="expand-address">收货地址：{{ row.address }}</div>
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="order_no" label="订单号" min-width="190" />
      <el-table-column prop="username" label="用户" width="110" />
      <el-table-column label="金额" width="110">
        <template #default="{ row }">{{ formatPrice(row.total_amount) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="statusType(row.status)">{{ statusLabel(row.status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="created_at" label="下单时间" width="170" />
      <el-table-column label="操作" width="180">
        <template #default="{ row }">
          <el-dropdown v-if="nextStatusMap[row.status].length" @command="(s) => changeStatus(row, s)">
            <el-button size="small">变更状态</el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="s in nextStatusMap[row.status]" :key="s" :command="s">
                  {{ statusLabel(s) }}
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.toolbar h2 {
  margin: 0;
}
.expand {
  padding: 8px 24px;
  color: #606266;
  font-size: 13px;
}
.expand-item {
  line-height: 1.9;
}
.expand-address {
  margin-top: 6px;
  color: #909399;
}
.muted {
  color: #c0c4cc;
}
</style>
