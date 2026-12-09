# 上线前检查清单 prelaunch-checklist.md

> 项目：全能格式转换（纯浏览器本地工具站，Vite + TS + ffmpeg.wasm + libheif.wasm）
> 维护人：郝收录（deploy-seo-engineer）
> 用途：**用户验收前/验收中**逐项核验。每项均给出「判定标准」——满足即 PASS，否则 FAIL 并记录。
> 与 docs/deploy-guide.md 配套：本表解决「能不能上线」，deploy-guide 解决「怎么上线」。

---

## 0. 使用说明

- 每一项按 **PASS / FAIL / N/A** 三态判定；FAIL 项必须记录原因并在上线前修复，不允许带 FAIL 上线。
- 「待验收后执行」标记的项：依赖真实部署环境（域名/CDN），用户验收通过、进入部署阶段后才执行。
- 建议由**非实现者**（主理人或验收人）按顺序执行，避免自测盲区。

---

## 0.5 当前阶段与上线阻塞项

> **当前阶段：本地自用**（`npm run dev` / `start.command` / macOS App）。本清单里的绝大多数项已可核验，
> 但下面 4 项属于**部署阶段专属阻塞项**——它们全部依赖"有一个公网域名和对外分发渠道"这个前提，
> 在本地使用阶段既做不到也不需要。**决定上线时，先从这 4 项开始，其余再走表。**

| # | 阻塞项 | 为什么本地不用管 | 上线前必须做的事 | 关联条款 |
|---|---|---|---|---|
| **B1** | **GPL 分发决策** | 本地运行不触发"分发"，无需履行源码开放义务 | ✅ 已落地：仓库采用 GPL-2.0-or-later，根目录已补 `LICENSE`，页脚已挂公开源码链接（需确认 GitHub 仓库设为 Public） | 审计 §5.7 / 本表 8.5 |
| **B2** | **部署域名** | 本地是 `127.0.0.1`，占位域名不影响任何功能 | Vercel 构建自动注入 `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`；绑定自定义域后可设 `SITE_URL=https://你的域名` 重新部署，由 `npm run check:deploy` 门禁校验 | 审计 §5.6 / P2-26 |
| **B3** | **App 签名与公证** | 本机 App 是 ad-hoc 签名，Gatekeeper 不拦自家编译的产物 | 纯网页版上线 **N/A**；仅对外分发 macOS App 时需 Developer ID 签名与公证 | 审计 §5.8 |
| **B4** | **产物持久化** | 本地一次性用完即走，与页脚「不存储任何文件内容」的隐私承诺天然一致 | 是否用 IndexedDB 存已完成产物属产品决策。若要做，需**同步修改页脚「不存储任何文件内容」的声明**，否则自相矛盾 —— 不宜由技术侧单方面推进。site-spec 当前记录为**非目标** | 审计 §5.4 / site-spec:53 |

**B1–B3 是硬阻塞**（不做就不能对外上线，或上线后即刻出问题）；**B4 是可选决策**（不做也完全可用）。

---

## 1. 构建

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 1.1 | `npm install` 干净安装 | 无 error 级输出；lockfile 存在；`npm ls` 无缺失/冲突依赖 | ☐ |
| 1.2 | `npm run build` 成功 | 退出码 0；`dist/` 生成 index.html + assets/ + vendor/（ffmpeg-core.js + ffmpeg-core.wasm 已拷贝）；无 `Type error` / `TS2304` 等 TS 报错 | ☐ |
| 1.3 | TS 严格检查 | `npx tsc --noEmit` 退出码 0，零 error（warning 可接受） | ☐ |
| 1.4 | 构建产物体积确认 | `dist/` 内 ffmpeg-core.wasm 存在且 ≥25MB（约 31MB）；libheif 相关 wasm 已内嵌于 JS bundle（无独立 heif wasm 文件缺失报错） | ☐ |
| 1.5 | 子路径兼容（可选） | vite.config.ts 已设 `base: './'`；若部署子路径，`dist/index.html` 内资源引用为相对路径 | ☐ |
| 1.6 | 自动化门禁全绿 | `npm test` 退出码 0（串起 typecheck / eslint / prettier --check / vitest / build / e2e 冒烟）。**e2e 必须真的跑**：三个 P0 全部落在浏览器路径上，tsc 与 build 全绿也拦不住（审计 §5.1） | ☐ |

**验收后补充**：`npm run build` 产出的 `dist/` 直接作为各托管平台的上传/连接目录（见 deploy-guide §2）。

---

