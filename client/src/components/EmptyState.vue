<script setup>
defineProps({
  mark: { type: String, default: '空' },
  title: { type: String, required: true },
  hint: { type: String, default: '' },
});
</script>

<template>
  <div class="empty-state">
    <div class="empty-mark" aria-hidden="true">
      <span>{{ mark }}</span>
    </div>
    <p class="empty-title">{{ title }}</p>
    <p v-if="hint" class="empty-hint">{{ hint }}</p>
    <div v-if="$slots.default" class="empty-action">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 72px 24px;
  text-align: center;
}

.empty-mark {
  width: 84px;
  height: 84px;
  display: grid;
  place-items: center;
  border: 1px solid var(--line-strong);
  border-radius: 50%;
  margin-bottom: 8px;
  position: relative;
  color: var(--muted-2);
}

.empty-mark::after {
  content: '';
  position: absolute;
  inset: 6px;
  border: 1px dashed var(--line);
  border-radius: 50%;
}

.empty-mark span {
  font-family: var(--font-display);
  font-size: 26px;
  line-height: 1;
}

.empty-title {
  font-family: var(--font-display);
  font-size: 18px;
  color: var(--ink);
  letter-spacing: 0.04em;
}

.empty-hint {
  font-size: 13px;
  color: var(--muted);
  max-width: 340px;
  line-height: 1.7;
}

.empty-action {
  margin-top: 12px;
}
</style>
