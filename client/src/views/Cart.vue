<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { getFreightQuote } from '../api/freight';
import { useCartStore } from '../stores/cart';
import { formatCents } from '../utils';
import {
  FREIGHT_NOTE,
  freeShippingGapText,
  normalizeFreightQuote,
  readProvince,
  remoteSurchargeText,
  saveProvince,
  weightMissingText,
} from '../utils/freight';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const router = useRouter();
const cart = useCartStore();
const loading = ref(true);
const loadError = ref(false);

// 运费（P-08 / 契约 v3 §8.4）：选省份后实时报价，失败仅回退说明，不阻塞下单
const province = ref(readProvince());
const quote = ref(null);
const quoteLoading = ref(false);
const quoteError = ref(false);
let quoteTimer = null;

const quoteHint = computed(() => freeShippingGapText(quote.value));
const remoteHint = computed(() => remoteSurchargeText(quote.value));
const weightHint = computed(() => weightMissingText(quote.value));

// 商品重量合计（g）：按重量模板缺重量时后端按 0 计，需要给用户明确提示
const totalWeightGram = computed(() =>
  cart.items.reduce((sum, item) => sum + Number(item.weight_g || 0) * item.quantity, 0)
);

async function loadQuote() {
  if (!cart.items.length) {
    quote.value = null;
    quoteError.value = false;
    return;
  }
  const weightGram = totalWeightGram.value > 0 ? totalWeightGram.value : undefined;
  quoteLoading.value = true;
  try {
    quote.value = normalizeFreightQuote(
      await getFreightQuote({
        province: province.value.trim(),
        goodsCents: cart.total,
        count: cart.count,
        weightGram,
      }),
      { weightGram }
    );
    quoteError.value = false;
  } catch (e) {
    quote.value = null;
    quoteError.value = true;
  } finally {
    quoteLoading.value = false;
  }
}

watch([() => cart.total, () => cart.count, () => totalWeightGram.value, province], () => {
  saveProvince(province.value.trim());
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(loadQuote, 300);
});

async function loadCart() {
  loading.value = true;
  loadError.value = false;
  try {
    await cart.refresh();
    await loadQuote();
  } catch (e) {
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(loadCart);

async function updateQuantity(item, quantity) {
  try {
    cart.setItems(await api.put(`/cart/${item.id}`, { quantity }));
  } catch {
    cart.refresh();
  }
}

async function removeItem(item) {
  await ElMessageBox.confirm(`确定从购物车移除「${item.name}」？`, '提示', { type: 'warning' });
  cart.setItems(await api.delete(`/cart/${item.id}`));
  ElMessage.success('已移除');
}

function checkout() {
  if (!cart.items.length) return ElMessage.warning('购物车为空');
  router.push('/checkout');
}
</script>

<template>
  <div class="cart-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Shopping Bag</p>
        <h1 class="page-title">购物车</h1>
        <p class="page-sub">
          {{ cart.items.length ? `共 ${cart.items.length} 种商品 · ${cart.count} 件` : '还没挑选商品' }}
        </p>
      </div>
      <router-link to="/" class="back-link">继续挑选 <span aria-hidden="true">→</span></router-link>
    </header>

    <LoadingSkeleton v-if="loading && !cart.items.length" variant="rows" :count="2" />

    <EmptyState
      v-else-if="!loading && loadError"
      mark="!"
      title="购物车加载失败"
      hint="网络开小差了，请检查网络后重试，已加入的商品不会丢失。"
    >
      <el-button type="primary" @click="loadCart">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !cart.items.length"
      mark="袋"
      title="购物车还是空的"
      hint="挑几件喜欢的，结算流程已经准备好了。"
    >
      <el-button type="primary" @click="router.push('/')">去逛逛</el-button>
    </EmptyState>

    <div v-else class="cart-layout">
      <section class="cart-list">
        <div class="list-head" aria-hidden="true">
          <span>商品</span>
          <span>单价</span>
          <span>数量</span>
          <span>小计</span>
          <span></span>
        </div>

        <article v-for="item in cart.items" :key="item.id" class="cart-row">
          <div class="line-product">
            <router-link :to="`/products/${item.product_id}`" class="line-thumb" tabindex="-1">
              <el-image :src="item.image_url" :alt="item.name" fit="cover" class="thumb-image">
                <template #error>
                  <div class="thumb-fallback">{{ item.name.slice(0, 1) }}</div>
                </template>
              </el-image>
            </router-link>
            <div class="line-meta">
              <router-link :to="`/products/${item.product_id}`" class="line-name">{{ item.name }}</router-link>
              <span class="line-stock">库存 {{ item.stock }}</span>
            </div>
          </div>

          <div class="line-price" data-label="单价">{{ formatCents(item.price_cents) }}</div>

          <div class="line-qty">
            <el-input-number
              :model-value="item.quantity"
              :min="1"
              :max="Math.max(1, item.stock)"
              size="small"
              @change="(val) => updateQuantity(item, val)"
            />
          </div>

          <div class="line-sub price" data-label="小计">{{ formatCents(item.price_cents * item.quantity) }}</div>

          <div class="line-remove">
            <el-button link type="danger" @click="removeItem(item)">移除</el-button>
          </div>
        </article>
      </section>

      <aside class="summary-panel">
        <p class="eyebrow">Order Summary</p>
        <h2 class="summary-title">结算摘要</h2>

        <div class="summary-province">
          <label class="province-label" for="cart-province">收货省份</label>
          <el-input id="cart-province" v-model="province" maxlength="40" placeholder="如 上海 / 新疆" />
        </div>

        <dl class="summary-lines">
          <div class="summary-row">
            <dt>商品件数</dt>
            <dd>{{ cart.count }}</dd>
          </div>
          <div class="summary-row">
            <dt>商品金额</dt>
            <dd>{{ formatCents(cart.total) }}</dd>
          </div>
          <div class="summary-row">
            <dt>运费</dt>
            <dd v-if="quote" :class="{ 'fee-free': quote.freightCents === 0 }">
              {{ quote.freightCents === 0 ? '免运费' : formatCents(quote.freightCents) }}
            </dd>
            <dd v-else class="muted">{{ quoteLoading ? '计算中…' : '提交时按模板计算' }}</dd>
          </div>
        </dl>

        <p v-if="quote && quoteHint" class="summary-hint">{{ quoteHint }}</p>
        <p v-if="remoteHint" class="summary-hint">{{ remoteHint }}</p>
        <p v-if="weightHint" class="summary-hint">{{ weightHint }}</p>
        <p v-if="quote && quote.message" class="summary-hint muted">{{ quote.message }}</p>
        <p v-if="quoteError" class="summary-hint muted">运费暂无法报价，提交订单时以服务端计算为准。</p>
        <p v-if="quote && quote.ruleName" class="summary-hint muted">计费模板：{{ quote.ruleName }}</p>
        <p class="summary-hint muted">{{ FREIGHT_NOTE }}</p>

        <div class="summary-total">
          <span>{{ quote ? '合计（含运费）' : '商品合计' }}</span>
          <span class="price">{{ formatCents(quote ? quote.totalCents : cart.total) }}</span>
        </div>
        <p v-if="!quote" class="summary-hint muted">未含运费，运费将在结算提交时计入订单总额。</p>

        <el-button type="primary" size="large" class="checkout-btn" @click="checkout">去结算</el-button>
        <p class="summary-note">下一步填写收货地址，提交后库存即时扣减。</p>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.cart-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 32px;
  align-items: start;
}

.cart-list {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.list-head,
.cart-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 96px 128px 104px 52px;
  align-items: center;
  gap: 16px;
  padding: 0 24px;
}

.list-head {
  height: 46px;
  border-bottom: 1px solid var(--ink);
  font-size: 10px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--muted-2);
}

