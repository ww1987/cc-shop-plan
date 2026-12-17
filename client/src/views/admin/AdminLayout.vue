<script setup>
import { useRoute } from 'vue-router';

const route = useRoute();

// 分组配置：商品 / 服务 / 售后 / 设置，菜单与编号由配置生成
const navGroups = [
  {
    title: '商品',
    links: [
      { no: '01', label: '商品管理', to: '/admin/products', names: ['admin-products'] },
      { no: '02', label: '分类管理', to: '/admin/categories', names: ['admin-categories'] },
    ],
  },
  {
    title: '服务',
    links: [
      {
        no: '03',
        label: '寄养房型',
        to: '/admin/boarding/room-types',
        names: ['admin-boarding-room-types', 'admin-boarding-cages', 'admin-boarding-inventory'],
      },
      { no: '04', label: '寄养预约', to: '/admin/boarding/bookings', names: ['admin-boarding-bookings'] },
    ],
  },
  {
    title: '售后',
    links: [
      { no: '05', label: '订单管理', to: '/admin/orders', names: ['admin-orders'] },
      { no: '06', label: '售后管理', to: '/admin/after-sales', names: ['admin-after-sales'] },
    ],
  },
  {
    title: '设置',
    links: [
      { no: '07', label: '门店管理', to: '/admin/stores', names: ['admin-stores'] },
      { no: '08', label: '店员账号', to: '/admin/staff', names: ['admin-staff'] },
    ],
  },
];

function isActive(link) {
  return link.names.includes(route.name);
}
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
        <div v-for="group in navGroups" :key="group.title" class="side-group">
          <p class="side-group-title">{{ group.title }}</p>
          <router-link
            v-for="link in group.links"
            :key="link.to"
            :to="link.to"
            class="side-link"
            :class="{ active: isActive(link) }"
          >
            <span class="side-no">{{ link.no }}</span>
            {{ link.label }}
          </router-link>
        </div>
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
  padding: 12px 0;
  gap: 10px;
}

.side-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.side-group-title {
  padding: 8px 22px 4px;
  font-size: 9px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--on-ink-faint);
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
    align-items: center;
    padding: 10px 14px;
    gap: 6px;
    overflow-x: auto;
  }

  .side-group {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }

  .side-group + .side-group::before {
    content: '';
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--on-ink-line);
  }

  .side-group-title {
    display: none;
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