## 2. 本地冒烟测试（dev server）

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 2.1 | dev server 启动 | `npm run dev` 无报错；浏览器打开 localhost 端口，页面渲染、三 tab（音频/视频/图片）可切换 | ☐ |
| 2.2 | 音频实测：无损/有损互转 | 拖入 .wav / .flac → 选 MP3 / FLAC → 转换成功 → 下载后文件可播放 | ☐ |
| 2.3 | 音频实测：常规互转 | 拖入 .mp3 → 转 .wav 成功；.wav → .flac 成功；输出文件大小合理（非 0 字节） | ☐ |
| 2.4 | 视频实测 | 拖入 .mp4 → 转 .webm 成功；「提取音频」输出 .mp3 成功 | ☐ |
| 2.5 | 图片实测：HEIC | 拖入 iPhone 拍摄的 .heic → 转 JPG 成功，输出可正常查看、方向正确 | ☐ |
| 2.6 | 图片实测：常规 | .png → .webp 成功；尺寸缩放（50%）生效 | ☐ |
| 2.7 | 批量与打包 | 多文件批量转换全部成功；「下载全部」产出 ZIP 且内含全部文件 | ☐ |
| 2.8 | 错误路径 | 拖入不支持格式（如 .exe）→ 明确报错且不崩溃；损坏文件 → 报错文案清晰 | ☐ |
| 2.9 | 刷新中断提示 | 转换中刷新页面 → 无报错；重新打开可正常使用（不要求断点续传，但页面不得残留异常状态） | ☐ |
| 2.10 | macOS App 壳层能力矩阵 | 按 pitfall.md 文末「WKWebView 能力对照清单」逐行核对：文件选择 / alert / confirm / **下载** / 编辑快捷键（Cmd+C·V·A）全部 ✅；表中有 ❌ 项时，确认网页侧确实没有对应调用点 | ☐ |
| 2.11 | 首屏无残留加载态 | 页面挂载完成后截图检查：无残留的「正在加载转换引擎…」骨架或转圈（P2-34 曾因此让 60vh 转圈块常驻首屏，而所有命令行断言全绿） | ☐ |

---

## 3. wasm 资源与加载

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 3.1 | ffmpeg-core 部署方式确认 | 同源方案：`public/vendor/ffmpeg-core.{js,wasm}` 构建后位于 dist/vendor/；CDN 方案：coreURL/wasmURL 指向可用 URL 且已配置跨域隔离头（见 3.4）。**首选同源** | ☐ |
| 3.2 | 单线程 core 版本确认 | 确认 @ffmpeg/core 0.12.x 使用的是**单线程版**（无 pthread）→ 则**不需要** COOP/COEP 头。若为多线程版（含 .worker.js），必须配置 COOP/COEP + SharedArrayBuffer 支持 | ☐ |
| 3.3 | MIME 类型 | 浏览器 Network 面板中 ffmpeg-core.wasm 响应头 `Content-Type: application/wasm`；若托管平台默认错误（如 application/octet-stream），按 deploy-guide §2 各平台配置 | ☐ |
| 3.4 | 跨域隔离（仅 CDN 方案） | 若从 CDN 加载 wasm：站点响应头含 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: require-corp`（Safari 尤需）；同源方案此项 N/A | ☐ |
| 3.5 | 加载进度与失败降级 | 首次转换时显示「加载转换引擎…」进度；断网/拦截 CDN 时：自动重试备选地址 → 最终提示 `ERR_ENGINE_LOAD` 用户可读文案，不白屏不崩溃 | ☐ |
| 3.6 | 懒加载时机 | Network 面板确认：ffmpeg-core.wasm **首屏不加载**，仅在用户首次点击「开始转换」后才发起请求 | ☐ |
| 3.7 | 缓存策略 | ffmpeg-core.wasm 响应带 `Cache-Control: public, max-age=31536000, immutable`（或托管平台默认不可变缓存）；二次转换时 Network 显示 `(from disk cache)` / 304 | ☐ |

**验收后补充（生产环境复验）**：3.3/3.7 需在生产域名下用 `curl -I` 复验（见 deploy-guide §6）；3.4 仅 CDN 方案需复验。

---

## 4. 性能

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 4.1 | 首屏加载 | 3G 模拟（DevTools Network: Slow 3G）下 LCP ≤ 4s 或页面骨架可见且可交互；首屏 JS/CSS 总量合理（wasm 31MB 不包含在首屏内） | ☐ |
| 4.2 | 内存大文件处理 | 转换 200~300MB 音视频不崩溃；逼近当前类别上限（桌面 音视频 300MB / 图片 100MB，移动 100MB / 50MB）时按 `ERR_TOO_LARGE` 拦截并在文案里报出**该类别**的数字；OOM 真发生时给 `ERR_FFMPEG_OOM` 而不是裸 `#8`；转换完成/失败后 wasm 堆不持续增长（连续转 3 个文件后重试首个仍成功） | ☐ |
| 4.3 | 串行队列 | 同时提交 5 个文件：同时只有一个 running，其余 waiting；前一个完成后自动启动下一个 | ☐ |
| 4.4 | 进度反馈 | 转码进度条平滑更新（节流 ≥500ms）；大文件有「预计耗时较长」类提示 | ☐ |
| 4.5 | 图片内存 | HEIC 大图（≥4000px）转换后页面无卡死；连续转多张后内存回落（Performance 面板内存曲线不上涨） | ☐ |

