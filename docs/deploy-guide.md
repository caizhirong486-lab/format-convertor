# 部署指南 deploy-guide.md

> 项目：全能格式转换（纯浏览器本地工具站）
> 维护人：郝收录（deploy-seo-engineer）
> 适用时机：**用户验收通过后**，按本文档一键部署。验收前请先完成 docs/prelaunch-checklist.md。
> 前置条件：`npm install` 与 `npm run build` 已通过（checklist §1），`dist/` 已生成。

---

## 1. 部署前准备

### 1.1 确认产物

```bash
cd <project-root>
npm run build
# 确认 dist/ 结构：
#   dist/index.html
#   dist/assets/*.js *.css
#   dist/vendor/ffmpeg-core.js  +  ffmpeg-core.wasm   ← wasm 必须同源出现
#   dist/robots.txt  dist/sitemap.xml
```

> 若 `dist/vendor/` 缺失，说明构建脚本未拷贝 @ffmpeg/core（见 §4.2「同源部署 wasm」）。

### 1.2 决定 wasm 部署方式（二选一）

| 方案 | 说明 | 是否需跨域隔离头 | 推荐度 |
|---|---|---|---|
| **A. 同源自托管**（首选） | ffmpeg-core.wasm 打进 `dist/vendor/`，与站点同源 | 可选：**加**则启用多线程 core（2~4 倍提速），不加自动回退单线程 | ⭐⭐⭐ 默认 |
| **B. CDN 分发** | wasm 走 jsDelivr/unpkg 或自有 CDN | **需要**：COOP + COEP 头（否则 Safari/部分浏览器实例化受限） | ⭐⭐ 备选 |

**推荐 A**：同源零 CORS 风险、加载最稳定；Brotli 压缩由托管平台对同源资源自动生效。
在 A 之上再加 `public/_headers`（仓库已提供）即可开启多线程转码——`src/engines/coreSources.ts`
按 `crossOriginIsolated + SharedArrayBuffer` 探测，探测不过就用单线程，**不会因此报错**。
若选 B，见 §4.3。

---

## 2. 静态托管选项对比

| 平台 | 免费额度 | 部署方式 | 自动 HTTPS | 自定义域名 | 适用场景 |
|---|---|---|---|---|---|
| **GitHub Pages** | 无限（公开仓库） | git push 或 Actions | ✅ | ✅ | 首选，适合个人项目；无自定义请求头 UI，wasm MIME 需注意 |
| **Vercel** | 充足 | git 连接 / CLI `vercel` | ✅ | ✅ | 体验最好，可配 headers/compression |
| **Cloudflare Pages** | 无限 | git 连接 / Wrangler CLI | ✅（含 SSL/TLS） | ✅ | 全球 CDN 最快，可配 _headers 自定义头，Brotli 全自动 |
| Netlify | 充足 | git 连接 / CLI | ✅ | ✅ | 同 Vercel，可配 _headers |

> 本项目零后端、纯静态，任选其一。以下给出 **GitHub Pages（首选）+ Vercel（备选）+ Cloudflare Pages（备选）** 三套完整步骤。

---

## 3. 各平台部署步骤

### 3.1 GitHub Pages（首选）

**方案 A：Actions 自动构建（推荐）**

1. GitHub 新建仓库并推送代码（或已有仓库）。
2. 仓库 Settings → Pages → Build and deployment → Source 选 **GitHub Actions**。
3. 在仓库创建 `.github/workflows/deploy.yml`：

```yaml
name: Deploy to GitHub Pages
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: true
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm run build
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
      - id: deploy
        uses: actions/deploy-pages@v4
```

4. Push 到 main 触发构建；Actions 跑完后访问 `https://<用户名>.github.io/<仓库名>/`。

**wasm MIME 注意**：GitHub Pages 不提供自定义响应头 UI，但 `application/wasm` 由 Pages 默认正确返回；若不放心，上线后按 §6.1 `curl -I` 验证。

