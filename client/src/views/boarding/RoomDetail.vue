<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getRoomCalendar, getRoomType } from '../../api/boarding';
import {
  addDays,
  nightsBetween,
  speciesLabelOf,
  toISODate,
  todayISO,
  weekdayLabel,
} from '../../utils/boarding';
import { formatCents } from '../../utils';
import { useAuthStore } from '../../stores/auth';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const room = ref(null);
const days = ref([]);
const windowFrom = ref('');
const windowTo = ref('');
const range = ref([]);
const loading = ref(false);
const calendarLoading = ref(false);
const notFound = ref(false);
const loadError = ref(false);

const today = todayISO();
const maxDate = computed(() => windowTo.value || addDays(today, 59));
const storeLabel = computed(
  () => room.value?.store_name || room.value?.store?.name || '返回门店'
);

const dayMap = computed(() => {
  const map = new Map();
  days.value.forEach((day) => map.set(day.date, day));
  return map;
});

const nights = computed(() => {
  const [start, end] = range.value || [];
  return nightsBetween(start, end);
});

const nightly = computed(() => {
  const [start] = range.value || [];
  if (!start || !nights.value) return [];
  return Array.from({ length: nights.value }, (_, i) => {
    const date = addDays(start, i);
    const day = dayMap.value.get(date);
    return {
      date,
      price_cents: day?.price_cents ?? room.value?.daily_price_cents ?? 0,
      bookable: Boolean(day?.bookable),
    };
  });
});

const totalCents = computed(() => nightly.value.reduce((sum, item) => sum + item.price_cents, 0));
const depositCents = computed(() => Math.round(totalCents.value * 0.3));

const blocked = computed(() => {
  if (!range.value?.length) return [];
  if (nights.value < 1) return ['离店日期需晚于入住日期'];
  if (nights.value > 30) return ['单次预约最多 30 晚'];
  const reasons = [];
  nightly.value.forEach((item) => {
    if (item.bookable) return;
    const day = dayMap.value.get(item.date);
    reasons.push(day ? `所选日期已满（${item.date}）` : `所选日期未开放预约（${item.date}）`);
  });
  return reasons;
});

const bookable = computed(() => range.value?.length === 2 && nights.value > 0 && blocked.value.length === 0);

