<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../../api';
import { formatPrice, statusLabel, statusType } from '../../utils';

const orders = ref([]);
const total = ref(0);
const loading = ref(false);
const query = reactive({ page: 1, pageSize: 20, status: '' });

const statusOptions = [
  { value: '', label: '全部状态' },
  { value: 'pending', label: '待支付' },
  { value: 'paid', label: '已支付' },
  { value: 'shipped', label: '已发货' },
  { value: 'completed', label: '已完成' },
  { value: 'cancelled', label: '已取消' },
];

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
    const data = await api.get('/admin/orders', { params: query });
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

function changeFilter() {
  query.page = 1;
  fetchOrders();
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
      <div class="toolbar-actions">
        <el-select v-model="query.status" style="width: 140px" @change="changeFilter">
          <el-option v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
        </el-select>
        <el-button @click="fetchOrders">刷新</el-button>
      </div>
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

    <el-pagination
      v-if="total > query.pageSize"
      class="pagination"
      layout="total, prev, pager, next"
      :current-page="query.page"
      :page-size="query.pageSize"
      :total="total"
      @current-change="changePage"
    />
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.toolbar-actions {
  display: flex;
  gap: 8px;
}
.pagination {
  justify-content: flex-end;
  margin-top: 16px;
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
