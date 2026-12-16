<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { listStaffBookings } from '../../api/staff';
import { getStore } from '../../api/boarding';
import {
  boardingStatusMap,
  shortDate,
  todayISO,
  weekdayLabel,
  WORKBENCH_TABS,
} from '../../utils/boarding';
import { formatCents } from '../../utils';
import { parseUtc } from '../../utils/datetime';
import { useAuthStore } from '../../stores/auth';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const router = useRouter();
const auth = useAuthStore();

const today = todayISO();
const store = ref(null);
// 登录信息可能不含 storeId：退化为从预约数据里取门店名
const storeLabel = computed(() => {
  if (store.value?.name) return store.value.name;
  const list = Object.values(groups.value).flat();
  return list.find((item) => item.store_name)?.store_name || '本门店';
});
const groups = ref({ confirmed: [], checked_in: [], checked_out: [], pending_payment: [] });
const loading = ref(false);
const loadError = ref(false);
const tab = ref('arrivals');

async function fetchStore() {
  if (!auth.storeId) return;
  try {
    store.value = await getStore(auth.storeId);
  } catch (e) {
    store.value = null;
  }
}

async function fetchBookings() {
  loading.value = true;
  loadError.value = false;
  try {
    const statuses = ['confirmed', 'checked_in', 'checked_out', 'pending_payment'];
    const results = await Promise.all(
      statuses.map((status) => listStaffBookings({ status, page: 1, pageSize: 100 }))
    );
    groups.value = {
      confirmed: results[0].list || [],
      checked_in: results[1].list || [],
      checked_out: results[2].list || [],
      pending_payment: results[3].list || [],
    };
  } catch (e) {
    groups.value = { confirmed: [], checked_in: [], checked_out: [], pending_payment: [] };
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function isPayOverdue(item) {
  if (item.status !== 'pending_payment' || !item.pay_deadline_at) return false;
  const deadline = parseUtc(item.pay_deadline_at);
  return Boolean(deadline) && deadline.getTime() <= Date.now();
}

function balanceDue(item) {
  return Number(item.balance_cents || 0) - Number(item.balance_paid_cents || 0);
}

const arrivals = computed(() =>
  groups.value.confirmed
    .filter((item) => item.check_in_date === today)
    .sort((a, b) => Number(Boolean(a.store_confirmed_at)) - Number(Boolean(b.store_confirmed_at)))
);

const departures = computed(() =>
  groups.value.checked_in
    .filter((item) => item.check_out_date <= today)
    .sort((a, b) => (a.check_out_date < b.check_out_date ? -1 : 1))
);

const pending = computed(() => {
  const list = [
    ...groups.value.pending_payment,
    ...groups.value.checked_out.filter((item) => balanceDue(item) > 0),
    ...groups.value.confirmed.filter(
      (item) => !item.store_confirmed_at && item.check_in_date !== today
    ),
  ];
  const seen = new Set();
  return list.filter((item) => (seen.has(item.id) ? false : seen.add(item.id)));
});

const tabs = computed(() => {
  const countMap = {
    arrivals: arrivals.value.length,
    departures: departures.value.length,
    pending: pending.value.length,
  };
  return WORKBENCH_TABS.map((item) => ({ ...item, count: countMap[item.value] || 0 }));
});

const currentList = computed(() => {
  if (tab.value === 'departures') return departures.value;
  if (tab.value === 'pending') return pending.value;
  return arrivals.value;
});

function actionLabel(item) {
  if (tab.value === 'arrivals') return item.store_confirmed_at ? '办理入住' : '接单并入住';
  if (tab.value === 'departures') return '办理离店';
  if (item.status === 'pending_payment') return isPayOverdue(item) ? '查看超时单' : '查看支付单';
  if (item.status === 'checked_out') return '结清尾款';
  return '确认接单';
}

function pendingTag(item) {
  if (item.status === 'pending_payment') {
    return isPayOverdue(item)
      ? { label: '超时未支付', tone: 'danger' }
      : { label: '待支付', tone: 'warn' };
  }
  if (item.status === 'checked_out') return { label: '待结尾款', tone: 'brand' };
  return { label: '待接单', tone: 'info' };
}

const emptyCopy = computed(() => {
  if (tab.value === 'departures') {
    return { mark: '离', title: '今日没有待离店预约', hint: '在住预约会在离店当日出现在这里，超期未离店也会保留。' };
  }
  if (tab.value === 'pending') {
    return { mark: '办', title: '没有待处理事项', hint: '待支付、待接单与待结清尾款的预约会汇总在这里。' };
  }
  return { mark: '入', title: '今日没有待入住预约', hint: '已确认且入住日为今天的预约会显示在这里。' };
});

onMounted(() => {
  fetchStore();
  fetchBookings();
});
</script>

<template>
  <div class="workbench">
    <header class="page-head">
      <div>
        <p class="eyebrow">Store Workbench</p>
        <h1 class="page-title">门店工作台</h1>
        <p class="page-sub">
          {{ storeLabel }} · {{ today }} {{ weekdayLabel(today) }}
          <template v-if="auth.isAdmin"> · 管理员视角可查看全部门店</template>
        </p>
      </div>
      <div class="head-links">
        <button type="button" class="ghost-btn" :disabled="loading" @click="fetchBookings">
          {{ loading ? '刷新中…' : '刷新待办' }}
        </button>
        <router-link v-if="auth.isAdmin" to="/admin" class="back-link">管理后台 →</router-link>
      </div>
    </header>

    <LoadingSkeleton v-if="loading && !currentList.length" variant="rows" :count="3" />

    <template v-else>
      <div class="stat-grid">
        <button
          v-for="item in tabs"
          :key="item.value"
          type="button"
          class="stat-card"
          :class="{ 'is-active': tab === item.value }"
          :aria-pressed="tab === item.value"
          @click="tab = item.value"
        >
          <span class="stat-label">{{ item.label }}</span>
          <strong class="stat-value">{{ item.count }}</strong>
          <span class="stat-hint">
            {{
              item.value === 'arrivals'
                ? '入住日为今天且已确认'
                : item.value === 'departures'
                  ? '在住且到达离店日'
                  : '待支付 / 待接单 / 待结算'
            }}
          </span>
        </button>
      </div>

      <div class="filter-bar" role="group" aria-label="切换待办分组">
        <button
          v-for="item in tabs"
          :key="item.value"
          type="button"
          class="chip"
          :class="{ 'is-active': tab === item.value }"
          :aria-pressed="tab === item.value"
          @click="tab = item.value"
        >
          {{ item.label }} <span class="chip-count">{{ item.count }}</span>
        </button>
      </div>

      <EmptyState
        v-if="loadError"
        mark="!"
        title="待办加载失败"
        hint="网络开小差了，请检查网络后重试。"
      >
        <el-button type="primary" @click="fetchBookings">重新加载</el-button>
      </EmptyState>

      <EmptyState
        v-else-if="!currentList.length"
        :mark="emptyCopy.mark"
        :title="emptyCopy.title"
        :hint="emptyCopy.hint"
      />

      <div v-else class="task-list">
        <article v-for="item in currentList" :key="item.id" class="task-row" :class="`st-${item.status}`">
          <div class="task-main">
            <div class="task-head">
              <span class="booking-no">{{ item.booking_no }}</span>
              <StatusTag :status="item.status" :map="boardingStatusMap" />
              <span
                v-if="tab === 'pending'"
                class="state-hint"
                :class="`tone-${pendingTag(item).tone}`"
              >
                {{ pendingTag(item).label }}
              </span>
              <span v-if="item.store_confirmed_at" class="confirmed-mark">已接单</span>
              <span v-else-if="item.status === 'confirmed'" class="confirmed-mark is-waiting">待接单</span>
            </div>
            <p class="task-title">
              {{ item.pet_name }} · {{ item.room_type_name }}
              <span v-if="item.cage_code" class="cage">笼位 {{ item.cage_code }}</span>
            </p>
            <p class="task-meta">
              {{ shortDate(item.check_in_date) }} {{ weekdayLabel(item.check_in_date) }}
              <span aria-hidden="true">→</span>
              {{ shortDate(item.check_out_date) }} {{ weekdayLabel(item.check_out_date) }}
              · 共 {{ item.nights }} 晚 · 用户 {{ item.username }}
            </p>
            <p class="task-money">
              房费 {{ formatCents(item.room_total_cents) }} · 定金 {{ formatCents(item.deposit_cents) }}
              <template v-if="item.status === 'checked_out' && balanceDue(item) > 0">
                · <span class="due">待结 {{ formatCents(balanceDue(item)) }}</span>
              </template>
              <template v-if="item.overdue_nights">
                · <span class="overdue">超期 {{ item.overdue_nights }} 晚</span>
              </template>
            </p>
          </div>
          <div class="task-actions">
            <el-button
              type="primary"
              plain
              @click="router.push(`/staff/bookings/${item.id}`)"
            >
              {{ actionLabel(item) }}
            </el-button>
          </div>
        </article>
      </div>
    </template>
  </div>
</template>

<style scoped>
.workbench {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.head-links {
  display: flex;
  align-items: center;
  gap: 14px;
}

.ghost-btn {
  min-height: 40px;
  padding: 8px 16px;
  font-size: 13px;
  color: var(--ink-soft);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease;
}

.ghost-btn:hover:not(:disabled) {
  border-color: var(--brand-600);
  color: var(--brand-700);
}

.ghost-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.stat-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 18px 20px;
  text-align: left;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  cursor: pointer;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.stat-card:hover {
  border-color: var(--line-strong);
}

.stat-card.is-active {
  border-color: var(--brand-600);
  box-shadow: inset 0 0 0 1px var(--brand-600);
}

.stat-label {
  font-size: 11px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--muted-2);
}

.stat-value {
  font-family: var(--font-display);
  font-size: 34px;
  line-height: 1.15;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.stat-card.is-active .stat-value {
  color: var(--brand-700);
}

.stat-hint {
  font-size: 11.5px;
  color: var(--muted-2);
  line-height: 1.5;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  min-height: 40px;
  padding: 8px 16px;
  font-size: 13px;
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

.chip-count {
  margin-left: 6px;
  font-family: var(--font-mono);
  font-size: 11px;
  opacity: 0.72;
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.task-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 16px 20px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-left: 3px solid var(--line-strong);
  border-radius: var(--radius-card);
}

.task-row.st-confirmed {
  border-left-color: var(--info);
}

.task-row.st-checked_in {
  border-left-color: var(--brand-600);
}

.task-row.st-checked_out {
  border-left-color: var(--el-color-success);
}

.task-row.st-pending_payment {
  border-left-color: var(--el-color-warning);
}

.task-main {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.task-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.booking-no {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--muted-2);
}

.confirmed-mark {
  font-size: 10.5px;
  letter-spacing: 0.06em;
  color: var(--moss);
}

.confirmed-mark.is-waiting {
  color: var(--warn);
}

.state-hint {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  border: 1px solid transparent;
}

.state-hint.tone-danger {
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border-color: var(--el-color-danger-light-7);
}

.state-hint.tone-brand {
  color: var(--brand-700);
  background: var(--brand-100);
  border-color: var(--el-color-primary-light-7);
}

.state-hint.tone-info {
  color: var(--info);
  background: var(--el-color-info-light-9);
  border-color: var(--el-color-info-light-7);
}

.state-hint.tone-warn {
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border-color: var(--el-color-warning-light-7);
}

.task-title {
  font-family: var(--font-display);
  font-size: 16px;
  color: var(--ink);
}

.cage {
  margin-left: 8px;
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--brand-700);
}

.task-meta {
  font-size: 12.5px;
  color: var(--ink-500);
  font-variant-numeric: tabular-nums;
}

.task-money {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.due {
  color: var(--brand-700);
  font-weight: 600;
}

.overdue {
  color: var(--danger);
}

.task-actions {
  flex-shrink: 0;
}

@media (max-width: 900px) {
  .stat-grid {
    grid-template-columns: 1fr;
  }

  .task-row {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }

  .task-actions {
    display: flex;
    justify-content: flex-end;
  }
}

@media (max-width: 560px) {
  .page-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }
}
</style>