**子路径**：若部署在 `<用户名>.github.io/<仓库名>/`，`vite.config.ts` 的 `base: './'` 可保证资源相对路径正确加载（已在 site-spec §9 约定）。

### 3.2 Vercel（推荐：原生支持自定义头与私有仓库）

1. 访问 https://vercel.com/new → Import Git Repository → 选择仓库（支持 GitHub 私有仓库）。
2. 框架预设选 **Vite**；Build Command `npm run build`；Output Directory `dist`（根目录 `vercel.json` 已预填，导入后直接确认即可）。
3. 点击 Deploy，完成后自动获得 `https://<项目名>.vercel.app` 与自动 HTTPS。
   - `vite.config.ts` 会自动读取 Vercel 注入的 `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`，也可在 Project Settings → Environment Variables 显式配置 `SITE_URL=https://你的域名`。
4. （可选）绑定域名：项目 → Settings → Domains → 输入域名 → 按提示配置 DNS（CNAME 指向 `cname.vercel-dns.com`），重新触发一次部署以刷新 `sitemap.xml` / `canonical`。

自定义响应头：**Vercel 不识别 `public/_headers`**，必须由根目录 `vercel.json` 配置（仓库已提供完整 `vercel.json`，含 COOP/COEP、安全头、`/vendor/*` 1 年 `immutable` 缓存及 `.wasm` MIME）。

> 注意：加 COOP/COEP 的收益是启用多线程转码（`@ffmpeg/core-mt`，1.8~3.4 倍提速），代价是本页无法被外站
> iframe 嵌入、且所有跨域子资源必须带 CORP。若产品要做「嵌入到别人站点」，删除 `vercel.json` 中的 COOP/COEP 即可——
> loader 会自动退回同源单线程 core，功能不受影响。
> 另注意 Vercel Hobby 免费层每月 100 GB Fast Data Transfer 流量额度：单用户首次使用音视频功能需拉取约 31 MB wasm（命中浏览器 1 年缓存后不再重复拉取）。

### 3.3 Cloudflare Pages（注意单文件 25 MiB 上限）

> ⚠️ **硬限制**：Cloudflare Pages 单个静态文件上限为 **25 MiB**，而 `dist/vendor/*/ffmpeg-core.wasm` 约 **31 MB**，
> 直接把整个 `dist/` 推给 Cloudflare Pages 会因超限部署失败。若要用 Cloudflare，需将 `vendor/` 托管在 **Cloudflare R2**
>（绑同域或配 CORS + `Cross-Origin-Resource-Policy: cross-origin`），再在 `src/engines/coreSources.ts` 指向该地址。

1. 登录 Cloudflare → Workers & Pages → Create → Pages → Connect to Git。
2. 选仓库；Build command `npm run build`；Build output directory `dist`；Save and Deploy。
3. 自定义头直接复用仓库里的 `public/_headers`（Cloudflare Pages 原生识别）。

---

## 4. wasm 大文件优化（核心）

ffmpeg-core.wasm 约 31MB，是页面最大资源。优化目标：**首屏不加载、传输压缩、缓存友好、失败降级**。

### 4.1 懒加载（代码层，前端已按 site-spec 实现）

- ffmpeg-core.wasm 仅首次「开始转换」时 `load()`，首屏不请求。
- `ffmpegLoader.ts` 上报加载进度；失败自动重试备选地址，最终 `ERR_ENGINE_LOAD`。
- **验收要点**：DevTools Network 首屏无 wasm 请求（checklist §3.6）。

### 4.2 同源部署（方案 A，推荐）

将 `node_modules/@ffmpeg/core/dist/esm/` 下的 `ffmpeg-core.js` 与 `ffmpeg-core.wasm` 在构建时拷贝到 `public/vendor/`。

可在 `package.json` 增加构建脚本（或在 vite 构建后执行）：

