<script setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../api/notifications';
import { notificationTarget, notificationType, notificationTypeMap } from '../utils/notification';
import { formatDateTime } from '../utils/datetime';
import StatusTag from '../components/StatusTag.vue';
import EmptyState from '../components/EmptyState.vue';
import LoadingSkeleton from '../components/LoadingSkeleton.vue';

const router = useRouter();

const list = ref([]);
const loading = ref(false);
const loadError = ref(false);
const marking = ref(false);
const onlyUnread = ref(false);

const unreadCount = computed(() => list.value.filter((item) => !item.read_at).length);
const visibleList = computed(() =>
  onlyUnread.value ? list.value.filter((item) => !item.read_at) : list.value
);

async function fetchNotifications() {
  loading.value = true;
  loadError.value = false;
  try {
    const data = await listNotifications();
    list.value = Array.isArray(data) ? data : data.list || [];
  } catch (e) {
    list.value = [];
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function open(item) {
  if (!item.read_at) {
    try {
      const updated = await markNotificationRead(item.id);
      item.read_at = updated?.read_at || new Date().toISOString();
    } catch (e) {
      // 已读失败不阻断跳转，错误提示由请求拦截器统一处理
    }
  }
  const target = notificationTarget(item);
  if (target) router.push(target);
}

async function markAll() {
  if (!unreadCount.value) return;
  marking.value = true;
  try {
    await markAllNotificationsRead();
    const now = new Date().toISOString();
    list.value = list.value.map((item) => (item.read_at ? item : { ...item, read_at: now }));
    ElMessage.success('已全部标记为已读');
  } catch (e) {
    // 错误提示由请求拦截器统一处理
  } finally {
    marking.value = false;
  }
}

onMounted(fetchNotifications);
</script>

<template>
  <div class="notifications-page">
    <header class="page-head">
      <div>
        <p class="eyebrow">Inbox</p>
        <h1 class="page-title">站内通知</h1>
        <p class="page-sub">
          预约确认、入住离店、订单售后、疫苗到期与库存预警都会在这里汇总
          <template v-if="unreadCount"> · {{ unreadCount }} 条未读</template>
        </p>
      </div>
      <div class="head-actions">
        <el-button :disabled="!unreadCount" :loading="marking" @click="markAll">全部已读</el-button>
        <el-button @click="fetchNotifications">刷新</el-button>
      </div>
    </header>

    <div class="toolbar">
      <div class="filter-bar" role="group" aria-label="按已读状态筛选">
        <button
          type="button"
          class="chip"
          :class="{ 'is-active': !onlyUnread }"
          :aria-pressed="!onlyUnread"
          @click="onlyUnread = false"
        >
          全部
        </button>
        <button
          type="button"
          class="chip"
          :class="{ 'is-active': onlyUnread }"
          :aria-pressed="onlyUnread"
          @click="onlyUnread = true"
        >
          未读 {{ unreadCount ? `(${unreadCount})` : '' }}
        </button>
      </div>
      <span class="toolbar-hint">每 60 秒自动刷新未读数；点击通知会自动标记为已读并跳转。</span>
    </div>

    <LoadingSkeleton v-if="loading && !list.length" variant="rows" :count="4" />

    <EmptyState
      v-else-if="loadError"
      mark="!"
      title="通知加载失败，请重试"
      hint="网络开小差了，请检查网络后重试。"
    >
      <el-button type="primary" @click="fetchNotifications">重新加载</el-button>
    </EmptyState>

    <EmptyState
      v-else-if="!visibleList.length"
      :mark="onlyUnread ? '读' : '信'"
      :title="onlyUnread ? '没有未读通知' : '还没有通知'"
      :hint="onlyUnread ? '全部通知都已读过，切换「全部」可查看历史。' : '预约确认、入住离店与疫苗提醒会在这里出现。'"
    />

    <ul v-else class="notice-list">
      <li v-for="item in visibleList" :key="item.id" class="notice-item" :class="{ 'is-unread': !item.read_at }">
        <button type="button" class="notice-main" @click="open(item)">
          <span class="notice-dot" :class="{ 'is-unread': !item.read_at }" aria-hidden="true"></span>
          <span class="notice-body">
            <span class="notice-head">
              <StatusTag :status="item.type" :map="notificationTypeMap" />
              <strong class="notice-title">{{ item.title || notificationType(item.type).label }}</strong>
              <span v-if="!item.read_at" class="sr-only">未读</span>
            </span>
            <span class="notice-text">{{ item.body }}</span>
            <span class="notice-meta">{{ formatDateTime(item.created_at) }}</span>
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.head-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin: 4px 0 18px;
}

.filter-bar {
  display: flex;
  gap: 6px;
}

.chip {
  min-height: 34px;
  padding: 6px 14px;
  font-size: 12px;
  color: var(--ink-soft);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-pill);
  cursor: pointer;
  transition: all 0.16s ease;
}

.chip.is-active {
  color: var(--surface);
  background: var(--ink);
  border-color: var(--ink);
}

.toolbar-hint {
  font-size: 11.5px;
  color: var(--muted-2);
}

.notice-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.notice-item {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.notice-item.is-unread {
  border-color: var(--line-strong);
  background: var(--surface-2);
}

.notice-main {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  padding: 16px 18px;
  background: none;
  border: 0;
  text-align: left;
  cursor: pointer;
}

.notice-dot {
  width: 7px;
  height: 7px;
  margin-top: 7px;
  border-radius: 50%;
  background: var(--line-strong);
  flex-shrink: 0;
}

.notice-dot.is-unread {
  background: var(--accent);
}

.notice-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.notice-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.notice-title {
  font-family: var(--font-display);
  font-size: 15px;
  color: var(--ink);
}

.notice-text {
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--ink-soft);
}

.notice-meta {
  font-size: 11px;
  color: var(--muted-2);
  font-variant-numeric: tabular-nums;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
