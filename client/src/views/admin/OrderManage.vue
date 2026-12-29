<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import api from '../../api';
import { shipOrder } from '../../api/admin';
import { formatCents, statusLabel } from '../../utils';
import { formatDateTime } from '../../utils/datetime';
import StatusTag from '../../components/StatusTag.vue';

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
  // BC-06：流转到 shipped 必须走发货表单（承运商 + 运单号必填），否则后端 400
  if (status === 'shipped') {
    openShip(order);
    return;
  }
  await api.put(`/admin/orders/${order.id}/status`, { status });
  ElMessage.success('订单状态已更新');
  fetchOrders();
}

// ---- 发货（P-09）----
const shipVisible = ref(false);
const shipOrderRow = ref(null);
const shipSubmitting = ref(false);
const shipForm = reactive({ carrier: '', trackingNo: '', description: '' });
const shipError = ref('');

function openShip(order) {
  shipOrderRow.value = order;
  shipForm.carrier = '';
  shipForm.trackingNo = '';
  shipForm.description = '';
  shipError.value = '';
  shipVisible.value = true;
}

function validateShipForm() {
  const carrier = shipForm.carrier.trim();
  const trackingNo = shipForm.trackingNo.trim();
  if (!carrier) return '请填写快递公司';
  if (carrier.length > 50) return '快递公司不能超过 50 个字符';
  if (!trackingNo) return '请填写运单号';
  if (!/^[A-Za-z0-9]{6,32}$/.test(trackingNo)) return '运单号必须是 6~32 位字母数字';
  if (shipForm.description.trim().length > 200) return '节点描述不能超过 200 个字符';
  return '';
}

async function confirmShip() {
  shipError.value = validateShipForm();
  if (shipError.value) return;
  shipSubmitting.value = true;
  try {
    await shipOrder(shipOrderRow.value.id, {
      carrier: shipForm.carrier.trim(),
      trackingNo: shipForm.trackingNo.trim(),
      ...(shipForm.description.trim() ? { description: shipForm.description.trim() } : {}),
    });
    shipVisible.value = false;
    ElMessage.success('发货成功，订单已置为已发货');
    fetchOrders();
  } catch (e) {
    shipError.value = e.response?.data?.message || '发货失败，请稍后重试';
  } finally {
    shipSubmitting.value = false;
  }
}

onMounted(fetchOrders);
</script>

<template>
  <div class="admin-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Orders</p>
        <h1 class="admin-title">订单管理</h1>
        <p class="page-sub">共 {{ total }} 笔订单 · 按流程变更状态</p>
      </div>
      <div class="toolbar-actions">
        <el-select v-model="query.status" style="width: 140px" @change="changeFilter">
          <el-option v-for="item in statusOptions" :key="item.value" :label="item.label" :value="item.value" />
        </el-select>
        <el-button @click="fetchOrders">刷新列表</el-button>
      </div>
    </header>

    <el-table v-loading="loading" :data="orders" row-key="id">
      <el-table-column type="expand">
        <template #default="{ row }">
          <div class="expand">
            <div v-for="item in row.items" :key="item.id" class="expand-item">
              <span>{{ item.product_name }}</span>
              <span class="expand-qty">× {{ item.quantity }}</span>
              <span class="expand-price">{{ formatCents(item.unit_price_cents * item.quantity) }}</span>
            </div>
            <div class="expand-address">收货地址：{{ row.address }}</div>
            <div v-if="row.carrier" class="expand-address">
              物流：{{ row.carrier }} · 运单号 <span class="expand-tracking">{{ row.tracking_no }}</span>
              <template v-if="row.shipped_at"> · 发货于 {{ formatDateTime(row.shipped_at) }}</template>
              <template v-if="row.shipment_events?.length">
                · 已有 {{ row.shipment_events.length }} 个节点，最新：{{ row.shipment_events[0].description }}
              </template>
            </div>
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="order_no" label="订单号" width="170" fixed="left">
        <template #default="{ row }">
          <span class="mono">{{ row.order_no }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="username" label="用户" width="90" />
      <el-table-column label="金额" width="100">
        <template #default="{ row }">
          <span class="cell-price">{{ formatCents(row.total_cents) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="92">
        <template #default="{ row }">
          <StatusTag :status="row.status" />
        </template>
      </el-table-column>
      <el-table-column prop="created_at" label="下单时间" width="155">
        <template #default="{ row }">
          <span class="cell-time">{{ formatDateTime(row.created_at) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="168" align="right">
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
          <span v-else class="muted-dash">—</span>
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

    <!-- 发货表单（BC-06）：承运商 + 运单号必填，可选写首条物流节点 -->
    <el-dialog
      v-model="shipVisible"
      :title="`发货 · ${shipOrderRow?.order_no || ''}`"
      width="480px"
      :close-on-click-modal="false"
    >
      <el-form label-position="top" @submit.prevent>
        <el-form-item label="快递公司" required>
          <el-input v-model="shipForm.carrier" maxlength="50" placeholder="例如：顺丰" />
        </el-form-item>
        <el-form-item label="运单号" required>
          <el-input v-model="shipForm.trackingNo" maxlength="32" placeholder="6~32 位字母数字" />
        </el-form-item>
        <el-form-item label="首条物流节点描述（可选）">
          <el-input v-model="shipForm.description" maxlength="200" placeholder="例如：已揽收" />
        </el-form-item>
      </el-form>
      <p v-if="shipError" class="ship-error" role="alert">{{ shipError }}</p>
      <template #footer>
        <el-button @click="shipVisible = false">取消</el-button>
        <el-button type="primary" :loading="shipSubmitting" @click="confirmShip">确认发货</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-title {
  margin: 6px 0 0;
  font-size: 26px;
}
.toolbar-actions {
  display: flex;
  gap: 8px;
}
.pagination {
  justify-content: flex-end;
  margin-top: 16px;
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.04em;
  color: var(--ink);
}

.cell-price {
  font-family: var(--font-display);
  font-variant-numeric: tabular-nums;
  color: var(--ink-soft);
}

.cell-time {
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.muted-dash {
  color: var(--muted-2);
}

.expand {
  font-size: 13px;
  color: var(--ink-soft);
}

.expand-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 60px 110px;
  gap: 12px;
  padding: 4px 0;
  border-bottom: 1px dashed var(--line);
}

.expand-qty {
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.expand-price {
  text-align: right;
  font-family: var(--font-display);
  font-variant-numeric: tabular-nums;
}

.expand-address {
  margin-top: 10px;
  font-size: 12px;
  color: var(--muted);
}

.expand-tracking {
  font-family: var(--font-mono);
}

.ship-error {
  margin: 0;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border: 1px solid var(--el-color-danger-light-7);
  border-radius: var(--radius-control);
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }
}
</style>
