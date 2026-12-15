<script setup>
import { useRoute } from 'vue-router';

const route = useRoute();
</script>

<template>
  <div class="admin-layout">
    <aside class="admin-side">
      <div class="side-title">管理后台</div>
      <router-link to="/admin/products" :class="{ active: route.name === 'admin-products' }">商品管理</router-link>
      <router-link to="/admin/categories" :class="{ active: route.name === 'admin-categories' }">分类管理</router-link>
      <router-link to="/admin/orders" :class="{ active: route.name === 'admin-orders' }">订单管理</router-link>
    </aside>
    <section class="admin-main">
      <router-view />
    </section>
  </div>
</template>

<style scoped>
.admin-layout {
  display: flex;
  gap: 20px;
}
.admin-side {
  width: 180px;
  flex-shrink: 0;
  background: #fff;
  border-radius: 8px;
  padding: 16px 0;
  display: flex;
  flex-direction: column;
  height: fit-content;
}
.side-title {
  font-weight: 600;
  padding: 0 20px 12px;
  color: #909399;
  font-size: 13px;
}
.admin-side a {
  padding: 12px 20px;
  color: #606266;
  font-size: 14px;
}
.admin-side a:hover {
  background: #f5f7fa;
}
.admin-side a.active {
  color: #409eff;
  background: #ecf5ff;
  border-right: 3px solid #409eff;
}
.admin-main {
  flex: 1;
  min-width: 0;
  background: #fff;
  border-radius: 8px;
  padding: 24px;
}
</style>
