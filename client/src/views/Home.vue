<script setup>
import { onMounted, reactive, ref } from 'vue';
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

const loading = ref(false);
const categories = ref([]);
const products = ref([]);
const total = ref(0);
const query = reactive({
  search: route.query.search || '',
  category: route.query.category || '',
  page: 1,
  pageSize: 12,
});

async function fetchProducts() {
  loading.value = true;
  try {
    const data = await api.get('/products', { params: query });
    products.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

async function fetchCategories() {
  categories.value = await api.get('/categories');
}

function search() {
  query.page = 1;
  router.replace({ query: { search: query.search || undefined, category: query.category || undefined } });
  fetchProducts();
}

function changePage(page) {
  query.page = page;
  fetchProducts();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function addToCart(product) {
  if (!auth.isLoggedIn) {
    router.push({ path: '/login', query: { redirect: route.fullPath } });
    return;
  }
  cart.setItems(await api.post('/cart', { productId: product.id, quantity: 1 }));
  ElMessage.success('已加入购物车');
}

onMounted(() => {
  fetchCategories();
  fetchProducts();
});
</script>

<template>
  <div>
    <div class="page-card search-bar">
      <el-input
        v-model="query.search"
        placeholder="搜索商品名称或描述"
        clearable
        style="max-width: 420px"
        @keyup.enter="search"
        @clear="search"
      />
      <el-button type="primary" @click="search">搜索</el-button>
    </div>

    <el-tabs v-model="query.category" class="category-tabs" @tab-change="search">
      <el-tab-pane label="全部" name="" />
      <el-tab-pane
        v-for="c in categories"
        :key="c.slug"
        :label="`${c.name} (${c.product_count})`"
        :name="c.slug"
      />
    </el-tabs>

    <div v-loading="loading" class="product-grid">
      <el-card v-for="p in products" :key="p.id" shadow="hover" class="product-card">
        <div class="product-image" @click="router.push(`/products/${p.id}`)">
          <el-image :src="p.image_url" fit="cover" style="width: 100%; height: 100%">
            <template #error>
              <div class="image-fallback">{{ p.name.slice(0, 2) }}</div>
            </template>
          </el-image>
        </div>
        <div class="product-name" @click="router.push(`/products/${p.id}`)">{{ p.name }}</div>
        <div class="product-meta">
          <span class="price">{{ formatPrice(p.price) }}</span>
          <span class="stock">库存 {{ p.stock }}</span>
        </div>
        <el-button type="primary" size="small" :disabled="p.stock <= 0" @click="addToCart(p)">
          {{ p.stock > 0 ? '加入购物车' : '已售罄' }}
        </el-button>
      </el-card>
    </div>

    <el-empty v-if="!loading && !products.length" description="没有找到相关商品" />

    <el-pagination
      v-if="total > query.pageSize"
      class="pagination"
      layout="prev, pager, next"
      :total="total"
      :page-size="query.pageSize"
      :current-page="query.page"
      @current-change="changePage"
    />
  </div>
</template>

<style scoped>
.search-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  padding: 16px 24px;
}
.category-tabs {
  background: #fff;
  border-radius: 8px;
  padding: 0 16px;
  margin-bottom: 16px;
}
.product-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 16px;
  min-height: 200px;
}
.product-card {
  display: flex;
  flex-direction: column;
}
.product-image {
  height: 160px;
  background: #f5f7fa;
  border-radius: 4px;
  overflow: hidden;
  cursor: pointer;
}
.image-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28px;
  color: #c0c4cc;
  background: linear-gradient(135deg, #f0f2f5, #e4e7ed);
}
.product-name {
  font-weight: 600;
  margin: 12px 0 8px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.product-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.price {
  color: #f56c6c;
  font-size: 18px;
  font-weight: 700;
}
.stock {
  color: #909399;
  font-size: 12px;
}
.pagination {
  margin-top: 24px;
  justify-content: center;
}
</style>
