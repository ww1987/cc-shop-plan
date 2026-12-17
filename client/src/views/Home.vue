<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { listCategories, listProducts } from '../api/products';
import { listPets } from '../api/pets';
import { useAuthStore } from '../stores/auth';
import { useCartStore } from '../stores/cart';
import { formatCents } from '../utils';
import { speciesLabel, stageLabel, vaccineStatus } from '../utils/pet';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const cart = useCartStore();

const loading = ref(false);
const loadError = ref(false);
const categories = ref([]);
const products = ref([]);
const total = ref(0);
const query = reactive({
  search: route.query.search || '',
  category: route.query.category || '',
  page: 1,
  pageSize: 12,
});

const showHero = computed(() => !query.search && !query.category);
// 目录总数以商品列表接口为准，避免与分类 product_count 汇总口径不一致
const catalogTotal = ref(0);
const totalAll = computed(() =>
  catalogTotal.value || categories.value.reduce((sum, c) => sum + (c.product_count || 0), 0)
);
const featured = computed(() => products.value.slice(0, 4));
const activeCategoryName = computed(
  () => categories.value.find((c) => c.slug === query.category)?.name || '全部用品'
);

async function fetchProducts() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listProducts(query);
    products.value = data.list;
    total.value = data.total;
  } catch (e) {
    products.value = [];
    total.value = 0;
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function fetchCategories() {
  categories.value = await listCategories();
}

// 「全部」口径：与目录列表同一接口的总数（分类 product_count 可能漏算无分类商品）
async function fetchCatalogTotal() {
  try {
    const data = await listProducts({ page: 1, pageSize: 1 });
    catalogTotal.value = Number(data.total || 0);
  } catch (e) {
    catalogTotal.value = 0;
  }
}

function productMeta(product) {
  return [speciesLabel(product.species), stageLabel(product.stage), product.brand].filter(Boolean).join(' · ');
}

function search() {
  query.page = 1;
  router.replace({ query: { search: query.search || undefined, category: query.category || undefined } });
  fetchProducts();
}

function selectCategory(slug) {
  query.category = slug;
  search();
}

function resetFilters() {
  query.search = '';
  query.category = '';
  search();
}

function changePage(page) {
  query.page = page;
  fetchProducts();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function scrollToCatalog() {
  document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function addToCart(product) {
  if (!auth.isLoggedIn) {
    router.push({ path: '/login', query: { redirect: route.fullPath } });
    return;
  }
  if (!product.isActive) {
    ElMessage.warning('该商品已下架，暂不可购买');
    return;
  }
  cart.setItems(await api.post('/cart', { productId: product.id, quantity: 1 }));
  ElMessage.success('已加入购物车');
}

// 疫苗到期提醒（B-18）：仅登录用户拉取本人宠物，30/7/0 天与已过期在首页提示
const petAlerts = ref([]);

async function fetchPetAlerts() {
  if (!auth.isLoggedIn) {
    petAlerts.value = [];
    return;
  }
  try {
    const list = await listPets();
    petAlerts.value = (list || [])
      .map((pet) => ({ pet, status: vaccineStatus(pet.vaccinated_until) }))
      .filter((item) => ['expired', 'today', '7', '30'].includes(item.status.level))
      .sort((a, b) => (a.status.days ?? 0) - (b.status.days ?? 0));
  } catch (e) {
    petAlerts.value = [];
  }
}

onMounted(() => {
  fetchCategories();
  fetchCatalogTotal();
  fetchProducts();
  fetchPetAlerts();
});
</script>

<template>
  <div class="home">
    <p v-if="petAlerts.length" class="pet-alert" role="status">
      <span>
        疫苗提醒：
        <template v-for="(item, index) in petAlerts.slice(0, 2)" :key="item.pet.id">
          <template v-if="index"> · </template>
          <strong>{{ item.pet.name }}</strong> {{ item.status.label }}
        </template>
        <template v-if="petAlerts.length > 2"> 等 {{ petAlerts.length }} 只宠物</template>
        <template v-if="petAlerts.some((item) => item.status.state === 'expired')">
          · 已过期宠物暂不可预约寄养
        </template>
      </span>
      <router-link to="/pets" class="pet-alert-link">去查看宠物档案 →</router-link>
    </p>
    <section v-if="showHero" class="hero">
      <div class="hero-copy">
        <p class="eyebrow">Pet Supplies · 犬猫用品</p>
        <h1 class="hero-title">今天，<br />想为它做点什么？</h1>
        <p class="hero-sub">
          犬猫主粮、零食、玩具与清洁护理，按物种与成长阶段筛好，吃得放心、用得安心。
        </p>
        <div class="hero-actions">
          <button type="button" class="hero-cta" @click="scrollToCatalog">
            浏览全部用品
            <span aria-hidden="true">↘</span>
          </button>
          <span class="hero-note">{{ totalAll }} 件在售 · {{ categories.length }} 个分类</span>
        </div>
      </div>

      <aside class="hero-index" aria-label="本期精选">
        <p class="index-head">
          <span>本期精选</span>
          <span class="index-en">Selected</span>
        </p>
        <router-link
          v-for="(p, i) in featured"
          :key="p.id"
          :to="`/products/${p.id}`"
          class="index-item"
        >
          <span class="index-no">{{ String(i + 1).padStart(2, '0') }}</span>
          <span class="index-name">{{ p.name }}</span>
          <span class="index-price">{{ formatCents(p.price_cents) }}</span>
        </router-link>
      </aside>
    </section>

    <section id="catalog" class="catalog">
      <header class="catalog-head">
        <div>
          <p class="eyebrow">{{ query.category ? 'Category' : 'Catalog' }}</p>
          <h2 class="catalog-title">{{ activeCategoryName }}</h2>
        </div>
        <p v-if="loading" class="result-count">加载中…</p>
        <p v-else class="result-count">
          {{ total }} 件结果
          <template v-if="query.search">·「{{ query.search }}」</template>
        </p>
      </header>

      <div class="filter-bar">
        <div class="chips" aria-label="商品分类">
          <button
            type="button"
            class="chip"
            :class="{ active: !query.category }"
            @click="selectCategory('')"
          >
            全部<span class="chip-count">{{ totalAll }}</span>
          </button>
          <button
            v-for="c in categories"
            :key="c.slug"
            type="button"
            class="chip"
            :class="{ active: query.category === c.slug }"
            @click="selectCategory(c.slug)"
          >
            {{ c.name }}<span class="chip-count">{{ c.product_count }}</span>
          </button>
        </div>

        <form class="search-form" role="search" @submit.prevent="search">
          <input
            v-model="query.search"
            type="search"
            class="search-input"
            placeholder="搜索商品名称或描述"
            aria-label="搜索商品"
            @search="search"
          />
          <button type="submit" class="search-btn">搜索</button>
        </form>
      </div>

      <LoadingSkeleton v-if="loading && !products.length" variant="grid" :count="6" />

      <div v-else class="product-grid">
        <article v-for="p in products" :key="p.id" class="product-card">
          <router-link
            :to="`/products/${p.id}`"
            class="card-media"
            :data-initial="p.name.slice(0, 1)"
            :aria-label="`查看 ${p.name}`"
          >
            <el-image :src="p.image_url" :alt="p.name" fit="cover" class="card-image">
              <template #error>
                <div class="image-fallback">{{ p.name.slice(0, 2) }}</div>
              </template>
            </el-image>
            <span v-if="!p.isActive" class="flag flag-out">已下架</span>
            <span v-else-if="p.stock <= 0" class="flag flag-out">已售罄</span>
          </router-link>

          <div class="card-body">
            <p class="card-cat">{{ p.category_name || '未分类' }}</p>
            <h3 class="card-name">
              <router-link :to="`/products/${p.id}`">{{ p.name }}</router-link>
            </h3>
            <p v-if="productMeta(p)" class="card-meta">{{ productMeta(p) }}</p>
            <div class="card-foot">
              <span class="price">{{ formatCents(p.price_cents) }}</span>
              <span class="card-stock">库存 {{ p.stock }}</span>
            </div>
            <el-button
              class="add-btn"
              :disabled="!p.isActive || p.stock <= 0"
              @click="addToCart(p)"
            >
              {{ !p.isActive ? '已下架' : p.stock > 0 ? '加入购物车' : '已售罄' }}
            </el-button>
          </div>
        </article>
      </div>

      <EmptyState
        v-if="!loading && loadError"
        mark="!"
        title="商品加载失败"
        hint="网络开小差了，请检查网络后重试；已填写的筛选条件会保留。"
      >
        <el-button type="primary" @click="fetchProducts">重新加载</el-button>
      </EmptyState>

      <EmptyState
        v-else-if="!loading && !products.length"
        mark="寻"
        title="没有找到相关商品"
        hint="换个关键词，或从其它分类里逛逛看。"
      >
        <el-button @click="resetFilters">清空筛选</el-button>
      </EmptyState>

      <el-pagination
        v-if="!loadError && total > query.pageSize"
        class="pagination"
        background
        layout="prev, pager, next"
        :total="total"
        :page-size="query.pageSize"
        :current-page="query.page"
        @current-change="changePage"
      />
    </section>
  </div>
</template>

<style scoped>
/* 疫苗到期提示 */
.pet-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 20px;
  padding: 12px 16px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border: 1px solid var(--el-color-warning-light-7);
  border-radius: var(--radius-control);
}

.pet-alert-link {
  font-size: 12px;
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  white-space: nowrap;
}

/* 首屏 */
.hero {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  gap: 64px;
  align-items: center;
  padding: 28px 0 64px;
  border-bottom: 1px solid var(--line);
}

.hero-title {
  margin: 18px 0 20px;
  font-size: clamp(36px, 4.8vw, 56px);
  line-height: 1.32;
  letter-spacing: 0.01em;
}

.hero-sub {
  max-width: 30em;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.9;
}

.hero-actions {
  display: flex;
  align-items: center;
  gap: 20px;
  margin-top: 32px;
  flex-wrap: wrap;
}

.hero-cta {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 13px 26px;
  min-height: 44px;
  background: var(--brand-600);
  color: var(--surface);
  border: 1px solid var(--brand-600);
  border-radius: var(--radius-control);
  font-size: 14px;
  letter-spacing: 0.02em;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.hero-cta:hover {
  background: var(--brand-700);
  border-color: var(--brand-700);
}

.hero-note {
  font-size: 12px;
  color: var(--muted-2);
  letter-spacing: 0.08em;
}

/* 首屏右侧：编辑式索引 */
.index-skeleton {
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding: 8px 0;
}

.index-sk-line {
  display: block;
  height: 14px;
  width: 78%;
  border-radius: var(--radius-pill);
  background: var(--el-fill-color);
  animation: sk-pulse 1.4s ease-in-out infinite;
}

@keyframes sk-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

@media (prefers-reduced-motion: reduce) {
  .index-sk-line { animation: none; }
}

.hero-index {
  border-top: 1px solid var(--ink);
  border-bottom: 1px solid var(--line);
  padding: 18px 0 8px;
}

.index-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
  font-family: var(--font-display);
  font-size: 13px;
  color: var(--ink);
}

.index-en {
  font-family: var(--font-sans);
  font-size: 10px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--muted-2);
}

.index-item {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  padding: 14px 2px;
  border-bottom: 1px solid var(--line);
  transition: padding-left 0.2s ease, color 0.2s ease;
}

.index-item:last-child {
  border-bottom: 0;
}

.index-item:hover {
  padding-left: 8px;
  color: var(--accent);
}

.index-no {
  font-family: var(--font-display);
  font-size: 12px;
  color: var(--muted-2);
}

.index-name {
  font-size: 14px;
  color: inherit;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.index-price {
  font-family: var(--font-display);
  font-size: 13px;
  color: var(--muted);
}

/* 商品区 */
.catalog {
  padding-top: 44px;
}

.catalog-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.catalog-title {
  margin: 6px 0 0;
  font-size: 30px;
}

.result-count {
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--muted-2);
}

.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  margin: 24px 0 28px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--line);
  flex-wrap: wrap;
}

