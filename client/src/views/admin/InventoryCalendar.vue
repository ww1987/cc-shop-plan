<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { getAdminInventory, listAdminRoomTypes, updateAdminInventory } from '../../api/adminBoarding';
import { formatCents } from '../../utils';
import { addDays, todayISO, weekdayLabel } from '../../utils/boarding';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();

const today = todayISO();
const from = ref(today);
const to = ref(addDays(today, 29));
const room = ref(null);
const days = ref([]);
const loading = ref(false);
const loadError = ref(false);
const saving = ref(false);

const bulk = reactive({
  startDate: today,
  endDate: addDays(today, 6),
  totalCount: 1,
  price: null,
});

const cageCount = computed(() => room.value?.cage_count ?? 0);
const cageCountReady = computed(() => Number.isFinite(Number(room.value?.cage_count)));
const openedCount = computed(() => days.value.filter((day) => day.opened).length);

// 价格日历接口可能不返回 cage_count，回退到房型管理接口取可用笼位数
async function resolveCageCount(roomInfo) {
  if (roomInfo?.cage_count !== undefined && roomInfo?.cage_count !== null) return roomInfo.cage_count;
  try {
    const data = await listAdminRoomTypes();
    const list = Array.isArray(data) ? data : data.list || [];
    const matched = list.find((item) => item.id === Number(route.params.id));
    if (matched?.cage_count !== undefined) return matched.cage_count;
  } catch (e) {
    // 取不到时保持未知，提交前会提示
  }
  return null;
}