```json
{
  "scripts": {
    "build": "vite build && npm run copy:ffmpeg",
    "copy:ffmpeg": "mkdir -p public/vendor && cp node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm public/vendor/"
  }
}
```

> 已有等价脚本则跳过。`load({ coreURL, wasmURL })` 的 URL 指向同源 `/vendor/ffmpeg-core.wasm`（子路径部署时用相对/`base` 拼接）。

### 4.3 CDN 分发（方案 B，备选）

若放弃同源，改用 CDN 直链：

```ts
// ffmpegLoader.ts 内，按优先级：
// 1. 同源 /vendor/ffmpeg-core.wasm
// 2. jsDelivr：https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.x/dist/esm/ffmpeg-core.wasm
// 3. unpkg：   https://unpkg.com/@ffmpeg/core@0.12.x/dist/esm/ffmpeg-core.wasm
```

**选 B 必须配置跨域隔离头**（见 §3.2/§3.3 各平台配置方式），否则 Safari 可能拒绝实例化。

### 4.4 gzip / brotli

| 平台 | 压缩行为 |
|---|---|
| GitHub Pages | 自动 gzip；**不自动 brotli**（wasm 本身已压缩，影响小） |
| Vercel | 自动 gzip + brotli（对 `.js/.css/.html`；wasm 不重复压缩） |
| Cloudflare Pages | 自动 brotli 全资源，零配置 |
| Netlify | 自动 gzip + brotli |

> 压缩主要利好 JS/CSS/HTML；31MB 的 wasm 已是预压缩二进制，平台不会（也不应）再压缩。**核心收益来自 HTTP 缓存**（见 4.5）。

### 4.5 缓存头

wasm 为不可变资源，应长缓存：

| 平台 | 配置方式 |
|---|---|
| Vercel | `vercel.json` headers 或 `public/_headers`（写入后构建复制） |
| Cloudflare Pages / Netlify | `public/_headers` |
| GitHub Pages | 默认对 `*.wasm` 有较长缓存；无需配置 |

`public/_headers` 模板（Vercel/Cloudflare/Netlify 通用）：

```
/vendor/*
  Cache-Control: public, max-age=31536000, immutable
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/
  Cache-Control: public, max-age=0, must-revalidate
/index.html
  Cache-Control: public, max-age=0, must-revalidate
```

> 效果：wasm/JS/CSS 缓存一年，HTML 每次校验——发新版时 HTML 更新引用哈希文件名，资源自然失效，无需手动清缓存。

---

## 5. 上线文件模板

### 5.1 sitemap.xml（单页站，仅根路径）

已在 `public/sitemap.xml` 提供模板。**上线前**将 `https://example.com` 全站替换为真实域名，重新构建部署。

```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://example.com/</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
    <lastmod>2026-10-17</lastmod>
  </url>
</urlset>
```

### 5.2 robots.txt

已在 `public/robots.txt` 提供模板。替换域名后：

```txt
User-agent: *
Allow: /

Sitemap: https://example.com/sitemap.xml
```

### 5.3 结构化数据 WebApplication JSON-LD

在 `index.html` `<head>` 内加入（**上线前**将 `url` 替换为真实域名）：

```html
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "WebApplication",
  "name": "全能格式转换",
  "alternateName": "全能格式转换器",
  "url": "https://example.com/",
  "description": "全能格式转换支持 MP3/WAV/FLAC 音频互转、HEIC 转 JPG、视频转 MP4 等 19 种格式，全程浏览器本地处理，文件不上传服务器，免费、无水印、不限次数。",
  "applicationCategory": "UtilitiesApplication",
  "operatingSystem": "Any",
  "offers": { "@type": "Offer", "price": "0", "priceCurrency": "CNY" },
  "featureList": [
    "音频格式互转",
    "HEIC 转 JPG",
    "视频转 MP4",
    "视频提取音频",
    "全程本地处理不上传"
  ],
  "sameAs": []
}
</script>
```

