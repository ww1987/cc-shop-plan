import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

// 前端单测（Vitest + @vue/test-utils + jsdom）；不引入 Playwright（列为 P2）
export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['test/**/*.spec.js'],
    setupFiles: ['./test/setup.js'],
  },
});
