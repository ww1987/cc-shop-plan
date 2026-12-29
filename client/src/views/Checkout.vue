<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { getFreightQuote } from '../api/freight';
import { listAddresses } from '../api/addresses';
import { useCartStore } from '../stores/cart';
import { formatCents } from '../utils';
import { addressFullText } from '../utils/address';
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
const address = ref('');
// 收货省份（仅手填模式使用）：运费模板的偏远区域加价（契约 v3 §8.3 / §8.4）
const province = ref(readProvince());
const submitting = ref(false);
const loading = ref(true);
const loadError = ref(false);

// P-08：地址簿选择（契约 v4.1 §4.3）。selectedId 为空表示手填地址
const addresses = ref([]);
const selectedId = ref(null);
const addrLoading = ref(true);
const addrLoadError = ref(false);
const selectedAddress = computed(() => addresses.value.find((a) => a.id === selectedId.value) || null);

// 运费报价省份：地址模式取所选地址的省，手填模式取输入值（两者分开维护，互不残留）
const quoteProvince = computed(() =>
  selectedId.value ? (selectedAddress.value?.province || '').trim() : province.value.trim()
);

async function loadAddresses() {
  addrLoading.value = true;
  try {
    addresses.value = await listAddresses();
    // 默认选中默认地址（接口默认地址排第一）
    selectedId.value = addresses.value[0]?.id ?? null;
    addrLoadError.value = false;
  } catch (e) {
    // 地址簿加载失败不阻塞结算，可回退手填；不闪「还没有地址」空态
    addresses.value = [];
    selectedId.value = null;
    addrLoadError.value = true;
  } finally {
    addrLoading.value = false;
  }
}

function selectAddress(addr) {
  selectedId.value = addr.id;
}

function selectManual() {
  selectedId.value = null;
}

const quote = ref(null);
const quoteLoading = ref(false);
const quoteError = ref(false);
let quoteTimer = null;

const quoteHint = computed(() => freeShippingGapText(quote.value));
const remoteHint = computed(() => remoteSurchargeText(quote.value));
const weightHint = computed(() => weightMissingText(quote.value));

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
        province: quoteProvince.value,
        goodsCents: cart.total,
        count: cart.count,
        weightGram,
      }),
      { weightGram }
    );
    quoteError.value = false;
  } catch (e) {
    // 报价失败不阻塞下单，回退到「提交时按模板计算」的说明
    quote.value = null;
    quoteError.value = true;
  } finally {
    quoteLoading.value = false;
  }
}

watch([() => cart.total, () => cart.count, () => totalWeightGram.value, quoteProvince], () => {
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(loadQuote, 300);
});

// 只持久化手填省份；地址簿省份不写入，切回手填时原值保留
watch(province, (v) => saveProvince(v.trim()));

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

onMounted(() => {
  loadAddresses();
  loadCart();
});

