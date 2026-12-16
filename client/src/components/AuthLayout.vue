<script setup>
defineProps({
  eyebrow: { type: String, default: '' },
  title: { type: String, required: true },
  description: { type: String, default: '' },
});
</script>

<template>
  <div class="auth-page">
    <div class="auth-shell">
      <aside class="auth-aside">
        <div class="aside-brand">
          <span class="aside-mark">CC</span>
          <span class="aside-name">CC Shop</span>
        </div>

        <div class="aside-copy">
          <p class="aside-eyebrow">Curated Goods · Since 2026</p>
          <h2 class="aside-title"><slot name="aside-title" /></h2>
          <p class="aside-desc"><slot name="aside-desc" /></p>
        </div>

        <div class="aside-foot"><slot name="aside-foot" /></div>
      </aside>

      <section class="auth-form-wrap">
        <p class="eyebrow">{{ eyebrow }}</p>
        <h1 class="auth-title">{{ title }}</h1>
        <p v-if="description" class="auth-desc">{{ description }}</p>
        <slot />
      </section>
    </div>
  </div>
</template>

<style scoped>
.auth-page {
  display: flex;
  justify-content: center;
  padding: 8px 0 24px;
}

.auth-shell {
  width: 100%;
  max-width: 920px;
  display: grid;
  grid-template-columns: minmax(0, 0.92fr) minmax(0, 1fr);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  box-shadow: var(--shadow-hover);
}

.auth-aside {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 40px;
  padding: 36px 36px 32px;
  background: var(--ink);
  color: rgba(255, 253, 248, 0.72);
  min-height: 540px;
}

.auth-aside::after {
  content: '';
  position: absolute;
  inset: 12px;
  border: 1px solid rgba(255, 253, 248, 0.12);
  pointer-events: none;
}

.aside-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  position: relative;
  z-index: 1;
}

.aside-mark {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 253, 248, 0.45);
  font-family: var(--font-display);
  font-size: 13px;
  color: var(--surface);
}

.aside-name {
  font-family: var(--font-display);
  font-size: 15px;
  letter-spacing: 0.08em;
  color: var(--surface);
}

.aside-copy {
  position: relative;
  z-index: 1;
  margin-top: auto;
}

.aside-eyebrow {
  font-size: 10px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: rgba(255, 253, 248, 0.42);
  margin-bottom: 18px;
}

.aside-title {
  margin: 0 0 16px;
  font-size: clamp(26px, 3vw, 34px);
  line-height: 1.4;
  color: var(--surface);
  font-weight: 500;
}

.aside-desc {
  font-size: 13px;
  line-height: 1.9;
  color: rgba(255, 253, 248, 0.55);
  max-width: 22em;
}

.aside-foot {
  position: relative;
  z-index: 1;
  margin-top: auto;
  padding-top: 22px;
  border-top: 1px solid rgba(255, 253, 248, 0.14);
  font-size: 12px;
  color: rgba(255, 253, 248, 0.6);
}

.auth-form-wrap {
  padding: 48px 48px 40px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.auth-title {
  margin: 8px 0 6px;
  font-size: 30px;
}

.auth-desc {
  margin-bottom: 26px;
  font-size: 13px;
  color: var(--muted);
}

@media (max-width: 820px) {
  .auth-shell {
    grid-template-columns: 1fr;
  }

  .auth-aside {
    display: none;
  }

  .auth-form-wrap {
    padding: 34px 26px 30px;
  }
}
</style>