.chips {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 10px 16px;
  min-height: 44px;
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  color: var(--ink-soft);
  font-size: 13px;
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}

.chip:hover {
  border-color: var(--ink);
  color: var(--ink);
}

.chip.active {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--surface);
}

.chip-count {
  font-size: 10px;
  letter-spacing: 0.02em;
  color: var(--muted-2);
  font-family: var(--font-mono);
}

.chip.active .chip-count {
  color: var(--on-ink-muted);
}

.search-form {
  display: flex;
  align-items: center;
  gap: 14px;
  flex: 1;
  min-width: 240px;
  max-width: 360px;
}

.search-input {
  flex: 1;
  min-width: 0;
  padding: 8px 2px 9px;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--line-strong);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 13px;
  outline: none;
  transition: border-color 0.18s ease;
}

.search-input::placeholder {
  color: var(--muted-2);
}

.search-input:focus {
  border-bottom-color: var(--ink);
}

.search-btn {
  padding: 8px 16px;
  min-height: 40px;
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  color: var(--ink);
  font-size: 12px;
  letter-spacing: 0.12em;
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}

.search-btn:hover {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--surface);
}

.product-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-6) var(--space-6);
  min-height: 220px;
}

.product-card {
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  transition: transform 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease;
}

.product-card:hover {
  transform: translateY(-4px);
  border-color: var(--ink-soft);
  box-shadow: var(--shadow-hover);
}

