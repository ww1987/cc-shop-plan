<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { getUnreadNotificationCount } from './api/notifications';
import { unreadBadge, unreadCountOf } from './utils/notification';
import { useAuthStore } from './stores/auth';
import { useCartStore } from './stores/cart';

const auth = useAuthStore();
const cart = useCartStore();
const router = useRouter();

const isAdmin = computed(() => auth.user?.role === 'admin');
const canWorkbench = computed(() => ['staff', 'admin'].includes(auth.user?.role));
const initial = computed(() => (auth.user?.username || '?').slice(0, 1).toUpperCase());

// 站内通知未读数：登录后 60s 轮询（B-16），不引入 WebSocket
const unread = ref(0);
let unreadTimer = null;

async function refreshUnread() {
  if (!auth.isLoggedIn) {
    unread.value = 0;
    return;
  }
  try {
    unread.value = unreadCountOf(await getUnreadNotificationCount());
  } catch (e) {
    // 角标失败不影响页面，保持上次数值
  }
}

onMounted(() => {
  if (auth.isLoggedIn) {
    auth.fetchMe().catch(() => {});
    cart.refresh().catch(() => {});
  }
  refreshUnread();
  unreadTimer = setInterval(refreshUnread, 60000);
});

onBeforeUnmount(() => clearInterval(unreadTimer));

