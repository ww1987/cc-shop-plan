<script setup>
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import api from '../api';
import { useCartStore } from '../stores/cart';
import { formatPrice } from '../utils';

const router = useRouter();
const cart = useCartStore();
const address = ref('');
const submitting = ref(false);

onMounted(() => cart.refresh());

async function submitOrder() {
  if (!address.value.trim()) return ElMessage.warning('请填写收货地址');
  submitting.value = true;
  try {
    const order = await api.post('/orders', { address: address.value.trim() });
    cart.clear();
    ElMessage.success('下单成功，请完成支付');
    router.push(`/orders/${order.id}`);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="page-card">
    <h2 class="title">确认订单</h2>
    <el-empty v-if="!cart.items.length" description="购物车为空">
      <el-button type="primary" @click="router.push('/')">去逛逛</el-button>
    </el-empty>
    <template v-else>
      <h3>商品清单</h3>
      <el-table :data="cart.items" size="small">
        <el-table-column prop="name" label="商品" min-width="200" />
        <el-table-column label="单价" width="120">
          <template #default="{ row }">{{ formatPrice(row.price) }}</template>
        </el-table-column>
        <el-table-column prop="quantity" label="数量" width="80" />
        <el-table-column label="小计" width="120">
          <template #default="{ row }">{{ formatPrice(row.price * row.quantity) }}</template>
        </el-table-column>
      </el-table>

      <h3>收货地址</h3>
      <el-input v-model="address" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="请输入收货地址" />

      <div class="summary">
        <span>合计：<b class="price">{{ formatPrice(cart.total) }}</b></span>
        <el-button type="primary" size="large" :loading="submitting" @click="submitOrder">提交订单</el-button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.title {
  margin: 0 0 20px;
}
h3 {
  font-size: 15px;
  margin: 24px 0 12px;
}
.price {
  color: #f56c6c;
  font-weight: 700;
  font-size: 18px;
}
.summary {
  margin-top: 24px;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 24px;
}
</style>
