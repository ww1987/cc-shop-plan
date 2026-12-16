<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();
const roomActive = computed(() =>
  ['admin-boarding-room-types', 'admin-boarding-cages', 'admin-boarding-inventory'].includes(route.name)
);
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-side">
      <div class="side-top">
        <span class="side-mark">CC</span>
        <div>
          <p class="side-title">管理后台</p>
          <p class="side-sub">Admin Console</p>
        </div>
      </div>

      <nav class="side-nav" aria-label="后台导航">
        <router-link
          to="/admin/products"
          class="side-link"
          :class="{ active: route.name === 'admin-products' }"
        >
          <span class="side-no">01</span>
          商品管理
        </router-link>
        <router-link
          to="/admin/categories"
          class="side-link"
          :class="{ active: route.name === 'admin-categories' }"
        >
          <span class="side-no">02</span>
          分类管理
        </router-link>
        <router-link
          to="/admin/orders"
          class="side-link"
          :class="{ active: route.name === 'admin-orders' }"
        >
          <span class="side-no">03</span>
          订单管理
        </router-link>
        <router-link
          to="/admin/boarding/room-types"
          class="side-link"
          :class="{ active: roomActive }"
        >
          <span class="side-no">04</span>
          寄养房型
        </router-link>
        <router-link
          to="/admin/boarding/bookings"
          class="side-link"
          :class="{ active: route.name === 'admin-boarding-bookings' }"
        >
          <span class="side-no">05</span>
          寄养预约
        </router-link>
        <router-link
          to="/admin/after-sales"
          class="side-link"
          :class="{ active: route.name === 'admin-after-sales' }"
        >
          <span class="side-no">06</span>
          售后管理
        </router-link>
      </nav>

      <div class="side-foot">
        <router-link to="/staff" class="back-store"><span aria-hidden="true">→</span> 门店工作台</router-link>
        <router-link to="/" class="back-store"><span aria-hidden="true">←</span> 返回商店</router-link>
        <p class="side-note">演示数据 · 修改立即生效</p>
      </div>
    </aside>

    <section class="admin-main">
      <router-view />
    </section>
  </div>
</template>

<style scoped>
.admin-shell {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}

.admin-side {
  position: sticky;
  top: 108px;
  display: flex;
  flex-direction: column;
  min-height: 560px;
  padding: 26px 0 22px;
  background: var(--ink);
  border-radius: var(--radius);
  color: var(--on-ink-muted);
}

.side-top {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 22px 22px;
  border-bottom: 1px solid var(--on-ink-line);
}

.side-mark {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border: 1px solid var(--on-ink-faint);
  font-family: var(--font-display);
  font-size: 13px;
  color: var(--surface);
}

.side-title {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--surface);
  letter-spacing: 0.04em;
}

.side-sub {
  font-size: 9px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--on-ink-faint);
}

.side-nav {
  display: flex;
  flex-direction: column;
  padding: 18px 0;
  gap: 2px;
}

.side-link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 22px;
  font-size: 13px;
  color: var(--on-ink-muted);
  transition: color 0.18s ease, background-color 0.18s ease;
}

.side-link::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 2px;
  height: 0;
  background: var(--accent);
  transform: translateY(-50%);
  transition: height 0.2s ease;
}

.side-link:hover {
  color: var(--surface);
  background: var(--on-ink-fill);
}

.side-link.active {
  color: var(--surface);
  background: var(--on-ink-fill);
}

.side-link.active::before {
  height: 22px;
}

.side-no {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
  color: var(--on-ink-faint);
}

.side-link.active .side-no {
  color: var(--accent);
}

.side-foot {
  margin-top: auto;
  padding: 18px 22px 0;
  border-top: 1px solid var(--on-ink-line);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.back-store {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--on-ink-muted);
  transition: color 0.18s ease;
}

.back-store:hover {
  color: var(--surface);
}

.side-note {
  margin-top: 2px;
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--on-ink-faint);
}

.admin-main {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 30px 32px 34px;
  min-width: 0;
}

@media (max-width: 900px) {
  .admin-shell {
    grid-template-columns: minmax(0, 1fr);
  }

  .admin-side {
    position: static;
    min-height: 0;
    padding: 18px 0 14px;
  }

  .side-top {
    padding-bottom: 14px;
  }

  .side-nav {
    flex-direction: row;
    padding: 10px 14px;
    gap: 6px;
    overflow-x: auto;
  }

  .side-link {
    padding: 9px 14px;
    white-space: nowrap;
  }

  .side-link::before {
    display: none;
  }

  .side-foot {
    display: none;
  }

  .admin-main {
    padding: 22px 18px 26px;
  }
}
</style>
