<script setup>
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getStore, listStoreReviews } from '../../api/boarding';
import { formatCents } from '../../utils';
import { speciesLabelOf, formatDate } from '../../utils/boarding';
import { ratingAvgText, ratingCountText } from '../../utils/review';
import EmptyState from '../../components/EmptyState.vue';
import LoadingSkeleton from '../../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();
const store = ref(null);
const loading = ref(false);
const notFound = ref(false);
const loadError = ref(false);

function facilitiesOf(room) {
  return String(room.facilities || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

async function fetchStore() {
  loading.value = true;
  notFound.value = false;
  loadError.value = false;
  try {
    store.value = await getStore(route.params.id);
    document.title = `${store.value.name} · CC Shop`;
    fetchReviews();
  } catch (e) {
    store.value = null;
    if (e.response?.status === 404) notFound.value = true;
    else loadError.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(fetchStore);

// ---- 公开评价（B-21）：仅 visible，created_at DESC；均分只统计可见评价 ----
const reviews = ref([]);
const reviewTotal = ref(0);
const reviewsLoading = ref(false);
const reviewQuery = reactive({ page: 1, pageSize: 5 });

async function fetchReviews() {
  reviewsLoading.value = true;
  try {
    const data = await listStoreReviews(route.params.id, reviewQuery);
    reviews.value = data.list;
    reviewTotal.value = data.total;
  } catch (e) {
    reviews.value = [];
    reviewTotal.value = 0;
  } finally {
    reviewsLoading.value = false;
  }
}

function changeReviewPage(page) {
  reviewQuery.page = page;
  fetchReviews();
}
</script>

<template>
  <div class="store-page">
    <router-link to="/boarding" class="back-link">← 全部门店</router-link>

    <LoadingSkeleton v-if="loading && !store" variant="detail" />

    <EmptyState
      v-else-if="notFound"
      mark="店"
      title="门店不存在或已停业"
      hint="门店可能已暂停营业，可以看看其他门店的房型。"
    >
      <el-button type="primary" @click="router.push('/boarding')">返回门店列表</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="门店加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchStore">重新加载</el-button>
    </EmptyState>

    <template v-else-if="store">
      <header class="store-hero">
        <div class="hero-media">
          <el-image :src="store.image_url" :alt="`${store.name} 门店环境`" fit="cover">
            <template #error>
              <div class="media-fallback">店</div>
            </template>
          </el-image>
        </div>
        <div class="hero-body">
          <p class="eyebrow">Boarding Store</p>
          <h1 class="page-title">{{ store.name }}</h1>
          <p class="hero-desc">{{ store.description }}</p>
          <dl class="hero-meta">
            <div>
              <dt>地址</dt>
              <dd>{{ store.address || '地址待补全' }}</dd>
            </div>
            <div>
              <dt>营业时间</dt>
              <dd>{{ store.business_hours }}</dd>
            </div>
            <div>
              <dt>电话</dt>
              <dd>{{ store.phone }}</dd>
            </div>
          </dl>
          <p class="hero-note">到店前请电话确认；入住当天门店会核对疫苗记录与宠物状态。</p>
          <div class="hero-rating">
            <span class="hero-rating-score">{{ ratingAvgText(store) }}</span>
            <span class="hero-rating-count">{{ ratingCountText(store) }}</span>
          </div>
        </div>
      </header>

      <section class="rooms-section" aria-labelledby="rooms-title">
        <div class="section-head">
          <div>
            <p class="eyebrow">Room Types</p>
            <h2 id="rooms-title" class="section-title">房型</h2>
          </div>
          <p class="section-hint">价格按晚计，节假日可能上浮；具体以日期房态为准。</p>
        </div>

        <div class="room-grid">
          <article v-for="room in store.room_types" :key="room.id" class="room-card">
            <div class="room-media">
              <el-image :src="room.image_url" :alt="`${room.name} 房型示意`" fit="cover">
                <template #error>
                  <div class="media-fallback">{{ speciesLabelOf(room.pet_species) }}</div>
                </template>
              </el-image>
              <span class="room-species">{{ speciesLabelOf(room.pet_species) }}适用</span>
            </div>

            <div class="room-body">
              <h3 class="room-name">{{ room.name }}</h3>
              <p class="room-desc">{{ room.description }}</p>

              <ul class="room-facilities">
                <li v-for="item in facilitiesOf(room).slice(0, 3)" :key="item">{{ item }}</li>
              </ul>

              <div class="room-specs">
                <span>单间 {{ room.capacity }} 只</span>
                <span v-if="room.area_sqm">{{ room.area_sqm }} ㎡</span>
              </div>

              <div class="room-foot">
                <span class="room-price">
                  <strong>{{ formatCents(room.daily_price_cents) }}</strong>
                  <small>/晚起</small>
                </span>
                <el-button type="primary" plain @click="router.push(`/boarding/rooms/${room.id}`)">
                  查看可订日期
                </el-button>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- 离店评价（B-21）：仅展示可见评价，均分保留 1 位小数 -->
      <section class="reviews-section" aria-labelledby="reviews-title">
        <div class="section-head">
          <div>
            <p class="eyebrow">Reviews</p>
            <h2 id="reviews-title" class="section-title">寄养评价</h2>
          </div>
          <p class="section-hint">
            均分 {{ ratingAvgText(store) }} · {{ ratingCountText(store) }}（仅统计可见评价）
          </p>
        </div>

        <div v-loading="reviewsLoading" class="review-list">
          <p v-if="!reviews.length && !reviewsLoading" class="review-empty">
            暂无评价，完成寄养的用户可以评价本次服务。
          </p>
          <article v-for="review in reviews" :key="review.id" class="review-card">
            <div class="review-card-head">
              <el-rate :model-value="review.rating" disabled />
              <span class="review-date">{{ formatDate(review.created_at) }}</span>
            </div>
            <p v-if="review.content" class="review-text">{{ review.content }}</p>
            <div v-if="review.photo_urls?.length" class="review-photos">
              <el-image
                v-for="url in review.photo_urls"
                :key="url"
                :src="url"
                fit="cover"
                class="review-photo"
                lazy
              >
                <template #error>
                  <div class="review-photo-fallback">图</div>
                </template>
              </el-image>
            </div>
          </article>
        </div>

        <el-pagination
          v-if="reviewTotal > reviewQuery.pageSize"
          class="review-pagination"
          layout="prev, pager, next"
          :current-page="reviewQuery.page"
          :page-size="reviewQuery.pageSize"
          :total="reviewTotal"
          @current-change="changeReviewPage"
        />
      </section>
    </template>
  </div>
</template>

<style scoped>
.store-page {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.hero-rating {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-top: 12px;
}

.hero-rating-score {
  font-family: var(--font-display);
  font-size: 22px;
  color: var(--brand-700);
  font-variant-numeric: tabular-nums;
}

.hero-rating-count {
  font-size: 12px;
  color: var(--muted-2);
}

.reviews-section {
  padding: 22px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.review-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 60px;
}

.review-empty {
  margin: 0;
  font-size: 13px;
  color: var(--muted-2);
}

.review-card {
  padding: 14px 16px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
}

.review-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.review-date {
  font-size: 11.5px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.review-text {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-soft);
  white-space: pre-wrap;
}

.review-photos {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.review-photo {
  width: 76px;
  height: 76px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  overflow: hidden;
}

.review-photo-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--muted-2);
  background: var(--paper-2);
}

.review-pagination {
  justify-content: flex-end;
  margin-top: 16px;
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

.store-hero {
  display: grid;
  grid-template-columns: 420px 1fr;
  gap: 32px;
  padding: 24px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.hero-media {
  border-radius: var(--radius-control);
  overflow: hidden;
  background: var(--el-fill-color-light);
  min-height: 260px;
}

.hero-media :deep(.el-image) {
  width: 100%;
  height: 100%;
}

.media-fallback {
  width: 100%;
  height: 100%;
  min-height: 260px;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 32px;
  color: var(--muted-2);
  background: var(--el-fill-color-light);
}

.hero-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  justify-content: center;
}

.hero-desc {
  font-size: 13.5px;
  line-height: 1.9;
  color: var(--ink-soft);
  max-width: 60ch;
}

.hero-meta {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 12px 24px;
  padding: 16px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.hero-meta dt {
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted-2);
  margin-bottom: 4px;
}

.hero-meta dd {
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.6;
}

.hero-note {
  font-size: 12px;
  color: var(--muted-2);
  line-height: 1.7;
}

.rooms-section {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}

.section-title {
  font-family: var(--font-display);
  font-size: 24px;
  font-weight: 600;
  color: var(--ink);
}

.section-hint {
  font-size: 12px;
  color: var(--muted-2);
}

.room-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
}

.room-card {
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  overflow: hidden;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.room-card:hover {
  border-color: var(--line-strong);
  box-shadow: 0 18px 36px -28px rgba(31, 41, 51, 0.4);
}

.room-media {
  position: relative;
  aspect-ratio: 4 / 3;
  background: var(--el-fill-color-light);
}

.room-media :deep(.el-image) {
  width: 100%;
  height: 100%;
}

.room-media .media-fallback {
  min-height: 100%;
  aspect-ratio: 4 / 3;
}

.room-species {
  position: absolute;
  top: 12px;
  left: 12px;
  padding: 3px 10px;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--ink-soft);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-pill);
}

.room-body {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1;
}

.room-name {
  font-family: var(--font-display);
  font-size: 18px;
  font-weight: 600;
  color: var(--ink);
}

.room-desc {
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--muted);
  min-height: 44px;
}

.room-facilities {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.room-facilities li {
  padding: 2px 8px;
  font-size: 11px;
  color: var(--ink-500);
  background: var(--el-fill-color-light);
  border-radius: var(--radius-control);
}

.room-specs {
  display: flex;
  gap: 14px;
  font-size: 12px;
  color: var(--muted-2);
}

.room-foot {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.room-price {
  color: var(--brand-600);
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
}

.room-price strong {
  font-size: 19px;
  font-weight: 600;
}

.room-price small {
  font-size: 11px;
  color: var(--muted);
}

@media (max-width: 1024px) {
  .store-hero {
    grid-template-columns: 1fr;
    gap: 20px;
  }

  .hero-media {
    min-height: 220px;
    max-height: 260px;
  }

  .room-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .room-grid {
    grid-template-columns: 1fr;
  }

  .section-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  .section-hint {
    line-height: 1.7;
  }
}
</style>
