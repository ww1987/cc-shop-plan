<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { expirePendingBoardings, listAdminBoardings } from '../../api/adminBoarding';
import { listStoresForAdmin } from '../../api/adminStores';
import {
  ADMIN_BOARDING_FILTERS,
  boardingStatusMap,
  shortDate,
} from '../../utils/boarding';
import { formatCents } from '../../utils';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const router = useRouter();

const stores = ref([]);
const storeError = ref(false);
const bookings = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const status = ref('');
const storeId = ref('');
const loading = ref(false);
const loadError = ref(false);
const expiring = ref(false);

const hasFilter = computed(() => Boolean(status.value || storeId.value));
const overdueCount = computed(
  () => bookings.value.filter((item) => Number(item.overdue_nights) > 0).length
);

async function fetchBookings() {
  loading.value = true;
  loadError.value = false;
  try {
    const params = { page: page.value, pageSize };
    if (status.value) params.status = status.value;
    if (storeId.value) params.storeId = storeId.value;
    const data = await listAdminBoardings(params);
    bookings.value = data.list || [];
    total.value = data.total || 0;
  } catch (e) {
    bookings.value = [];
    total.value = 0;
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function fetchStores() {
  storeError.value = false;
  try {
    stores.value = await listStoresForAdmin();
  } catch (e) {
    // 管理端门店接口出错时不渲染半份数据，提示并可重试
    stores.value = [];
    storeError.value = true;
  }
}

function storeOptionLabel(store) {
  return store.public_only ? `${store.name}（仅营业中）` : store.name;
}

function selectStatus(value) {
  if (status.value === value) return;
  status.value = value;
  page.value = 1;
  fetchBookings();
}

function changeStore() {
  page.value = 1;
  fetchBookings();
}

function changePage(value) {
  page.value = value;
  fetchBookings();
}

async function expirePending() {
  const confirmed = await ElMessageBox.confirm(
    '将把所有已过支付窗口（30 分钟）的待支付预约置为已取消，并释放房态。是否继续？',
    '超时取消',
    { type: 'warning', confirmButtonText: '确认执行', cancelButtonText: '取消' }
  ).catch(() => false);
  if (!confirmed) return;
  expiring.value = true;
  try {
    const data = await expirePendingBoardings();
    ElMessage.success(
      data.expired ? `已取消 ${data.expired} 笔超时未支付预约` : '当前没有超时未支付的预约'
    );
    await fetchBookings();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    expiring.value = false;
  }
}

onMounted(() => {
  fetchStores();
  fetchBookings();
});
</script>

<template>
  <div class="admin-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Boarding · Bookings</p>
        <h1 class="admin-title">寄养预约</h1>
        <p class="page-sub">
          共 {{ total }} 笔 · 当前页超期 {{ overdueCount }} 笔 · 管理员可跨门店办理
        </p>
      </div>
      <div class="head-actions">
        <el-button :loading="expiring" @click="expirePending">超时取消</el-button>
        <el-button type="primary" @click="router.push('/staff')">门店工作台</el-button>
      </div>
    </header>

    <div class="toolbar">
      <div class="filter-bar" role="group" aria-label="按状态筛选预约">
        <button
          v-for="item in ADMIN_BOARDING_FILTERS"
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
      <div class="store-filter">
        <el-select v-model="storeId" placeholder="全部门店" clearable style="width: 200px" @change="changeStore">
          <el-option
            v-for="store in stores"
            :key="store.id"
            :label="storeOptionLabel(store)"
            :value="String(store.id)"
          />
        </el-select>
        <template v-if="storeError">
          <span class="filter-error" role="alert">门店加载失败，请重试</span>
          <el-button link type="primary" @click="fetchStores">重试</el-button>
        </template>
      </div>
    </div>

    <LoadingSkeleton v-if="loading && !bookings.length" variant="rows" :count="4" />

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="预约加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchBookings">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!bookings.length && hasFilter"
      mark="筛"
      title="没有符合条件的预约"
      hint="换一个状态或门店筛选，或查看全部预约。"
    >
      <el-button @click="selectStatus(''); storeId = ''; changeStore()">查看全部</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!bookings.length"
      mark="约"
      title="还没有寄养预约"
      hint="用户下单后，预约会汇总到这里供门店确认与履约。"
    />

    <template v-else>
      <el-table :data="bookings">
        <el-table-column label="预约号 / 用户" min-width="168">
          <template #default="{ row }">
            <div class="cell-stack">
              <span class="mono">{{ row.booking_no }}</span>
              <span class="cell-meta">{{ row.username }} · #{{ row.id }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="门店 / 房型 / 宠物" min-width="150">
          <template #default="{ row }">
            <div class="cell-stack">
              <span class="cell-name">{{ row.room_type_name }}</span>
              <span class="cell-meta">{{ row.store_name }} · {{ row.pet_name }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="入住 → 离店" width="150">
          <template #default="{ row }">
            <span class="date-range">
              {{ shortDate(row.check_in_date) }} → {{ shortDate(row.check_out_date) }}
            </span>
            <span class="cell-meta">{{ row.nights }} 晚</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="92">
          <template #default="{ row }">
            <StatusTag :status="row.status" :map="boardingStatusMap" />
          </template>
        </el-table-column>
        <el-table-column label="笼位" width="60">
          <template #default="{ row }">
            <span class="mono">{{ row.cage_code || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="尾款" width="100">
          <template #default="{ row }">
            <template v-if="row.status !== 'pending_payment'">
              <span
                v-if="row.balance_cents - row.balance_paid_cents > 0"
                class="is-due"
              >
                {{ formatCents(row.balance_cents - row.balance_paid_cents) }}
              </span>
              <span v-else-if="row.balance_cents > 0" class="settled">已结清</span>
              <span v-else class="cell-meta">—</span>
            </template>
            <span v-else class="cell-meta">—</span>
            <span v-if="row.overdue_nights" class="overdue">超期 {{ row.overdue_nights }} 晚</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="70" align="right" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="router.push(`/staff/bookings/${row.id}`)">
              办理
            </el-button>
          </template>
        </el-table-column>
      </el-table>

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
    </template>
  </div>
</template>

<style scoped>
.admin-title {
  margin: 6px 0 0;
  font-size: 26px;
}

.head-actions {
  display: flex;
  gap: 10px;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.store-filter {
  display: flex;
  align-items: center;
  gap: 8px;
}

.filter-error {
  font-size: 12px;
  color: var(--danger);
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

.mono {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--ink-soft);
  white-space: nowrap;
}

.cell-stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cell-name {
  font-family: var(--font-display);
  font-size: 13.5px;
  color: var(--ink);
}

.cell-meta {
  font-size: 11px;
  color: var(--muted-2);
}

.date-range {
  display: block;
  font-size: 12.5px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.settled {
  font-size: 12px;
  color: var(--moss);
}

.is-due {
  color: var(--brand-700);
  font-weight: 600;
}

.overdue {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--danger);
}

.pager {
  margin-top: 16px;
  justify-content: flex-end;
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }

  .head-actions {
    width: 100%;
  }
}
</style>
