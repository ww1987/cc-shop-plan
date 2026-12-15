<script setup>
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useAuthStore } from '../stores/auth';
import { useCartStore } from '../stores/cart';
import { formatPrice } from '../utils';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const cart = useCartStore();

const product = ref(null);
const quantity = ref(1);
const loading = ref(false);

async function fetchProduct() {
  loading.value = true;
  try {
    product.value = await api.get(`/products/${route.params.id}`);
  } finally {
    loading.value = false;
  }
}

async function addToCart(goCart = false) {
  if (!auth.isLoggedIn) {
    router.push({ path: '/login', query: { redirect: route.fullPath } });
    return;
  }
  cart.setItems(await api.post('/cart', { productId: product.value.id, quantity: quantity.value }));
  ElMessage.success('已加入购物车');
  if (goCart) router.push('/cart');
}

onMounted(fetchProduct);
</script>

<template>
  <div v-loading="loading">
    <el-page-header content="商品详情" @back="router.back()" class="detail-header" />
    <div v-if="product" class="page-card detail">
      <div class="detail-image">
        <el-image :src="product.image_url" fit="cover" style="width: 100%; height: 100%">
          <template #error>
            <div class="image-fallback">{{ product.name.slice(0, 2) }}</div>
          </template>
        </el-image>
      </div>
      <div class="detail-info">
        <h1>{{ product.name }}</h1>
        <div class="detail-price">{{ formatPrice(product.price) }}</div>
        <p class="detail-desc">{{ product.description || '暂无描述' }}</p>
        <el-descriptions :column="2" border size="small" class="detail-table">
          <el-descriptions-item label="分类">{{ product.category_name || '未分类' }}</el-descriptions-item>
          <el-descriptions-item label="库存">{{ product.stock }}</el-descriptions-item>
        </el-descriptions>
        <div class="buy-bar">
          <span>数量</span>
          <el-input-number v-model="quantity" :min="1" :max="Math.max(1, product.stock)" :disabled="product.stock <= 0" />
          <el-button type="primary" :disabled="product.stock <= 0" @click="addToCart(false)">加入购物车</el-button>
          <el-button type="danger" :disabled="product.stock <= 0" @click="addToCart(true)">立即购买</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.detail-header {
  margin-bottom: 16px;
}
.detail {
  display: flex;
  gap: 32px;
}
.detail-image {
  width: 420px;
  height: 320px;
  flex-shrink: 0;
  background: #f5f7fa;
  border-radius: 8px;
  overflow: hidden;
}
.image-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 48px;
  color: #c0c4cc;
  background: linear-gradient(135deg, #f0f2f5, #e4e7ed);
}
.detail-info {
  flex: 1;
}
.detail-info h1 {
  margin: 0 0 12px;
  font-size: 24px;
}
.detail-price {
  color: #f56c6c;
  font-size: 28px;
  font-weight: 700;
  margin-bottom: 12px;
}
.detail-desc {
  color: #606266;
  line-height: 1.7;
}
.detail-table {
  margin: 16px 0;
}
.buy-bar {
  display: flex;
  align-items: center;
  gap: 12px;
}
</style>
