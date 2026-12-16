<script setup>
import { computed } from 'vue';
import { orderStatusMap, statusTone } from '../utils';

const props = defineProps({
  status: { type: String, required: true },
  // 寄养预约传入自己的映射，避免与用品订单状态语义混淆
  map: { type: Object, default: null },
});

const dict = computed(() => props.map || orderStatusMap);
const tone = computed(() => dict.value[props.status]?.tone || statusTone(props.status));
const label = computed(() => dict.value[props.status]?.label || props.status);
</script>

<template>
  <span class="status-tag" :class="`tone-${tone}`">{{ label }}</span>
</template>

<style scoped>
.status-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  font-size: 12px;
  line-height: 1.6;
  letter-spacing: 0.02em;
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  white-space: nowrap;
}

.tone-warn {
  color: var(--el-color-warning-dark-2);
  background: var(--el-color-warning-light-9);
  border-color: var(--el-color-warning-light-7);
}

.tone-info {
  color: var(--info);
  background: var(--el-color-info-light-9);
  border-color: var(--el-color-info-light-7);
}

.tone-brand {
  color: var(--brand-700);
  background: var(--brand-100);
  border-color: var(--el-color-primary-light-7);
}

.tone-green {
  color: var(--el-color-success-dark-2);
  background: var(--el-color-success-light-9);
  border-color: var(--el-color-success-light-7);
}

.tone-danger {
  color: var(--danger);
  background: var(--el-color-danger-light-9);
  border-color: var(--el-color-danger-light-7);
}

.tone-neutral {
  color: var(--ink-500);
  background: var(--el-fill-color);
  border-color: var(--line);
}
</style>
