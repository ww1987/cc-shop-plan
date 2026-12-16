<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { getProduct } from '../api/products';
import { useAuthStore } from '../stores/auth';
import { useCartStore } from '../stores/cart';
import { formatCents } from '../utils';
import { speciesLabel, stageLabel, shelfLifeLabel } from '../utils/pet';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const cart = useCartStore();

const product = ref(null);
const quantity = ref(1);
const loading = ref(false);
const notFound = ref(false);
const loadError = ref(false);

const available = computed(() => Boolean(product.value) && product.value.stock > 0);
const attributes = computed(() => {
  const p = product.value;
  if (!p) return [];
  return [
    { label: '适用物种', value: speciesLabel(p.species) },
    { label: '适用阶段', value: stageLabel(p.stage) },
    { label: '品牌', value: p.brand },
    { label: '保质期', value: shelfLifeLabel(p.shelf_life_days) },
  ].filter((item) => item.value);
});

async function fetchProduct() {
  loading.value = true;
  notFound.value = false;
  loadError.value = false;
  try {
    product.value = await getProduct(route.params.id);
  } catch (e) {
    product.value = null;
    // 404 = 已下架/已删除；其余按网络或服务异常处理
    if (e.response?.status === 404) notFound.value = true;
    else loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function addToCart(goCart = false) {
  if (!auth.isLoggedIn) {
    router.push({ path: '/login', query: { redirect: route.fullPath } });
    return;
  }
  if (!available.value) {
    ElMessage.warning('该商品暂时售罄');
    return;
  }
  cart.setItems(await api.post('/cart', { productId: product.value.id, quantity: quantity.value }));
  ElMessage.success('已加入购物车');
  if (goCart) router.push('/cart');
}

onMounted(fetchProduct);
</script>

<template>
  <div class="detail-page">
    <div class="detail-top">
      <router-link to="/" class="back-link"><span aria-hidden="true">←</span> 返回商品列表</router-link>
      <p class="eyebrow">Product Detail</p>
    </div>

    <LoadingSkeleton v-if="loading && !product" variant="detail" />

    <div v-else-if="product" class="detail-grid">
      <div class="detail-media" :data-initial="product.name.slice(0, 1)">
        <el-image :src="product.image_url" :alt="product.name" fit="cover" class="detail-image">
          <template #error>
            <div class="image-fallback">{{ product.name.slice(0, 2) }}</div>
          </template>
        </el-image>
        <span class="media-no">No. {{ String(product.id).padStart(2, '0') }}</span>
      </div>

      <div class="detail-info">
        <p class="eyebrow">{{ product.category_name || '未分类' }}</p>
        <h1 class="detail-title">{{ product.name }}</h1>
        <p class="detail-price price">{{ formatCents(product.price_cents) }}</p>
        <p class="detail-desc">{{ product.description || '暂无描述' }}</p>

        <dl class="specs">
          <div class="spec-row">
            <dt>分类</dt>
            <dd>{{ product.category_name || '未分类' }}</dd>
          </div>
          <div v-for="item in attributes" :key="item.label" class="spec-row">
            <dt>{{ item.label }}</dt>
            <dd>{{ item.value }}</dd>
          </div>
          <div class="spec-row">
            <dt>库存</dt>
            <dd>{{ product.stock }} 件</dd>
          </div>
          <div class="spec-row">
            <dt>状态</dt>
            <dd>{{ product.stock > 0 ? '可下单' : '暂时售罄' }}</dd>
          </div>
        </dl>

        <div class="buy-bar">
          <div class="qty">
            <span class="qty-label">数量</span>
            <el-input-number
              v-model="quantity"
              :min="1"
              :max="Math.max(1, product.stock)"
              :disabled="!available"
            />
          </div>
          <div class="buy-actions">
            <el-button
              size="large"
              class="buy-ghost"
              :disabled="!available"
              @click="addToCart(false)"
            >
              加入购物车
            </el-button>
            <el-button
              size="large"
              type="primary"
              :disabled="!available"
              @click="addToCart(true)"
            >
              {{ available ? '立即购买' : '暂时售罄' }}
            </el-button>
          </div>
        </div>

        <p class="buy-note">演示环境：下单后可模拟支付，不会产生真实扣款。</p>
      </div>
    </div>

    <div v-else-if="loadError" class="page-card">
      <EmptyState mark="!" title="商品加载失败" hint="网络开小差了，请检查网络后重试；商品可能仍可正常购买。">
        <el-button type="primary" @click="fetchProduct">重新加载</el-button>
      </EmptyState>
    </div>

    <div v-else-if="notFound" class="page-card">
      <EmptyState mark="无" title="商品已下架或不存在" hint="它可能已下架或被移除，回到列表看看其它用品。">
        <el-button @click="router.push('/')">返回商品列表</el-button>
      </EmptyState>
    </div>
  </div>
</template>

<style scoped>
.detail-page {
  min-height: 320px;
}

.detail-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--line);
  margin-bottom: 36px;
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
  gap: 56px;
  align-items: start;
}

