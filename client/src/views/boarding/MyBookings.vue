<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { listBookings } from '../../api/boarding';
import {
  BOARDING_FILTERS,
  boardingStatusMap,
  shortDate,
  weekdayLabel,
} from '../../utils/boarding';
import { formatCents } from '../../utils';
import { formatDateTime } from '../../utils/datetime';
import StatusTag from '../../components/StatusTag.vue';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const router = useRouter();
const bookings = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const status = ref('');
const loading = ref(false);
const loadError = ref(false);

const hasFilter = computed(() => Boolean(status.value));

async function fetchBookings() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listBookings({
      page: page.value,
      pageSize,
      ...(status.value ? { status: status.value } : {}),
    });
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

function selectStatus(value) {
  if (status.value === value) return;
  status.value = value;
  page.value = 1;
  fetchBookings();
}

function changePage(value) {
  page.value = value;
  fetchBookings();
}

onMounted(fetchBookings);
</script>

<template>
  <div class="bookings-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">My Boarding</p>
        <h1 class="page-title">我的预约</h1>
        <p class="page-sub">
          {{ total ? `共 ${total} 笔预约 · 待支付预约请在 30 分钟内完成定金` : '寄养预约会显示在这里，按入住日期查看进度' }}
        </p>
      </div>
      <router-link to="/boarding" class="back-link">去看门店 <span aria-hidden="true">→</span></router-link>
    </header>

    <div class="filter-bar" role="group" aria-label="按状态筛选预约">
      <button
        v-for="item in BOARDING_FILTERS"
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

    <LoadingSkeleton v-if="loading && !bookings.length" variant="rows" :count="2" />

    <EmptyState
      v-else-if="!loading && loadError"
      mark="!"
      title="预约加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchBookings">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !bookings.length && hasFilter"
      mark="筛"
      title="没有符合条件的预约"
      hint="换一个状态筛选，或查看全部门店的房型。"
    >
      <el-button @click="selectStatus('')">查看全部</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !bookings.length"
      mark="约"
      title="还没有寄养预约"
      hint="选一家门店、挑好房型与日期，再绑定宠物就能预约。"
    >
      <el-button type="primary" @click="router.push('/boarding')">去选门店</el-button>
    </EmptyState>

    <div v-else class="booking-list">
      <article
        v-for="item in bookings"
        :key="item.id"
        class="booking-card"
        :class="`st-${item.status}`"
      >
        <header class="card-head">
          <div class="head-left">
            <span class="booking-no">{{ item.booking_no }}</span>
            <span class="created">{{ formatDateTime(item.created_at) }}</span>
          </div>
          <StatusTag :status="item.status" :map="boardingStatusMap" />
        </header>

        <div class="card-body">
          <div class="stay">
            <p class="store-name">{{ item.store_name }} · {{ item.room_type_name }}</p>
            <p class="stay-dates">
              {{ shortDate(item.check_in_date) }}
              <span class="week">{{ weekdayLabel(item.check_in_date) }}</span>
              <span class="arrow" aria-hidden="true">→</span>
              {{ shortDate(item.check_out_date) }}
              <span class="week">{{ weekdayLabel(item.check_out_date) }}</span>
              <span class="nights">共 {{ item.nights }} 晚</span>
            </p>
            <p class="pet-line">入住宠物：{{ item.pet_name }}</p>
          </div>

          <div class="card-side">
            <div class="amount">
              <span class="amount-label">房费合计</span>
              <strong>{{ formatCents(item.room_total_cents) }}</strong>
            </div>
            <div class="amount sub">
              <span class="amount-label">定金</span>
              <span>{{ formatCents(item.deposit_cents) }}</span>
            </div>
            <el-button @click="router.push(`/boarding/bookings/${item.id}`)">查看详情</el-button>
          </div>
        </div>
      </article>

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
  </div>
</template>

<style scoped>
.bookings-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.back-link {
  font-size: 13px;
  color: var(--ink-soft);
  border-bottom: 1px solid var(--line-strong);
  padding-bottom: 2px;
}

.back-link:hover {
  color: var(--brand-600);
  border-color: var(--brand-600);
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  min-height: 44px;
  padding: 10px 16px;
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

.booking-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.booking-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-left: 3px solid var(--line-strong);
  border-radius: var(--radius-card);
  overflow: hidden;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.booking-card:hover {
  box-shadow: 0 18px 36px -30px rgba(31, 41, 51, 0.45);
}

.booking-card.st-pending_payment {
  border-left-color: var(--el-color-warning);
}

.booking-card.st-confirmed {
  border-left-color: var(--info);
}

.booking-card.st-checked_in {
  border-left-color: var(--brand-600);
}

.booking-card.st-checked_out,
.booking-card.st-completed {
  border-left-color: var(--el-color-success);
}

.booking-card.st-cancelled,
.booking-card.st-rejected,
.booking-card.st-no_show {
  border-left-color: var(--line-strong);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--line);
}

.head-left {
  display: flex;
  align-items: baseline;
  gap: 12px;
  flex-wrap: wrap;
}

.booking-no {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink-soft);
  letter-spacing: 0.02em;
}

.created {
  font-size: 11.5px;
  color: var(--muted-2);
}

.card-body {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 18px 20px;
}

.stay {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.store-name {
  font-family: var(--font-display);
  font-size: 16px;
  color: var(--ink);
}

.stay-dates {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.stay-dates .week {
  font-size: 11px;
  color: var(--muted-2);
}

.stay-dates .arrow {
  color: var(--line-strong);
}

.stay-dates .nights {
  margin-left: 6px;
  padding: 2px 8px;
  font-size: 11px;
  color: var(--brand-700);
  background: var(--brand-100);
  border-radius: var(--radius-pill);
}

.pet-line {
  font-size: 12px;
  color: var(--muted);
}

.card-side {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-shrink: 0;
}

.amount {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.amount-label {
  font-size: 11px;
  color: var(--muted-2);
}

.amount strong {
  font-family: var(--font-display);
  font-size: 19px;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.amount.sub {
  flex-direction: row;
  align-items: baseline;
  gap: 6px;
  color: var(--ink-500);
  font-size: 12px;
}

.pager {
  margin-top: 8px;
  justify-content: flex-end;
}

@media (max-width: 720px) {
  .card-body {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
  }

  .card-side {
    justify-content: space-between;
    padding-top: 12px;
    border-top: 1px dashed var(--line);
  }

  .card-head {
    padding: 12px 16px;
  }

  .card-body {
    padding: 16px;
  }
}
</style>
