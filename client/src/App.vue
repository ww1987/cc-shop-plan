<script setup>
import { computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from './stores/auth';
import { useCartStore } from './stores/cart';

const auth = useAuthStore();
const cart = useCartStore();
const router = useRouter();

const isAdmin = computed(() => auth.user?.role === 'admin');

onMounted(() => {
  if (auth.isLoggedIn) {
    auth.fetchMe().catch(() => {});
    cart.refresh().catch(() => {});
  }
});

watch(
  () => auth.token,
  (token) => {
    if (token) cart.refresh().catch(() => {});
    else cart.clear();
  }
);

function logout() {
  auth.logout();
  cart.clear();
  router.push('/');
}
</script>

<template>
  <div class="app-shell">
    <header class="app-header">
      <div class="header-inner">
        <router-link to="/" class="brand">CC Shop</router-link>
        <nav class="nav">
          <router-link to="/">首页</router-link>
          <router-link to="/cart">
            <el-badge :value="cart.count" :hidden="!cart.count" :offset="[8, 0]">购物车</el-badge>
          </router-link>
          <router-link to="/orders">我的订单</router-link>
          <router-link v-if="isAdmin" to="/admin">管理后台</router-link>
        </nav>
        <div class="user-area">
          <template v-if="auth.isLoggedIn">
            <el-dropdown>
              <span class="user-name">{{ auth.user?.username }}</span>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item @click="router.push('/orders')">我的订单</el-dropdown-item>
                  <el-dropdown-item divided @click="logout">退出登录</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
          <template v-else>
            <router-link to="/login"><el-button text>登录</el-button></router-link>
            <router-link to="/register"><el-button type="primary" size="small">注册</el-button></router-link>
          </template>
        </div>
      </div>
    </header>

    <main class="app-main">
      <router-view />
    </main>

    <footer class="app-footer">CC Shop · 演示电商网站</footer>
  </div>
</template>

<style>
* {
  box-sizing: border-box;
}
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  background: #f5f7fa;
  color: #303133;
}
a {
  color: inherit;
  text-decoration: none;
}
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}
.app-header {
  background: #fff;
  border-bottom: 1px solid #ebeef5;
  position: sticky;
  top: 0;
  z-index: 10;
}
.header-inner {
  max-width: 1200px;
  margin: 0 auto;
  padding: 0 20px;
  height: 60px;
  display: flex;
  align-items: center;
  gap: 32px;
}
.brand {
  font-size: 20px;
  font-weight: 700;
  color: #409eff;
}
.nav {
  display: flex;
  gap: 24px;
  flex: 1;
  font-size: 15px;
}
.nav a {
  color: #606266;
  padding: 4px 0;
}
.nav a.router-link-exact-active {
  color: #409eff;
  font-weight: 600;
}
.user-area {
  display: flex;
  align-items: center;
  gap: 8px;
}
.user-name {
  cursor: pointer;
  color: #409eff;
}
.app-main {
  flex: 1;
  max-width: 1200px;
  width: 100%;
  margin: 0 auto;
  padding: 24px 20px 60px;
}
.app-footer {
  text-align: center;
  color: #909399;
  font-size: 13px;
  padding: 20px 0;
  border-top: 1px solid #ebeef5;
  background: #fff;
}
.page-card {
  background: #fff;
  border-radius: 8px;
  padding: 24px;
}
</style>