---

## 5. SEO

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 5.1 | Title | `index.html` `<title>` 与 content-plan §3.1 一致且 < 60 字 | ☐ |
| 5.2 | Meta Description | `<meta name="description">` 存在、与 content-plan 一致且 < 120 字 | ☐ |
| 5.3 | Keywords（可选） | `<meta name="keywords">` 存在（现代引擎权重低，仅作保留项） | ☐ |
| 5.4 | H1 唯一 | 页面仅 1 个 `<h1>`，内容为「全能格式转换」；H2/H3 层级符合 content-plan §3.2（tab 区、FAQ 均有语义标题） | ☐ |
| 5.5 | Meta viewport | `<meta name="viewport" content="width=device-width, initial-scale=1">` 存在（移动端必须） | ☐ |
| 5.6 | 语义化标签 | 使用 header/nav/main/section/article/footer 等语义标签；无全屏 div 堆砌（div 套 div 无语义元素则 FAIL） | ☐ |
| 5.7 | 结构化数据（可选，推荐） | 页面含 WebApplication JSON-LD（模板见 deploy-guide §5）；用 https://search.google.com/test/rich-results 验证无错误 | ☐ |
| 5.8 | Canonical | `<link rel="canonical">` 存在；验收阶段可为占位（部署后回填真实域名，见验收后补充） | ☐ |
| 5.9 | Open Graph | og:title / og:description / og:type=website / og:url 存在（og:url 部署后回填真实域名） | ☐ |
| 5.10 | robots.txt / sitemap.xml | public/ 下两文件存在且构建后复制到 dist/；部署域名确定后替换 example.com（验收后补充） | ☐ |
| 5.11 | favicon | `public/favicon.svg` 存在且页面 `<link rel="icon">` 生效（无 404） | ☐ |

**验收后补充（部署后执行）**：5.8 og:url / 5.10 域名替换；Google Search Console 提交 sitemap（见 deploy-guide §6）。

---

## 6. 响应式（三档实测）

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 6.1 | 375px（iPhone SE/12 mini 宽度） | 无横向滚动条；拖拽区、文件列表、参数面板不溢出；按钮可点（触控目标 ≥44px）；iOS Safari 通过 `input[type=file]` 点击可选文件。**前三项已由 `e2e-smoke` 步骤 9 自动断言**（320/375/768 三档 `scrollWidth == clientWidth`、四类控件实测 44px、点 label 触发 filechooser）；iOS Safari 真机仍需手测 | ☐ |
| 6.2 | 768px（iPad 竖屏） | 布局无错位；三 tab 可正常切换；拖拽区完整可见（无横向溢出已由步骤 9 覆盖，其余肉眼确认） | ☐ |
| 6.3 | 1440px（桌面） | 内容居中、留白合理；拖拽区居中且足够宽；大屏下无拉伸变形 | ☐ |
| 6.4 | 中间断点抽查 | 1024px、1280px 无布局断裂（可选抽查，出现明显错位即 FAIL） | ☐ |

---

## 7. 无障碍抽查（基础项）

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 7.1 | 键盘可达 | Tab 可依次聚焦：tab 切换、选择文件、开始转换、下载按钮；焦点有可见 outline；回车/空格可触发 | ☐ |
| 7.2 | 对比度 | 正文/按钮文字与背景对比度 ≥ 4.5:1（可用 axe DevTools 或手动抽查关键文案；次要灰字 ≥ 3:1） | ☐ |
| 7.3 | 可读标签 | 拖拽区、进度条、按钮均有 aria-label / 可见文本；进度条含 aria-valuenow | ☐ |
| 7.4 | 错误可感知 | 错误文案非纯色区分（不依赖颜色传达错误），屏幕阅读器可读到（错误信息以文本形式渲染） | ☐ |

---