watch(
  () => auth.token,
  (token) => {
    if (token) cart.refresh().catch(() => {});
    else cart.clear();
    refreshUnread();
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
    <div class="notice-bar">
      <div class="container notice-inner">
        <span class="notice-dot" aria-hidden="true"></span>
        <span class="notice-text">宠物用品演示商店 · 数据仅用于功能演示 · 支付为模拟流程</span>
        <span class="notice-meta">CC SHOP / 2026</span>
      </div>
    </div>

    <header class="app-header">
      <div class="container header-inner">
        <router-link to="/" class="brand" aria-label="CC Shop 首页">
          <span class="brand-mark">CC</span>
          <span class="brand-text">
            <strong>CC Shop</strong>
            <small>Pet Supplies</small>
          </span>
        </router-link>

        <nav class="nav" aria-label="主导航">
          <router-link to="/" class="nav-link">首页</router-link>
          <router-link to="/boarding" class="nav-link">寄养</router-link>
          <router-link to="/pets" class="nav-link">我的宠物</router-link>
          <router-link to="/cart" class="nav-link">
            购物车
            <span v-if="cart.count" class="nav-count">{{ cart.count }}</span>
          </router-link>
          <router-link to="/orders" class="nav-link">我的订单</router-link>
          <router-link v-if="canWorkbench" to="/staff" class="nav-link">门店工作台</router-link>
          <router-link v-if="isAdmin" to="/admin" class="nav-link">管理后台</router-link>
        </nav>

        <div class="user-area">
          <template v-if="auth.isLoggedIn">
            <router-link to="/notifications" class="bell" aria-label="站内通知">
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                <path
                  d="M10 2.5a4.5 4.5 0 0 0-4.5 4.5v3.2L4 13h12l-1.5-2.8V7A4.5 4.5 0 0 0 10 2.5Z"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.3"
                  stroke-linejoin="round"
                />
                <path d="M8 15.2a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.3" />
              </svg>
              <span v-if="unread" class="bell-badge">{{ unreadBadge(unread) }}</span>
            </router-link>
            <el-dropdown>
              <button type="button" class="user-chip">
                <span class="user-avatar">{{ initial }}</span>
                <span class="user-name">{{ auth.user?.username }}</span>
                <span class="chevron" aria-hidden="true">⌄</span>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item @click="router.push('/notifications')">
                    站内通知<template v-if="unread">（{{ unread }}）</template>
                  </el-dropdown-item>
                  <el-dropdown-item @click="router.push('/pets')">我的宠物</el-dropdown-item>
                  <el-dropdown-item @click="router.push('/account/addresses')">收货地址</el-dropdown-item>
                  <el-dropdown-item @click="router.push('/orders')">我的订单</el-dropdown-item>
                  <el-dropdown-item @click="router.push('/after-sales')">我的售后</el-dropdown-item>
                  <el-dropdown-item @click="router.push('/boarding/bookings')">我的预约</el-dropdown-item>
                  <el-dropdown-item v-if="canWorkbench" @click="router.push('/staff')">门店工作台</el-dropdown-item>
                  <el-dropdown-item v-if="isAdmin" @click="router.push('/admin')">管理后台</el-dropdown-item>
                  <el-dropdown-item divided @click="logout">退出登录</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
          <template v-else>
            <router-link to="/login" class="login-link">登录</router-link>
            <router-link to="/register" class="register-btn">注册</router-link>
          </template>
        </div>
      </div>
    </header>

    <main class="app-main">
      <div class="container">
        <router-view v-slot="{ Component }">
          <transition name="route-fade" mode="out-in">
            <component :is="Component" />
          </transition>
        </router-view>
      </div>
    </main>

    <footer class="app-footer">
      <div class="container footer-main">
        <div class="footer-brand">
          <span class="brand-mark">CC</span>
          <div>
            <p class="footer-slogan">为毛孩子挑选安心的好东西</p>
            <p class="footer-desc">Vue 3 · Express · MySQL 构建的宠物用品演示商店，覆盖宠物档案、寄养预约、商品、购物车与订单全流程。</p>
          </div>
        </div>
        <div class="footer-cols">
          <div class="footer-col">
            <h4>逛逛</h4>
            <router-link to="/">全部商品</router-link>
            <router-link to="/boarding">寄养门店</router-link>
            <router-link to="/boarding/bookings">我的预约</router-link>
            <router-link to="/pets">我的宠物</router-link>
            <router-link to="/cart">购物车</router-link>
            <router-link to="/account/addresses">收货地址</router-link>
            <router-link to="/orders">我的订单</router-link>
            <router-link to="/after-sales">我的售后</router-link>
          </div>
          <div class="footer-col">
            <h4>账号</h4>
            <router-link to="/login">登录</router-link>
            <router-link to="/register">注册</router-link>
            <router-link v-if="isAdmin" to="/admin">管理后台</router-link>
          </div>
        </div>
      </div>
      <div class="container footer-bottom">
        <span>© 2026 CC Shop</span>
        <span>演示项目 · 接口与数据仅用于展示</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

/* 顶部说明条 */
.notice-bar {
  background: var(--ink);
  color: var(--on-ink-muted);
  font-size: 11px;
  letter-spacing: 0.12em;
}

.notice-inner {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 34px;
  min-width: 0;
}

.notice-text {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.notice-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent);
  flex-shrink: 0;
}

.notice-meta {
  margin-left: auto;
  color: var(--on-ink-faint);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.18em;
}

/* 头部 */
.app-header {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--header-glass);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--line);
}

.header-inner {
  height: 76px;
  display: flex;
  align-items: center;
  gap: 40px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.brand-mark {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border: 1.5px solid var(--brand-600);
  border-radius: var(--radius-control);
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0;
  color: var(--brand-700);
  background: var(--brand-100);
}

.brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.brand-text strong {
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.brand-text small {
  font-size: 9px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--muted-2);
}

.nav {
  display: flex;
  align-items: center;
  gap: 30px;
  flex: 1;
}

.nav-link {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 12px 0;
  font-size: 14px;
  color: var(--ink-soft);
  transition: color 0.18s ease;
}

.nav-link::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -2px;
  height: 1px;
  background: var(--brand-600);
  transform: scaleX(0);
  transform-origin: left;
  transition: transform 0.22s ease;
}

.nav-link:hover {
  color: var(--ink);
}

.nav-link:hover::after,
.nav-link.router-link-active::after {
  transform: scaleX(1);
}

.nav-link.router-link-active {
  color: var(--ink);
  font-weight: 500;
}