> 验证：https://search.google.com/test/rich-results 提交页面 URL，无 error 即 PASS。

### 5.4 域名与 SSL 说明

- **域名**：Cloudflare/Vercel 均可在控制台绑定；DNS 通常为 **CNAME 指向平台地址**（GitHub Pages 需在仓库 Settings→Pages 填入自定义域并校验）。
- **SSL/HTTPS**：四平台均自动签发并续期 Let's Encrypt 证书（GitHub Pages 自定义域也自动）。无需手动配置证书。
- **提示**：绑定域名后**必须**：① 回填 canonical / og:url / sitemap / robots 中的域名；② 重新 build + 部署；③ 清空 CDN 缓存（如有）。

---

## 6. 上线后验证（Production Smoke Test）

部署完成、域名生效后，按顺序执行：

### 6.1 MIME 与缓存头

```bash
# wasm MIME（期望 Content-Type: application/wasm）
curl -sI https://example.com/vendor/ffmpeg-core.wasm | grep -i content-type

# 缓存头（期望 Cache-Control 含 immutable 或 max-age 较大）
curl -sI https://example.com/vendor/ffmpeg-core.wasm | grep -i cache-control

# Brotli 是否生效（期望响应含 content-encoding: br）
curl -sI -H 'Accept-Encoding: br' https://example.com/assets/index.js | grep -i content-encoding

# 页面可达
curl -sI https://example.com/ | head -1   # 期望 200
```

### 6.2 零上传复验（核心隐私承诺）

1. 打开生产域名 → DevTools → Network。
2. 拖入 1 个 WAV/MP3 + 1 个 HEIC，完整转换。
3. 过滤 `POST/PUT`（DevTools 可输入 `-method:GET` 查看非 GET）：
   - **期望**：0 条 POST/PUT；全部为 GET（页面资源 + wasm + CDN）。
   - 出现任何上传请求即 FAIL，立即排查。

### 6.3 跨域隔离复验（仅 CDN 方案 B）

```bash
curl -sI https://example.com/ | grep -i -E 'cross-origin'
# 期望同时出现：
#   cross-origin-opener-policy: same-origin
#   cross-origin-embedder-policy: require-corp
```

### 6.4 搜索引擎提交

1. Google Search Console（https://search.google.com/search-console）→ 添加资源（域名方式验证 DNS 更简单）。
2. Sitemaps → 提交 `https://example.com/sitemap.xml`。
3. URL 检查 → 输入 `https://example.com/` → 请求编入索引。
4. 若面向百度，可到百度搜索资源平台提交 sitemap（可选）。

### 6.5 缓存与新版发布

- 每次发布：改代码 → `npm run build` → 部署。HTML 引用带哈希的 assets，资源自动更新，无需清缓存。
- 若改了 `public/` 静态文件（robots/sitemap/headers），部署后按需在平台面板清 CDN 缓存一次。

---

## 7. 常见问题（FAQ）

| 问题 | 处理 |
|---|---|
| 转换时提示 `ERR_ENGINE_LOAD` | wasm URL 不可达或 MIME 错误。检查 dist/vendor/ 是否存在、域名路径是否正确；CDN 方案检查 COOP/COEP 头 |
| Safari 上 wasm 实例化失败 | 若用 CDN 方案 B，多半是缺跨域隔离头；切回同源方案 A 可根治 |
| 页面 404 / 白屏（子路径部署） | 确认 `base: './'`；检查 index.html 资源引用是否相对路径 |
| wasm 加载慢 | 属正常（31MB），HTTP 缓存后第二次秒开；可考虑对非首次访问用户预取（可选优化） |
| 搜索引擎不收录 | 确认 robots 未 Disallow、sitemap 已提交、canonical 指向根路径；SPA 单页无路由，收录根路径即可 |
