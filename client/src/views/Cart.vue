<script setup>
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import api from '../api';
import { useCartStore } from '../stores/cart';
import { formatPrice } from '../utils';

const router = useRouter();
const cart = useCartStore();

onMounted(() => cart.refresh());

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
  <div class="page-card">
    <h2 class="title">购物车</h2>
    <el-empty v-if="!cart.items.length" description="购物车还是空的">
      <el-button type="primary" @click="router.push('/')">去逛逛</el-button>
    </el-empty>
    <template v-else>
      <el-table :data="cart.items">
        <el-table-column label="商品" min-width="260">
          <template #default="{ row }">
            <div class="cart-product" @click="router.push(`/products/${row.product_id}`)">
              <el-image :src="row.image_url" fit="cover" class="cart-thumb">
                <template #error>
                  <div class="thumb-fallback">{{ row.name.slice(0, 1) }}</div>
                </template>
              </el-image>
              <span>{{ row.name }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="单价" width="120">
          <template #default="{ row }">{{ formatPrice(row.price) }}</template>
        </el-table-column>
        <el-table-column label="数量" width="180">
          <template #default="{ row }">
            <el-input-number
              :model-value="row.quantity"
              :min="1"
              :max="Math.max(1, row.stock)"
              size="small"
              @change="(val) => updateQuantity(row, val)"
            />
          </template>
        </el-table-column>
        <el-table-column label="小计" width="120">
          <template #default="{ row }">
            <span class="price">{{ formatPrice(row.price * row.quantity) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="100">
          <template #default="{ row }">
            <el-button link type="danger" @click="removeItem(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="summary">
        <span>共 {{ cart.count }} 件商品，合计：<b class="price">{{ formatPrice(cart.total) }}</b></span>
        <el-button type="primary" size="large" @click="checkout">去结算</el-button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.title {
  margin: 0 0 20px;
}
.cart-product {
  display: flex;
  align-items: center;
  gap: 12px;
  cursor: pointer;
}
.cart-thumb {
  width: 56px;
  height: 56px;
  border-radius: 4px;
  background: #f5f7fa;
  flex-shrink: 0;
}
.thumb-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #c0c4cc;
  font-size: 18px;
}
.price {
  color: #f56c6c;
  font-weight: 700;
}
.summary {
  margin-top: 20px;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 24px;
}
</style>