.nav-count {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: inline-grid;
  place-items: center;
  background: var(--accent);
  color: var(--surface);
  font-size: 10px;
  font-weight: 600;
  border-radius: var(--radius-pill);
  line-height: 1;
  font-family: var(--font-sans);
}

.user-area {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-shrink: 0;
}

.bell {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  color: var(--ink-soft);
  border: 1px solid transparent;
  border-radius: 50%;
  transition: border-color 0.18s ease, background-color 0.18s ease, color 0.18s ease;
}

.bell:hover {
  color: var(--ink);
  border-color: var(--line-strong);
  background: var(--surface);
}

.bell-badge {
  position: absolute;
  top: -1px;
  right: -3px;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  display: inline-grid;
  place-items: center;
  background: var(--accent);
  color: var(--surface);
  font-size: 10px;
  font-weight: 600;
  font-family: var(--font-sans);
  border-radius: var(--radius-pill);
  line-height: 1;
}

.user-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px 5px 5px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  cursor: pointer;
  color: var(--ink-soft);
  font-size: 13px;
  transition: border-color 0.18s ease, background-color 0.18s ease;
}

.user-chip:hover {
  border-color: var(--line-strong);
  background: var(--surface);
}

.user-avatar {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--ink);
  color: var(--surface);
  font-family: var(--font-display);
  font-size: 12px;
}

.chevron {
  font-size: 12px;
  color: var(--muted-2);
  margin-top: -3px;
}

.login-link {
  font-size: 13px;
  color: var(--ink-soft);
  padding: 12px 2px;
  border-bottom: 1px solid transparent;
  transition: border-color 0.18s ease;
}

.login-link:hover {
  border-bottom-color: var(--ink);
}

.register-btn {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  font-size: 13px;
  padding: 8px 18px;
  background: var(--brand-600);
  color: var(--surface);
  border-radius: var(--radius-control);
  letter-spacing: 0.02em;
  transition: background-color 0.18s ease;
}

.register-btn:hover {
  background: var(--brand-700);
}

/* 主区域 */
.app-main {
  flex: 1;
  padding: 40px 0 72px;
}

/* 页脚 */
.app-footer {
  border-top: 1px solid var(--line);
  background: var(--surface);
  padding-top: 44px;
}

.footer-main {
  display: flex;
  justify-content: space-between;
  gap: 48px;
  padding-bottom: 40px;
  flex-wrap: wrap;
}

.footer-brand {
  display: flex;
  gap: 16px;
  max-width: 460px;
}

.footer-slogan {
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--ink);
  margin-bottom: 6px;
}

.footer-desc {
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted);
}

.footer-cols {
  display: flex;
  gap: 64px;
}

.footer-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.footer-col h4 {
  margin: 0 0 4px;
  font-family: var(--font-sans);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--muted-2);
}

.footer-col a {
  font-size: 13px;
  color: var(--ink-soft);
  transition: color 0.18s ease;
}

.footer-col a:hover {
  color: var(--accent);
}

.footer-bottom {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding-top: 18px;
  padding-bottom: 22px;
  border-top: 1px solid var(--line);
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--muted-2);
}

@media (max-width: 960px) {
  .header-inner {
    height: auto;
    padding-top: 14px;
    padding-bottom: 14px;
    flex-wrap: wrap;
    gap: 14px 24px;
  }

  .nav {
    order: 3;
    width: 100%;
    flex: 0 0 100%;
    gap: 10px 22px;
    flex-wrap: wrap;
  }

  .user-area {
    margin-left: auto;
  }

  .app-main {
    padding: 28px 0 56px;
  }

  .footer-main {
    gap: 28px;
  }
}

@media (max-width: 560px) {
  .brand-text small {
    display: none;
  }

  .notice-meta {
    display: none;
  }

  .footer-cols {
    gap: 40px;
  }

  .footer-bottom {
    flex-direction: column;
    gap: 4px;
  }
}
</style>