const facilities = computed(() =>
  String(room.value?.facilities || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
);

const nightDates = computed(() => new Set(nightly.value.map((item) => item.date)));

const monthCells = computed(() =>
  days.value.map((day) => ({
    ...day,
    weekday: weekdayLabel(day.date),
    selected: range.value?.includes(day.date),
    isNight: nightDates.value.has(day.date),
    disabled: !day.bookable,
  }))
);

// 只限制可选窗口；某晚是否可订由宿晚校验与接口给出，避免把「离店日」误判为不可选
function disabledDate(date) {
  const iso = toISODate(date);
  return iso < today || iso > maxDate;
}

function pickDate(day) {
  if (!day.bookable) return;
  const [start, end] = range.value || [];
  if (!start || (start && end)) {
    range.value = [day.date];
    return;
  }
  if (day.date <= start) {
    range.value = [day.date];
    return;
  }
  range.value = [start, day.date];
}

async function fetchCalendar() {
  calendarLoading.value = true;
  try {
    const data = await getRoomCalendar(route.params.id, { from: today, to: addDays(today, 59) });
    days.value = data.days || [];
    windowFrom.value = data.from;
    windowTo.value = data.to;
  } catch (e) {
    days.value = [];
  } finally {
    calendarLoading.value = false;
  }
}

async function fetchRoom() {
  loading.value = true;
  loadError.value = false;
  notFound.value = false;
  try {
    room.value = await getRoomType(route.params.id);
    document.title = `${room.value.name} · 寄养 · CC Shop`;
    await fetchCalendar();
  } catch (e) {
    room.value = null;
    if (e.response?.status === 404) notFound.value = true;
    else loadError.value = true;
  } finally {
    loading.value = false;
  }
}

function goBooking() {
  if (!bookable.value) return;
  const target = {
    path: `/boarding/book/${room.value.id}`,
    query: { checkIn: range.value[0], checkOut: range.value[1] },
  };
  if (!auth.isLoggedIn) {
    router.push({ path: '/login', query: { redirect: router.resolve(target).fullPath } });
    return;
  }
  router.push(target);
}

onMounted(fetchRoom);
</script>

<template>
  <div class="room-page">
    <router-link
      v-if="room?.store_id"
      :to="`/boarding/stores/${room.store_id}`"
      class="back-link"
    >
      ← {{ storeLabel }}
    </router-link>
    <router-link v-else to="/boarding" class="back-link">← 全部门店</router-link>

    <LoadingSkeleton v-if="loading && !room" variant="detail" />

    <EmptyState
      v-else-if="notFound"
      mark="房"
      title="房型不存在或已下架"
      hint="该房型可能已停止售卖，可以回到门店看看其他房型。"
    >
      <el-button type="primary" @click="router.push('/boarding')">返回门店列表</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="房型加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchRoom">重新加载</el-button>
    </EmptyState>

    <template v-else-if="room">
      <div class="room-layout">
        <div class="room-main">
          <header class="room-head">
            <div class="room-head-text">
              <p class="eyebrow">Room Detail</p>
              <h1 class="page-title">{{ room.name }}</h1>
              <p class="page-sub">
                {{ storeLabel }} · {{ speciesLabelOf(room.pet_species) }}适用 · 单间可容纳
                {{ room.capacity }} 只
              </p>
            </div>
            <span class="room-price">
              <strong>{{ formatCents(room.daily_price_cents) }}</strong>
              <small>/晚起</small>
            </span>
          </header>

          <div class="room-visual">
            <el-image :src="room.image_url" :alt="`${room.name} 房型示意`" fit="cover">
              <template #error>
                <div class="media-fallback">{{ speciesLabelOf(room.pet_species) }}</div>
              </template>
            </el-image>
          </div>

          <p class="room-desc">{{ room.description }}</p>

          <dl class="room-facts">
            <div>
              <dt>适用物种</dt>
              <dd>{{ speciesLabelOf(room.pet_species) }}</dd>
            </div>
            <div>
              <dt>单间容量</dt>
              <dd>{{ room.capacity }} 只</dd>
            </div>
            <div>
              <dt>面积</dt>
              <dd>{{ room.area_sqm ? `${room.area_sqm} ㎡` : '—' }}</dd>
            </div>
            <div>
              <dt>计费方式</dt>
              <dd>按晚计，离店日不计</dd>
            </div>
          </dl>

          <ul v-if="facilities.length" class="facility-list">
            <li v-for="item in facilities" :key="item">{{ item }}</li>
          </ul>

          <section class="calendar-section" aria-labelledby="calendar-title">
            <div class="section-head">
              <div>
                <p class="eyebrow">Availability</p>
                <h2 id="calendar-title" class="section-title">未来 30 天房态</h2>
              </div>
              <ul class="legend">
                <li><span class="dot ok"></span>可订</li>
                <li><span class="dot full"></span>已满</li>
                <li><span class="dot closed"></span>未开放</li>
              </ul>
            </div>

            <LoadingSkeleton v-if="calendarLoading" variant="rows" :count="2" />

            <div v-else-if="!monthCells.length" class="calendar-empty">
              近 30 天暂未开放房态，请稍后再试或联系门店。
            </div>

            <div v-else class="calendar-grid">
              <button
                v-for="cell in monthCells"
                :key="cell.date"
                type="button"
                class="cal-cell"
                :class="{
                  'is-selected': cell.selected,
                  'is-night': cell.isNight && !cell.selected,
                  'is-disabled': cell.disabled,
                  'is-full': !cell.disabled && cell.available_count === 0,
                }"
                :disabled="cell.disabled"
                :aria-label="`${cell.date} ${cell.weekday}，${cell.disabled ? '不可订' : formatCents(cell.price_cents)}`"
                @click="pickDate(cell)"
              >
                <span class="cal-date">{{ Number(cell.date.slice(5, 7)) }}/{{ Number(cell.date.slice(8, 10)) }}</span>
                <span class="cal-week">{{ cell.weekday }}</span>
                <span class="cal-price">{{ cell.disabled ? '—' : formatCents(cell.price_cents) }}</span>
                <span v-if="cell.disabled" class="cal-state">不可订</span>
                <span v-else class="cal-state">余 {{ cell.available_count }} 间</span>
              </button>
            </div>
          </section>
        </div>

        <aside class="booking-panel" aria-label="预约价格与日期">
          <div class="panel-block">
            <p class="eyebrow">Your Stay</p>
            <h2 class="panel-title">选择入住日期</h2>
            <el-date-picker
              v-model="range"
              type="daterange"
              value-format="YYYY-MM-DD"
              start-placeholder="入住日"
              end-placeholder="离店日"
              range-separator="至"
              :disabled-date="disabledDate"
              :default-value="new Date(`${today}T00:00:00`)"
              style="width: 100%"
              aria-label="选择入住与离店日期"
            />
            <p class="panel-hint">
              可选范围 {{ windowFrom }} ~ {{ windowTo }}，离店日不计费。
            </p>
          </div>

          <div v-if="nights" class="panel-block price-block">
            <div class="price-row">
              <span>共 {{ nights }} 晚</span>
              <strong>{{ formatCents(totalCents) }}</strong>
            </div>

            <ul class="nightly">
              <li v-for="item in nightly" :key="item.date">
                <span>{{ item.date }} {{ weekdayLabel(item.date) }}</span>
                <span>{{ formatCents(item.price_cents) }}</span>
              </li>
            </ul>

            <div class="price-row deposit">
              <span>定金（30%）</span>
              <strong>{{ formatCents(depositCents) }}</strong>
            </div>
            <p class="panel-hint">创建预约后 30 分钟内支付定金，逾期自动取消并释放房态。</p>
          </div>

          <div v-else class="panel-block panel-empty">
            <p>选择入住与离店日期后，这里会显示晚数、逐晚价格与定金。</p>
          </div>

          <ul v-if="blocked.length" class="reason-list" role="alert">
            <li v-for="reason in blocked" :key="reason">{{ reason }}</li>
          </ul>

          <el-button
            type="primary"
            size="large"
            class="panel-cta"
            :disabled="!bookable"
            @click="goBooking"
          >
            {{ auth.isLoggedIn ? '去预约' : '登录后预约' }}
          </el-button>
          <p class="panel-foot">下一步：选择宠物、填写到店联系人，再核对定金。</p>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
