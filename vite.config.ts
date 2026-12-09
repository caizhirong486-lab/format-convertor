import { defineConfig } from 'vite';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { totalFormatCount } from './src/engines/formatRegistry';

// 站点 URL：构建时注入 index.html / robots.txt / sitemap.xml。
// 优先级：显式 SITE_URL > Vercel 生产域（VERCEL_PROJECT_PRODUCTION_URL）> Vercel 预览域（VERCEL_URL）> 占位 example.com。
// 本地未设置时保留 example.com 占位，由 scripts/check-deploy-placeholders.mjs 在部署前拦截。
const rawSiteUrl =
  process.env.SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'https://example.com');
const SITE_URL = rawSiteUrl.replace(/\/+$/, '');
// 格式数同样注入：index.html 是静态文件，写死数字会在格式矩阵变动后失真
const FORMAT_COUNT = String(totalFormatCount());

export default defineConfig({
  // 相对路径 base：任意静态托管（子路径部署）均可工作
  base: './',
  plugins: [
    {
      name: 'inject-site-url',
      transformIndexHtml(html: string) {
        return html
          .replaceAll('{{SITE_URL}}', SITE_URL)
          .replaceAll('{{FORMAT_COUNT}}', FORMAT_COUNT)
          .replaceAll('__BUILD_DATE__', new Date().toISOString().slice(0, 10));
      },
      // public/ 下的 robots.txt / sitemap.xml 不经过 transformIndexHtml，
      // 构建写盘后统一把占位替换掉
      closeBundle() {
        const outDir = resolve(__dirname, 'dist');
        for (const f of ['robots.txt', 'sitemap.xml']) {
          const p = join(outDir, f);
          if (!existsSync(p)) continue;
          writeFileSync(
            p,
            readFileSync(p, 'utf8')
              .replaceAll('{{SITE_URL}}', SITE_URL)
              .replaceAll('__BUILD_DATE__', new Date().toISOString().slice(0, 10))
          );
        }
      },
    },
  ],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1024,
    rollupOptions: {
      output: {
        // 不再手写 manualChunks：engines/registry.ts 用动态 import，
        // rollup 会按引擎自动切异步 chunk（ffmpeg / libheif 各自独立），
        // 手写反而会把 libheif-js/wasm-bundle 这类子路径漏掉（产出 812B 空壳）。
      },
    },
  },
  optimizeDeps: {
    // ffmpeg 依赖 web worker 与顶层 await，不能被打包预构建
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  worker: {
    format: 'es',
  },
});
