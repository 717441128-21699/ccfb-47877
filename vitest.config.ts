import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
  resolve: {
    alias: {
      // 测试只跑纯领域/同步逻辑，不加载任何 react-native 模块
      '@': new URL('./src/', import.meta.url).pathname,
    },
  },
});