.card-media {
  position: relative;
  display: block;
  aspect-ratio: 4 / 3;
  background: var(--paper-2);
  overflow: hidden;
}

.card-media::before {
  content: attr(data-initial);
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 40px;
  color: var(--muted-2);
  opacity: 0.45;
}

.card-image {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  transition: transform 0.5s ease;
}

.product-card:hover .card-image {
  transform: scale(1.04);
}

.image-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 30px;
  letter-spacing: 0.08em;
  color: var(--muted-2);
  background: linear-gradient(140deg, var(--surface-2), var(--paper-2));
}

.flag {
  position: absolute;
  top: 12px;
  left: 12px;
  padding: 3px 9px;
  font-size: 10px;
  letter-spacing: 0.1em;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  color: var(--ink-soft);
}


.flag-out {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--surface);
}

.card-body {
  display: flex;
  flex-direction: column;
  padding: 16px 16px 18px;
  flex: 1;
}

.card-cat {
  font-size: 10px;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: var(--muted-2);
  margin-bottom: 6px;
}

.card-name {
  margin: 0 0 6px;
  font-family: var(--font-display);
  font-size: 16px;
  font-weight: 600;
  line-height: 1.5;
}

.card-meta {
  margin: 0 0 12px;
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--muted-2);
}

.card-name a {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  transition: color 0.18s ease;
}