.list-head span:nth-child(2),
.list-head span:nth-child(3),
.list-head span:nth-child(4) {
  text-align: right;
}

.cart-row {
  padding-top: 18px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--line);
  transition: background-color 0.18s ease;
}

.cart-row:last-child {
  border-bottom: 0;
}

.cart-row:hover {
  background: var(--surface-2);
}

.line-product {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.line-thumb {
  width: 64px;
  height: 64px;
  flex-shrink: 0;
  background: var(--paper-2);
  border: 1px solid var(--line);
  overflow: hidden;
}

.thumb-image {
  width: 100%;
  height: 100%;
}

.thumb-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 22px;
  color: var(--muted-2);
}

.line-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.line-name {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.18s ease;
}

.line-name:hover {
  color: var(--accent);
}

.line-stock {
  font-size: 11px;
  color: var(--muted-2);
}

.line-price {
  text-align: right;
  font-size: 13px;
  color: var(--muted);
}

.line-qty {
  display: flex;
  justify-content: flex-end;
}

.line-sub {
  text-align: right;
  font-size: 16px;
}

.line-remove {
  text-align: right;
}

/* 摘要 */
.summary-panel {
  position: sticky;
  top: 108px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-top: 2px solid var(--ink);
  border-radius: var(--radius);
  padding: 24px;
}

.summary-title {
  margin: 8px 0 20px;
  font-size: 22px;
}

.summary-lines {
  margin: 0;
  border-top: 1px solid var(--line);
}

.summary-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
  font-size: 13px;
}

.summary-row dt {
  color: var(--muted);
}

.summary-row dd {
  margin: 0;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.summary-total {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 18px 0 6px;
  font-size: 13px;
  color: var(--muted);
}

.summary-total .price {
  font-size: 26px;
}

.summary-hint {
  margin-top: 8px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--el-color-warning-dark-2);
}

.summary-hint.muted {
  margin-top: 4px;
  color: var(--muted-2);
}

.summary-province {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
}

.province-label {
  font-size: 11.5px;
  color: var(--muted);
}

.fee-free {
  color: var(--moss);
}

.checkout-btn {
  width: 100%;
  margin-top: 14px;
}

.summary-note {
  margin-top: 12px;
  font-size: 11px;
  line-height: 1.7;
  color: var(--muted-2);
}

@media (max-width: 1080px) {
  .cart-layout {
    grid-template-columns: 1fr;
  }

  .summary-panel {
    position: static;
    max-width: 420px;
    margin-left: auto;
    width: 100%;
  }
}

@media (max-width: 760px) {
  .list-head {
    display: none;
  }

  .cart-row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'product remove'
      'qty subtotal';
    gap: 14px 12px;
    padding: 18px 16px;
  }

  .line-product {
    grid-area: product;
  }

  .line-price {
    display: none;
  }

  .line-qty {
    grid-area: qty;
    justify-content: flex-start;
  }

  .line-sub {
    grid-area: subtotal;
    align-self: center;
  }

  .line-remove {
    grid-area: remove;
  }
}
</style>
