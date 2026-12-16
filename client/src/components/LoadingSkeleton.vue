<script setup>
defineProps({
  variant: { type: String, default: 'grid' },
  count: { type: Number, default: 6 },
});
</script>

<template>
  <div class="skeleton" :class="`is-${variant}`" aria-hidden="true">
    <template v-if="variant === 'grid'">
      <div v-for="i in count" :key="i" class="sk-card">
        <div class="sk-block sk-media"></div>
        <div class="sk-body">
          <span class="sk-block sk-line w-30"></span>
          <span class="sk-block sk-line w-70"></span>
          <span class="sk-block sk-line w-45"></span>
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'rows'">
      <div v-for="i in count" :key="i" class="sk-row">
        <div class="sk-block sk-thumb"></div>
        <div class="sk-body">
          <span class="sk-block sk-line w-40"></span>
          <span class="sk-block sk-line w-25"></span>
        </div>
        <span class="sk-block sk-line w-15"></span>
      </div>
    </template>

    <template v-else>
      <div class="sk-detail">
        <div class="sk-block sk-detail-media"></div>
        <div class="sk-body">
          <span class="sk-block sk-line w-25"></span>
          <span class="sk-block sk-line sk-title"></span>
          <span class="sk-block sk-line w-30"></span>
          <span class="sk-block sk-line w-100"></span>
          <span class="sk-block sk-line w-100"></span>
          <span class="sk-block sk-line w-60"></span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.skeleton {
  width: 100%;
}

.sk-block {
  display: block;
  background: linear-gradient(
    100deg,
    var(--el-fill-color) 20%,
    var(--el-fill-color-light) 40%,
    var(--el-fill-color) 60%
  );
  background-size: 220% 100%;
  animation: sk-shimmer 1.4s ease-in-out infinite;
  border-radius: var(--radius-control);
}

.sk-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  overflow: hidden;
}

.sk-media {
  aspect-ratio: 4 / 3;
  border-radius: 0;
}

.sk-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 18px 16px;
}

.sk-line {
  height: 12px;
  border-radius: var(--radius-pill);
}

.sk-title {
  height: 18px;
  width: 80%;
}

.w-15 { width: 15%; }
.w-25 { width: 25%; }
.w-30 { width: 30%; }
.w-40 { width: 40%; }
.w-45 { width: 45%; }
.w-60 { width: 60%; }
.w-70 { width: 70%; }
.w-80 { width: 80%; }
.w-100 { width: 100%; }

.is-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 24px;
}

.is-rows {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sk-row {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.sk-thumb {
  width: 56px;
  height: 56px;
  flex-shrink: 0;
  border-radius: var(--radius-control);
}

.sk-row .sk-body {
  flex: 1;
  padding: 0;
}

.sk-detail {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 48px;
  align-items: start;
}

.sk-detail-media {
  aspect-ratio: 1 / 1;
  border-radius: var(--radius-card);
}

.sk-detail .sk-body {
  padding: 8px 0;
  gap: 16px;
}

@keyframes sk-shimmer {
  from {
    background-position: 140% 0;
  }
  to {
    background-position: -40% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sk-block {
    animation: none;
  }
}

@media (max-width: 1023px) {
  .is-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .is-grid {
    grid-template-columns: 1fr;
  }

  .sk-detail {
    grid-template-columns: 1fr;
    gap: 24px;
  }
}
</style>