.card-name a:hover {
  color: var(--accent);
}

.card-foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
}

.card-foot .price {
  font-size: 19px;
}

.card-stock {
  font-size: 11px;
  color: var(--muted-2);
}

.add-btn {
  width: 100%;
  margin-top: 14px;
  --el-button-bg-color: transparent;
  --el-button-border-color: var(--line-strong);
  --el-button-text-color: var(--ink);
  --el-button-hover-bg-color: var(--ink);
  --el-button-hover-border-color: var(--ink);
  --el-button-hover-text-color: var(--surface);
  --el-button-disabled-bg-color: transparent;
  --el-button-disabled-border-color: var(--line);
  --el-button-disabled-text-color: var(--muted-2);
}

.pagination {
  margin-top: 40px;
  justify-content: center;
}

@media (max-width: 1023px) {
  .product-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .product-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 960px) {
  .hero {
    grid-template-columns: 1fr;
    gap: 32px;
    padding: 12px 0 40px;
  }

  .index-skeleton {
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding: 8px 0;
}

.index-sk-line {
  display: block;
  height: 14px;
  width: 78%;
  border-radius: var(--radius-pill);
  background: var(--el-fill-color);
  animation: sk-pulse 1.4s ease-in-out infinite;
}

@keyframes sk-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

@media (prefers-reduced-motion: reduce) {
  .index-sk-line { animation: none; }
}

.hero-index {
    max-width: 520px;
  }

  .catalog {
    padding-top: 32px;
  }

  .filter-bar {
    flex-direction: column;
    align-items: stretch;
    gap: 16px;
  }

  .search-form {
    max-width: none;
  }
}

@media (max-width: 560px) {
  .hero-title {
    font-size: 34px;
  }

  .product-grid {
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 16px;
  }

  .card-body {
    padding: 12px 12px 14px;
  }

  .card-name {
    font-size: 14px;
  }
}
</style>
