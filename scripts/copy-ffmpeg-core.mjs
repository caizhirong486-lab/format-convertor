#!/usr/bin/env node
/**
 * 构建前置脚本：把 ffmpeg 的 wasm 运行时复制到 public/vendor/<st|mt>-<version>/，
 * 实现「同源自托管 + 带版本号路径（配合 1 年 immutable 强缓存，升级不锁旧版）」。
 *  - @ffmpeg/core    → public/vendor/st-<ver>/   单线程，非隔离环境 & MT 回退用
 *  - @ffmpeg/core-mt → public/vendor/mt-<ver>/   多线程，需 COOP/COEP
 * 来源：node_modules/<pkg>/dist/esm/
 */
import { mkdirSync, copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const vendorRoot = join(root, 'public', 'vendor');

function pkgVersion(pkg) {
  const pkgJson = join(root, 'node_modules', ...pkg.split('/'), 'package.json');
  if (!existsSync(pkgJson)) {
    console.error(`[copy-ffmpeg-core] 未找到 ${pkg}，先执行 npm install`);
    process.exit(1);
  }
  return JSON.parse(readFileSync(pkgJson, 'utf8')).version;
}

const TARGETS = [
  {
    pkg: '@ffmpeg/core',
    prefix: 'st',
    files: ['ffmpeg-core.js', 'ffmpeg-core.wasm'],
  },
  {
    pkg: '@ffmpeg/core-mt',
    prefix: 'mt',
    files: ['ffmpeg-core.js', 'ffmpeg-core.wasm', 'ffmpeg-core.worker.js'],
  },
];

// 清掉旧版本残留，防止升级 @ffmpeg/core 后 dist/ 里堆积多份 31MB wasm
rmSync(vendorRoot, { recursive: true, force: true });

// P2-25：缺件必须硬失败。此前 console.warn + exit(0) 会让构建静默成功、
// 产物里没有 wasm，运行时悄悄回退公网 CDN（既破离线也破隐私承诺）。
for (const t of TARGETS) {
  const ver = pkgVersion(t.pkg);
  const srcDir = join(root, 'node_modules', ...t.pkg.split('/'), 'dist', 'esm');
  const outDir = join(vendorRoot, `${t.prefix}-${ver}`);
  if (!existsSync(srcDir)) {
    console.error(`[copy-ffmpeg-core] 未找到 ${t.pkg}，先执行 npm install`);
    process.exit(1);
  }
  mkdirSync(outDir, { recursive: true });
  for (const f of t.files) {
    const src = join(srcDir, f);
    if (!existsSync(src)) {
      console.error(`[copy-ffmpeg-core] ${t.pkg} 缺少 ${f}`);
      process.exit(1);
    }
    copyFileSync(src, join(outDir, f));
    console.log(`[copy-ffmpeg-core] ${t.pkg}@${ver}/${f} -> ${outDir.replace(root + '/', '')}/`);
  }
}
console.log('[copy-ffmpeg-core] 完成');