async function submitOrder() {
  if (!selectedId.value && !address.value.trim()) return ElMessage.warning('请填写收货地址');
  submitting.value = true;
  try {
    // addressId 与手填 address 互斥（契约 v4.1 §4.3），使用地址簿时不重复传 province
    const payload = selectedId.value
      ? { addressId: selectedId.value }
      : { address: address.value.trim(), province: province.value.trim() };
    const order = await api.post('/orders', payload);
    cart.clear();
    ElMessage.success('下单成功，请完成支付');
    router.push(`/orders/${order.id}`);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="checkout-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Checkout</p>
        <h1 class="page-title">确认订单</h1>
        <p class="page-sub">核对商品并填写收货信息，提交后生成待支付订单。</p>
      </div>
      <router-link to="/cart" class="back-link"><span aria-hidden="true">←</span> 返回购物车</router-link>
    </header>

    <LoadingSkeleton v-if="loading && !cart.items.length" variant="rows" :count="2" />

    <EmptyState
      v-else-if="!loading && loadError"
      mark="!"
      title="结算信息加载失败"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="loadCart">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!loading && !cart.items.length"
      mark="单"
      title="购物车为空，无法结算"
      hint="先挑选商品加入购物车，再回来提交订单。"
    >
      <el-button type="primary" @click="router.push('/')">去逛逛</el-button>
    </EmptyState>

    <form v-else-if="!loading" class="checkout-layout" @submit.prevent="submitOrder">
      <section class="checkout-main">
        <div class="block">
          <div class="block-head">
            <span class="step-no">01</span>
            <h2>收货信息</h2>
          </div>

          <div v-if="!addrLoading && addresses.length" class="addr-options" role="radiogroup" aria-label="收货地址">
            <button
              v-for="addr in addresses"
              :key="addr.id"
              type="button"
              class="addr-option"
              :class="{ 'is-selected': selectedId === addr.id }"
              role="radio"
              :aria-checked="selectedId === addr.id"
              @click="selectAddress(addr)"
            >
              <span class="addr-main">
                <span class="addr-name">{{ addr.receiver }} · {{ addr.phone }}</span>
                <span class="addr-detail">{{ addressFullText(addr) }}</span>
              </span>
              <span v-if="addr.is_default" class="default-badge">默认</span>
            </button>
            <button
              type="button"
              class="addr-option"
              :class="{ 'is-selected': !selectedId }"
              role="radio"
              :aria-checked="!selectedId"
              @click="selectManual"
            >
              <span class="addr-main">
                <span class="addr-name">使用新地址</span>
                <span class="addr-detail">在下方手填收货地址</span>
              </span>
            </button>
          </div>
          <!-- 加载中/加载失败都不展示空态提示，避免误引导 -->
          <div v-else-if="!addrLoading && !addrLoadError && !addresses.length" class="addr-empty-hint">
            地址簿还没有地址，<router-link to="/account/addresses" class="addr-link">去新增地址</router-link>，也可以先在下面手填收货地址。
          </div>

          <template v-if="!selectedId">
            <label class="field-label" for="address">收货地址</label>
            <el-input
              id="address"
              v-model="address"
              type="textarea"
              :rows="4"
              maxlength="200"
              show-word-limit
              placeholder="例如：上海市徐汇区 XX 路 88 号 3 号楼 501"
            />
            <p class="field-hint">演示项目不会真实发货，地址仅用于订单记录。</p>
          </template>
          <p v-else class="field-hint">提交后将把所选地址快照进订单，后续修改地址簿不影响该订单。</p>
        </div>

        <div class="block">
          <div class="block-head">
            <span class="step-no">02</span>
            <h2>配送与运费</h2>
          </div>
          <template v-if="selectedId">
            <label class="field-label">收货省份</label>
            <p class="province-fixed">{{ selectedAddress?.province || '所选地址未填写省份' }}</p>
            <p class="field-hint">省份随所选地址自动带入，用于运费计算。{{ FREIGHT_NOTE }}</p>
          </template>
          <template v-else>
            <label class="field-label" for="province">收货省份</label>
            <el-input id="province" v-model="province" maxlength="40" placeholder="例如：上海市 / 新疆维吾尔自治区" />
            <p class="field-hint">
              选填；填写后实时报价并展示运费与包邮差额，命中偏远区域会自动加价。{{ FREIGHT_NOTE }}
            </p>
          </template>
        </div>

        <div class="block">
          <div class="block-head">
            <span class="step-no">03</span>
            <h2>商品清单</h2>
            <span class="block-meta">{{ cart.items.length }} 种 · {{ cart.count }} 件</span>
          </div>

          <ul class="item-list">
            <li v-for="item in cart.items" :key="item.id" class="item-row">
              <div class="item-info">
                <span class="item-name">{{ item.name }}</span>
                <span class="item-meta">{{ formatCents(item.price_cents) }} × {{ item.quantity }}</span>
              </div>
              <span class="item-sub">{{ formatCents(item.price_cents * item.quantity) }}</span>
            </li>
          </ul>
        </div>
      </section>

      <aside class="summary-panel">
        <p class="eyebrow">Payable</p>
        <h2 class="summary-title">应付金额</h2>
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
        <div class="summary-total">
          <span>{{ quote ? '应付合计' : '商品合计' }}</span>
          <span class="price">{{ formatCents(quote ? quote.totalCents : cart.total) }}</span>
        </div>
        <p v-if="!quote" class="summary-hint muted">未含运费，提交后按运费模板计入订单总额。</p>
        <el-button type="primary" size="large" class="submit-btn" :loading="submitting" native-type="submit">
          提交订单
        </el-button>
        <p class="summary-note">提交后可在订单详情页完成模拟支付。</p>
      </aside>
    </form>
  </div>
</template>

<style scoped>
.checkout-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 32px;
  align-items: start;
}

.checkout-main {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.block {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 26px 28px 28px;
}

.block-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding-bottom: 16px;
  margin-bottom: 20px;
  border-bottom: 1px solid var(--line);
}

.step-no {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--accent);
}

.block-head h2 {
  margin: 0;
  font-size: 19px;
}

.block-meta {
  margin-left: auto;
  font-size: 12px;
  color: var(--muted-2);
}

.field-label {
  display: block;
  margin-bottom: 8px;
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--muted);
}

.field-hint {
  margin-top: 10px;
  font-size: 11px;
  color: var(--muted-2);
}

/* 地址簿选择 */
.addr-options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.addr-option {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  text-align: left;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  cursor: pointer;
  font: inherit;
  transition: border-color 0.18s ease, background-color 0.18s ease;
}

.addr-option:hover {
  border-color: var(--line-strong);
}

.addr-option.is-selected {
  background: var(--brand-100);
  border-color: var(--brand-600);
}

.addr-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.addr-name {
  font-size: 13.5px;
  color: var(--ink);
}

.addr-detail {
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
}

.default-badge {
  flex-shrink: 0;
  padding: 1px 8px;
  background: var(--brand-100);
  color: var(--brand-700);
  font-size: 11px;
  border-radius: var(--radius-pill);
}

.addr-option.is-selected .default-badge {
  background: var(--surface);
}

.addr-empty-hint {
  padding: 14px 16px;
  background: var(--surface-2);
  border: 1px dashed var(--line-strong);
  border-radius: var(--radius-control);
  font-size: 13px;
  color: var(--ink-soft);
}

.addr-link {
  color: var(--brand-700);
  border-bottom: 1px solid var(--brand-600);
}

.province-fixed {
  margin: 0;
  padding: 10px 12px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  font-size: 13px;
  color: var(--ink-soft);
}

.item-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.item-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 20px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}

.item-row:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.item-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.item-name {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.item-meta {
  font-size: 12px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.item-sub {
  font-size: 13px;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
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

.fee-free {
  color: var(--moss);
}

.submit-btn {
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
  .checkout-layout {
    grid-template-columns: 1fr;
  }

  .summary-panel {
    position: static;
    max-width: 420px;
    width: 100%;
    margin-left: auto;
  }
}

@media (max-width: 560px) {
  .block {
    padding: 20px 18px 22px;
  }

  .addr-options {
    grid-template-columns: 1fr;
  }
}
</style>
