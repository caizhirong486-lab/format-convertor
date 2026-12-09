import { defineConfig } from 'vitest/config';

// 与 vite.config.ts 分开：那边带着 index.html 占位注入与 closeBundle 写盘，
// 单元测试只跑纯逻辑，不需要那些插件参与。
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