async function fetchInventory() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await getAdminInventory({
      roomTypeId: route.params.id,
      from: from.value,
      to: to.value,
    });
    const cageCountValue = await resolveCageCount(data.room_type || {});
    room.value = { ...(data.room_type || {}), cage_count: cageCountValue };
    days.value = data.days || [];
    if (cageCountValue !== null && bulk.totalCount > cageCountValue) {
      bulk.totalCount = cageCountValue;
    }
    bulk.startDate = data.from;
    bulk.endDate = addDays(data.from, Math.min(6, data.days.length - 1));
  } catch (e) {
    days.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function submit() {
  if (!bulk.startDate || !bulk.endDate) {
    ElMessage.warning('请选择要维护的日期区间');
    return;
  }
  if (bulk.endDate < bulk.startDate) {
    ElMessage.warning('结束日期不能早于开始日期');
    return;
  }
  if (bulk.totalCount === null || bulk.totalCount === undefined) {
    ElMessage.warning('请填写可售总数');
    return;
  }
  if (!cageCountReady.value || cageCount.value <= 0) {
    ElMessage.warning('未获取到该房型的可用笼位数，请先在笼位管理中确认笼位状态');
    return;
  }
  if (bulk.totalCount > cageCount.value) {
    ElMessage.warning(`可售总数不能超过可用笼位数（${cageCount.value}）`);
    return;
  }
  saving.value = true;
  try {
    const payload = {
      roomTypeId: Number(route.params.id),
      startDate: bulk.startDate,
      endDate: bulk.endDate,
      totalCount: bulk.totalCount,
    };
    if (bulk.price !== null && bulk.price !== '') payload.price = bulk.price;
    const data = await updateAdminInventory(payload);
    ElMessage.success(`已更新 ${data.updated} 天房态`);
    await fetchInventory();
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    saving.value = false;
  }
}

onMounted(fetchInventory);
</script>

<template>
  <div class="admin-page">
    <router-link :to="`/admin/boarding/room-types/${route.params.id}/cages`" class="back-link">
      ← 笼位管理
    </router-link>

    <header class="page-head">
      <div>
        <p class="eyebrow">Boarding · Inventory</p>
        <h1 class="admin-title">{{ room?.name || '价格日历' }}</h1>
        <p class="page-sub">
          可用笼位 {{ room?.cage_count ?? '—' }} 个 · 区间内已开放 {{ openedCount }} / {{ days.length }} 天 ·
          可售总数不得超过笼位数
        </p>
      </div>
      <el-button @click="router.push('/admin/boarding/room-types')">返回房型</el-button>
    </header>

    <section class="bulk-card">
      <div class="bulk-head">
        <div>
          <p class="eyebrow">Batch Update</p>
          <h2 class="bulk-title">批量维护可售数与价格</h2>
        </div>
        <p class="bulk-hint">
          区间按入住晚闭合 [开始日, 结束日]，最长 60 天；调小总数不得低于已占用数。
        </p>
      </div>
      <el-form label-position="top" class="bulk-form">
        <el-form-item label="开始日期">
          <el-date-picker v-model="bulk.startDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" />
        </el-form-item>
        <el-form-item label="结束日期">
          <el-date-picker v-model="bulk.endDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" />
        </el-form-item>
        <el-form-item label="可售总数">
          <el-input-number v-model="bulk.totalCount" :min="0" :max="cageCount || 99" style="width: 100%" />
        </el-form-item>
        <el-form-item label="单晚价格（元，可留空）">
          <el-input-number v-model="bulk.price" :min="0" :precision="2" :step="10" placeholder="沿用原价" style="width: 100%" />
        </el-form-item>
        <div class="bulk-action">
          <el-button type="primary" :loading="saving" @click="submit">保存区间</el-button>
        </div>
      </el-form>
    </section>

    <div class="range-bar">
      <span class="range-label">查看区间</span>
      <el-date-picker v-model="from" type="date" value-format="YYYY-MM-DD" style="width: 150px" />
      <span class="range-sep">→</span>
      <el-date-picker v-model="to" type="date" value-format="YYYY-MM-DD" style="width: 150px" />
      <el-button @click="fetchInventory">查询</el-button>
      <span class="range-hint">默认今天起 30 天，最多 90 天</span>
    </div>

    <LoadingSkeleton v-if="loading && !days.length" variant="rows" :count="4" />

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="房态加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchInventory">重新加载</el-button>
    </EmptyState>

    <el-table v-else :data="days" :row-class-name="({ row }) => (row.opened ? '' : 'row-unopened')">
      <el-table-column label="日期" width="150">
        <template #default="{ row }">
          <span class="mono">{{ row.date }}</span>
          <span class="weekday">{{ weekdayLabel(row.date) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="开放" width="90">
        <template #default="{ row }">
          <span :class="row.opened ? 'opened' : 'closed'">{{ row.opened ? '已开放' : '未开放' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="可售总数" width="100">
        <template #default="{ row }">{{ row.opened ? row.total_count : '—' }}</template>
      </el-table-column>
      <el-table-column label="已占用" width="90">
        <template #default="{ row }">{{ row.opened ? row.occupied_count : '—' }}</template>
      </el-table-column>
      <el-table-column label="余量" width="90">
        <template #default="{ row }">
          <span v-if="row.opened" :class="{ 'is-soldout': row.available_count === 0 }">
            {{ row.available_count }}
          </span>
          <span v-else>—</span>
        </template>
      </el-table-column>
      <el-table-column label="单晚价格">
        <template #default="{ row }">{{ formatCents(row.price_cents) }}</template>
      </el-table-column>
    </el-table>
  </div>
</template>

<style scoped>
.admin-title {
  margin: 6px 0 0;
  font-size: 26px;
}

.back-link {
  display: inline-flex;
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 8px;
}

.back-link:hover {
  color: var(--brand-700);
}

.bulk-card {
  padding: 20px 22px;
  margin-bottom: 18px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.bulk-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.bulk-title {
  margin-top: 4px;
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--ink);
}

.bulk-hint {
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted-2);
  max-width: 420px;
}

.bulk-form {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr)) auto;
  gap: 0 16px;
  align-items: end;
}

.bulk-form :deep(.el-form-item) {
  margin-bottom: 0;
}

.bulk-action {
  padding-bottom: 0;
}

.range-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.range-label {
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted-2);
}

.range-sep {
  color: var(--line-strong);
}

.range-hint {
  font-size: 11px;
  color: var(--muted-2);
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink-soft);
}

.weekday {
  margin-left: 8px;
  font-size: 11px;
  color: var(--muted-2);
}

.opened {
  font-size: 12px;
  color: var(--moss);
}

.closed {
  font-size: 12px;
  color: var(--muted-2);
}

.is-soldout {
  color: var(--danger);
  font-weight: 600;
}

:deep(.row-unopened) {
  color: var(--muted-2);
  background: var(--el-fill-color-lighter);
}

@media (max-width: 900px) {
  .bulk-form {
    grid-template-columns: 1fr 1fr;
    row-gap: 12px;
  }
}

@media (max-width: 560px) {
  .admin-title {
    font-size: 22px;
  }

  .bulk-form {
    grid-template-columns: 1fr;
  }
}
</style>