.room-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.back-link {
  align-self: flex-start;
  font-size: 13px;
  color: var(--ink-soft);
  padding-bottom: 2px;
  border-bottom: 1px solid transparent;
  transition: color 0.18s ease, border-color 0.18s ease;
}

.back-link:hover {
  color: var(--brand-600);
  border-color: var(--brand-600);
}

.room-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 28px;
  align-items: start;
}

.room-main {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}

.room-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}

.room-price {
  color: var(--brand-600);
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.room-price strong {
  font-size: 26px;
  font-weight: 600;
}

.room-price small {
  font-size: 12px;
  color: var(--muted);
}

.room-visual {
  border-radius: var(--radius-card);
  overflow: hidden;
  border: 1px solid var(--line);
  background: var(--el-fill-color-light);
  aspect-ratio: 16 / 9;
}

.room-visual :deep(.el-image) {
  width: 100%;
  height: 100%;
}

.media-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 36px;
  color: var(--muted-2);
}

.room-desc {
  font-size: 13.5px;
  line-height: 1.9;
  color: var(--ink-soft);
  max-width: 72ch;
}

.room-facts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  padding: 16px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.room-facts dt {
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--muted-2);
  text-transform: uppercase;
  margin-bottom: 4px;
}

.room-facts dd {
  font-size: 13px;
  color: var(--ink-soft);
}

.facility-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.facility-list li {
  padding: 4px 10px;
  font-size: 12px;
  color: var(--ink-500);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-pill);
}

.calendar-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 6px;
}

.section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.section-title {
  font-family: var(--font-display);
  font-size: 22px;
  font-weight: 600;
  color: var(--ink);
}

.legend {
  display: flex;
  gap: 14px;
  font-size: 11px;
  color: var(--muted-2);
}

.legend li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.dot.ok {
  background: var(--el-color-success);
}

.dot.full {
  background: var(--el-color-warning);
}

.dot.closed {
  background: var(--line-strong);
}

.calendar-empty {
  padding: 32px;
  text-align: center;
  font-size: 13px;
  color: var(--muted);
  background: var(--surface);
  border: 1px dashed var(--line-strong);
  border-radius: var(--radius-card);
}

.calendar-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 8px;
}

.cal-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 8px;
  text-align: left;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.cal-cell:hover:not(:disabled) {
  border-color: var(--brand-600);
}

.cal-cell.is-selected {
  border-color: var(--brand-600);
  background: var(--brand-100);
}

.cal-cell.is-night {
  background: var(--brand-100);
  border-color: var(--el-color-primary-light-7);
}

.cal-cell.is-disabled {
  cursor: not-allowed;
  background: var(--el-fill-color-light);
  border-color: transparent;
  color: var(--muted-2);
}

.cal-date {
  font-size: 14px;
  font-weight: 600;
  color: inherit;
  font-variant-numeric: tabular-nums;
}

.cal-week {
  font-size: 10px;
  color: var(--muted-2);
}

.cal-price {
  font-size: 12px;
  color: var(--brand-600);
  font-variant-numeric: tabular-nums;
}

.cal-cell.is-disabled .cal-price {
  color: var(--muted-2);
}

.cal-state {
  font-size: 10px;
  color: var(--muted-2);
}

.booking-panel {
  position: sticky;
  top: 100px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.panel-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.panel-title {
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--ink);
}

.panel-hint {
  font-size: 11.5px;
  color: var(--muted-2);
  line-height: 1.7;
}

.price-block {
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.price-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 13px;
  color: var(--ink-soft);
}

.price-row strong {
  font-family: var(--font-display);
  font-size: 22px;
  color: var(--ink);
}

.nightly {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 0;
  border-top: 1px dashed var(--line);
  border-bottom: 1px dashed var(--line);
  font-size: 12px;
  color: var(--muted);
}

.nightly li {
  display: flex;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}

.price-row.deposit {
  padding-top: 4px;
}

.price-row.deposit strong {
  font-size: 18px;
  color: var(--brand-700);
}

.panel-empty p {
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.8;
}

.reason-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border: 1px solid var(--el-color-warning-light-7);
  border-radius: var(--radius-control);
}

.reason-list li::before {
  content: '·';
  margin-right: 6px;
}

.panel-cta {
  width: 100%;
}

.panel-foot {
  font-size: 11.5px;
  color: var(--muted-2);
  line-height: 1.7;
}

@media (max-width: 1024px) {
  .room-layout {
    grid-template-columns: 1fr;
  }

  .booking-panel {
    position: static;
  }

  .calendar-grid {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .room-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .room-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .calendar-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .section-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
}
</style>
