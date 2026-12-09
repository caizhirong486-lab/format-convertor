#!/usr/bin/env node
/**
 * 部署前置门禁（P2-26 的配套）
 * 扫描构建产物里是否残留 example.com 占位 —— 有则硬失败。
 *
 * 用法：node scripts/check-deploy-placeholders.mjs
 * 正确做法：构建前设置 SITE_URL=https://你的域名，让 vite 注入真实 URL。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const DIST = join(process.cwd(), 'dist');
const TARGETS = ['.html', '.txt', '.xml', '.json'];

if (!existsSync(DIST)) {
  console.error('[check-placeholders] 找不到 dist，请先 npm run build');
  process.exit(1);
}

const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) {
      walk(p);
      continue;
    }
    if (!TARGETS.includes(extname(name.name))) continue;
    const text = readFileSync(p, 'utf8');
    text.split('\n').forEach((line, i) => {
      if (line.includes('example.com')) hits.push(`${p.replace(DIST, 'dist')}:${i + 1}`);
    });
  }
}
walk(DIST);

if (hits.length > 0) {
  console.error(`[check-placeholders] 发现 ${hits.length} 处 example.com 占位：`);
  for (const h of hits.slice(0, 20)) console.error('  - ' + h);
  console.error('\n构建时请带上真实域名：SITE_URL=https://你的域名 npm run build');
  process.exit(1);
}

console.log('[check-placeholders] 无占位残留 ✅');