.detail-media {
  position: relative;
  aspect-ratio: 1 / 1;
  background: var(--paper-2);
  border: 1px solid var(--line);
  overflow: hidden;
}

.detail-media::before {
  content: attr(data-initial);
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 72px;
  color: var(--muted-2);
  opacity: 0.4;
}

.detail-image {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
}

.image-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 56px;
  letter-spacing: 0.1em;
  color: var(--muted-2);
  background: linear-gradient(140deg, var(--surface-2), var(--paper-2));
}

.media-no {
  position: absolute;
  left: 16px;
  bottom: 16px;
  padding: 3px 10px;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.12em;
  color: var(--muted);
}

.detail-info {
  padding-top: 4px;
}

.detail-title {
  margin: 10px 0 16px;
  font-size: clamp(28px, 3vw, 38px);
  line-height: 1.3;
}

.detail-price {
  font-size: 32px;
  margin-bottom: 20px;
}

.detail-desc {
  color: var(--muted);
  line-height: 1.9;
  font-size: 14px;
  max-width: 34em;
}

.specs {
  margin: 28px 0;
  border-top: 1px solid var(--line);
}

.spec-row {
  display: flex;
  align-items: baseline;
  gap: 24px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}

.spec-row dt {
  width: 64px;
  flex-shrink: 0;
  font-size: 11px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--muted-2);
}

.spec-row dd {
  margin: 0;
  font-size: 14px;
  color: var(--ink-soft);
}


.buy-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  padding-top: 24px;
  border-top: 1px solid var(--ink);
}

.qty {
  display: flex;
  align-items: center;
  gap: 12px;
}

.qty-label {
  font-size: 12px;
  letter-spacing: 0.14em;
  color: var(--muted);
}

.buy-actions {
  display: flex;
  gap: 12px;
  flex: 1;
  justify-content: flex-end;
}

.buy-actions :deep(.el-button) {
  min-width: 128px;
  margin-left: 0;
}

.buy-ghost {
  --el-button-bg-color: transparent;
  --el-button-border-color: var(--ink);
  --el-button-text-color: var(--ink);
  --el-button-hover-bg-color: var(--ink);
  --el-button-hover-border-color: var(--ink);
  --el-button-hover-text-color: var(--surface);
}

.buy-note {
  margin-top: 16px;
  font-size: 12px;
  color: var(--muted-2);
  letter-spacing: 0.02em;
}

@media (max-width: 900px) {
  .detail-grid {
    grid-template-columns: 1fr;
    gap: 32px;
  }

  .detail-media {
    aspect-ratio: 4 / 3;
  }

  .buy-actions {
    justify-content: stretch;
  }

  .buy-actions :deep(.el-button) {
    flex: 1;
  }
}
</style>