## 8. 隐私合规

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 8.1 | **零上传验证（核心项）** | DevTools Network 面板：拖入文件并完成一次完整转换（WAV→MP3 + HEIC→JPG），整个过程**无任何** `POST/PUT` 请求发出；仅允许的请求类型为：页面静态资源（GET）、ffmpeg-core.wasm（GET）、可能的 CDN 资源（GET） | ☐ |
| 8.2 | 无第三方追踪 | Network 面板无 Google Analytics / 广告 / 统计脚本请求（页面自身未引入第三方 JS 即 PASS） | ☐ |
| 8.3 | 隐私文案展示 | 页脚固定展示 content-plan §4.1 隐私说明；hero 区有「全程本地处理 · 文件不上传」信任标语 | ☐ |
| 8.4 | 无 Cookie/存储要求 | 站点不写 Cookie、不依赖 localStorage 才能工作（可用则用，缺失不影响转换） | ☐ |
| 8.5 | **GPL 分发决策（阻塞项）** | 链接的 ffmpeg 构建含 libx264/libx265 → 产物按 GPL-2.0-or-later 看待。**公网部署前必须选定**：① 接受 GPL，仓库挂 `LICENSE`（GPL-2.0-or-later）并在页脚/关于处给出**完整前端源码的可访问链接**；或 ② 换用不含 x264/x265 的 LGPL 构建 —— 代价是失去 H.264 编码即失去 mp4 输出（对产品致命，实际等于不可选）。README「许可与合规」已按 ① 的前提改写，但 `LICENSE` 文件与源码公开**尚未落地** | ☐ |

---

## 9. 浏览器兼容（现代版）

| # | 检查项 | 判定标准（PASS 条件） | 状态 |
|---|---|---|---|
| 9.1 | Chrome（最新稳定） | 打开页面 + 音频/视频/图片三类转换各实测 1 次全部成功 | ☐ |
| 9.2 | Safari（最新稳定，macOS + iOS 各 1） | 页面正常渲染；HEIC 转换成功（重点：libheif decode）；音频互转成功；iOS 上通过点击选择文件可用 | ☐ |
| 9.3 | Firefox（最新稳定） | 页面正常渲染；至少 1 类转换成功 | ☐ |
| 9.4 | 降级表现 | 不支持 WebAssembly 的旧浏览器（非现代版）：页面给出明确提示而非白屏（可选，现代版不满足即 N/A） | ☐ |

---

## 10. 汇总

| 区块 | 应检项数 | PASS | FAIL | 备注 |
|---|---|---|---|---|
| 1 构建 | 6 | | | 含 1.6 自动化门禁（npm test） |
| 2 本地冒烟 | 11 | | | 含 2.10 WKWebView 矩阵、2.11 首屏无残留加载态 |
| 3 wasm 资源 | 7 | | | |
| 4 性能 | 5 | | | |
| 5 SEO | 11 | | | |
| 6 响应式 | 4 | | | |
| 7 无障碍 | 4 | | | |
| 8 隐私合规 | 5 | | | |
| 9 浏览器兼容 | 4 | | | |
| **合计** | **57** | | | |

**结论**：☐ 全部 PASS，可进入部署阶段（按 docs/deploy-guide.md 执行）
☐ 存在 FAIL（列出编号与原因，修复后复检对应项）

---

## 附：验收后执行清单（部署阶段，不属于本次验收）

以下项依赖真实部署环境，**用户验收通过后**由部署人按 docs/deploy-guide.md 执行：

> **前置**：先把 §0.5 的 **B1（GPL 决策）/ B2（域名）/ B3（签名，仅当对外分发 App）** 办掉，
> 否则部署后要么违反许可、要么带着占位域名上线（SEO 全废）。B4（持久化）是可选项，不影响上线。

1. 办结 B1：落 `LICENSE` + 源码公开链接（8.5 判 PASS）
2. 办结 B2：确认域名 → `SITE_URL=... npm run build` → `npm run check:deploy` 报 0 处占位
3. 部署到所选静态托管平台（GitHub Pages / Vercel / Cloudflare Pages / Netlify 选一）
4. 绑定域名 + 开启 HTTPS（自动证书）
5. 生产环境复验：`curl -I` 检查 wasm MIME（3.3）、缓存头（3.7）；Network 面板复验零上传（8.1）
6. Google Search Console 提交 sitemap + 请求索引根路径
7. 大文件压缩：确认平台自动 gzip/brotli 生效（curl -H 'Accept-Encoding: br' 观察响应头）
8. 办结 B3（仅当对外分发 macOS App）：Developer ID 签名 + 公证
9. 全文回跑本清单并填 §10 汇总，确认无 FAIL 上线
