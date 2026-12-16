<script setup>
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { listStores } from '../../api/boarding';
import { formatCents } from '../../utils';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const router = useRouter();
const stores = ref([]);
const loading = ref(false);
const loadError = ref(false);

async function fetchStores() {
  loading.value = true;
  loadError.value = false;
  try {
    stores.value = await listStores();
  } catch (e) {
    stores.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchStores);
</script>

<template>
  <div class="boarding-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Boarding</p>
        <h1 class="page-title">寄养门店</h1>
        <p class="page-sub">
          {{ stores.length ? `${stores.length} 家门店 · 按晚计费，离店日不计费` : '选择门店查看房型与可订日期' }}
        </p>
      </div>
      <router-link to="/boarding/bookings" class="back-link">
        我的预约 <span aria-hidden="true">→</span>
      </router-link>
    </header>

    <div class="rule-strip">
      <span class="rule-item">按晚计费，离店日不计</span>
      <span class="rule-item">定金 30% 锁定档期</span>
      <span class="rule-item">疫苗需覆盖整个寄养期间</span>
    </div>

    <LoadingSkeleton v-if="loading && !stores.length" variant="rows" :count="2" />

    <EmptyState
      v-else-if="!loading && loadError"
      mark="!"
      title="门店加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchStores">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !stores.length"
      mark="店"
      title="暂无营业中的门店"
      hint="门店正在调整营业安排，请稍后再来看看。"
    />

    <div v-else class="store-list">
      <article v-for="store in stores" :key="store.id" class="store-card">
        <router-link :to="`/boarding/stores/${store.id}`" class="store-media">
          <el-image :src="store.image_url" :alt="`${store.name} 门店环境`" fit="cover">
            <template #error>
              <div class="media-fallback">店</div>
            </template>
          </el-image>
        </router-link>

        <div class="store-body">
          <div class="store-head">
            <h2 class="store-name">
              <router-link :to="`/boarding/stores/${store.id}`">{{ store.name }}</router-link>
            </h2>
            <span class="store-price">
              <strong>{{ formatCents(store.min_daily_price_cents) }}</strong>
              <small>/晚起</small>
            </span>
          </div>

          <p v-if="store.address" class="store-address">{{ store.address }}</p>
          <p class="store-desc">{{ store.description }}</p>

          <dl class="store-meta">
            <div>
              <dt>营业时间</dt>
              <dd>{{ store.business_hours }}</dd>
            </div>
            <div>
              <dt>联系电话</dt>
              <dd>{{ store.phone }}</dd>
            </div>
            <div>
              <dt>房型</dt>
              <dd>{{ store.room_type_count }} 种</dd>
            </div>
          </dl>

          <div class="store-foot">
            <span class="store-hint">可查看未来 30 天房态与价格</span>
            <el-button type="primary" @click="router.push(`/boarding/stores/${store.id}`)">
              查看房型
              <span class="btn-arrow" aria-hidden="true">→</span>
            </el-button>
          </div>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.boarding-page {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.back-link {
  font-size: 13px;
  color: var(--ink-soft);
  border-bottom: 1px solid var(--line-strong);
  padding-bottom: 2px;
  transition: color 0.18s ease, border-color 0.18s ease;
}

.back-link:hover {
  color: var(--brand-600);
  border-color: var(--brand-600);
}

.rule-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 28px;
  padding: 14px 18px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  font-size: 12.5px;
  color: var(--ink-500);
}

.rule-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.rule-item::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--brand-600);
}

.store-list {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.store-card {
  display: grid;
  grid-template-columns: 320px 1fr;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  overflow: hidden;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.store-card:hover {
  border-color: var(--line-strong);
  box-shadow: 0 18px 36px -28px rgba(31, 41, 51, 0.4);
}

.store-media {
  display: block;
  min-height: 240px;
  background: var(--el-fill-color-light);
}

.store-media :deep(.el-image) {
  width: 100%;
  height: 100%;
}

.media-fallback {
  width: 100%;
  height: 100%;
  min-height: 240px;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 34px;
  color: var(--muted-2);
  background: var(--el-fill-color-light);
}

.store-body {
  padding: 24px 26px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.store-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
}

.store-name {
  font-family: var(--font-display);
  font-size: 22px;
  font-weight: 600;
  color: var(--ink);
  letter-spacing: 0.02em;
}

.store-name a:hover {
  color: var(--brand-700);
}

.store-price {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  color: var(--brand-600);
  white-space: nowrap;
}

.store-price strong {
  font-size: 22px;
  font-weight: 600;
}

.store-price small {
  font-size: 12px;
  color: var(--muted);
}

.store-address {
  font-size: 13px;
  color: var(--ink-soft);
}

.store-desc {
  font-size: 13px;
  color: var(--muted);
  line-height: 1.8;
  max-width: 58ch;
}

.store-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 32px;
  padding: 14px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.store-meta div {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.store-meta dt {
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--muted-2);
  text-transform: uppercase;
}

.store-meta dd {
  font-size: 13px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.store-foot {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 6px;
}

.store-hint {
  font-size: 12px;
  color: var(--muted-2);
}

.btn-arrow {
  margin-left: 6px;
}

@media (max-width: 900px) {
  .store-card {
    grid-template-columns: 1fr;
  }

  .store-media {
    min-height: 190px;
    max-height: 220px;
  }

  .media-fallback {
    min-height: 190px;
  }

  .store-body {
    padding: 20px;
  }

  .store-foot {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
