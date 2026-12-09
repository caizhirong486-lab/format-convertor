# 全能格式转换

音频 / 视频 / 图片一站式格式转换工具，**全部在浏览器本地完成，文件不上传服务器**。

- 音频：MP3 / WAV / FLAC / M4A / AAC / OGG / OPUS 互转（可调比特率、采样率、声道、音量增益）
- 视频：MP4 / WebM / MKV / MOV 互转 + 提取音频（可调分辨率、帧率、码率、编码器）
- 图片：HEIC / HEIF 输入转 JPEG / PNG / WebP，及常见图片互转（可调质量、尺寸缩放）

---

## 快速开始

```bash
npm install      # 安装依赖（含 @ffmpeg/core、libheif-js）
npm run dev      # 本地开发，打开 http://localhost:5173
npm run build    # 生产构建，产物在 dist/
npm run preview  # 预览构建产物
```

> `npm install` / `build` 会自动执行 `scripts/copy-ffmpeg-core.mjs`，
> 把 `ffmpeg-core.js` + `ffmpeg-core.wasm` 复制到 `public/vendor/`，
> 实现**同源自托管**（不依赖 CDN、离线可用）。

浏览器要求：Chrome / Edge / Firefox / Safari 现代版本（需 WebAssembly + Web Workers）。

---

## 上线状态：**纯网页版已就绪（Vercel 一键部署）**

构建产物 `dist/` 为零后端纯静态文件，已完成全链路自动化验证（单元测试 + 单线程/多线程 e2e 56/58 + 取消/缩放专项全绿）：

- **Vercel 配置就绪**：根目录已提供 `vercel.json`（COOP/COEP 多线程加速、安全头、`/vendor/*` 1 年 `immutable` 缓存、`.wasm` MIME）；`vite.config.ts` 自动识别 `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`（显式 `SITE_URL` 优先）。
- **GPL-2.0 开源合规就绪**：根目录提供 `LICENSE`（GPL-2.0-or-later），页脚提供源码链接。
- 完整验收表见 [docs/prelaunch-checklist.md](docs/prelaunch-checklist.md)，部署步骤见 [docs/deploy-guide.md](docs/deploy-guide.md)。

---

### macOS 桌面应用（local-web app，推荐）

App 装在 **`~/Applications/Format Convertor.app`**（用户目录，不需要管理员权限；
bundle id `app.local-web.formatconvertor`）。

- 双击打开 → 自动在空闲端口（8731~8735）起本地静态服务 → 原生窗口加载内嵌的 `dist`
- 关闭窗口 / 退出 App → 服务立即终止，**不长期占用端口和内存**
- 全部资源内嵌（`Resources/web`，含 ffmpeg wasm 单线程与多线程两套 core），离线可用、不走系统代理

重新打包（改了前端或 Swift 代码后，一条命令）：

```bash
npm run pack:mac          # build → 建 bundle → 生成 icns → 拷 web+server.py → swiftc → ad-hoc 签名
npm run pack:mac -- --skip-build        # 复用现有 dist
npm run pack:mac -- --dest /tmp/x.app   # 装到别处（CI 里验证脚本用）
```

脚本是幂等的，且**不会静默漏步**：`server.py`、`AppIcon.icns`、`web/index.html` 缺任何一个
都会在末尾的输出里标成「缺失」。过去这里是 4 条手工命令（build + rsync + swiftc + cp），
漏掉 `cp server.py` 的症状是 App 起来后白屏。

> 签名口径：脚本只做 **ad-hoc 签名**（`codesign --sign -`），本机自用足够。
> 要分发给别人必须换 Developer ID Application 证书 + `--options runtime` +
> `notarytool submit` + `stapler staple`，完整命令由 `pack:mac` 结束时打印。
> 未公证的 .app 经浏览器下载会被 Gatekeeper 拦成"身份不明的开发者"。

服务自清理机制：App 用管道持有 `standardInput` 写端启动 `server.py --watch-stdin`，
父进程一死内核就关闭写端，服务读到 EOF 立即退出。

| 场景                      | 结果                                                       |
| ------------------------- | ---------------------------------------------------------- |
| App 正常退出              | `stopServer()` 显式 kill（双保险）+ stdin EOF，服务秒退    |
| App 被强制退出（SIGKILL） | 清理代码来不及跑，**stdin EOF 照样带走服务**               |
| App 崩溃                  | 同上                                                       |
| `start.command` 关闭窗口  | 走 SIGHUP / EXIT trap（终端 stdin 不用于信令，避免吞按键） |

零轮询、无临时文件、无 PID 复用风险，也不需要"下次启动时校验并清理遗留进程"。

---

## 目录结构

```
format-convertor/
├── index.html                  # 入口（含 TDK / OG / JSON-LD 占位）
├── vite.config.ts              # 构建配置（base:'./'，wasm 处理）
├── tsconfig.json
├── package.json
├── public/
│   ├── favicon.svg
│   ├── og-image.png
│   ├── robots.txt / sitemap.xml
│   └── vendor/                 # ★ 同源自托管的 ffmpeg-core（带版本号目录，构建时自动拷贝）
│       ├── st-0.12.10/         # 单线程 core（~31MB）
│       └── mt-0.12.6/          # 多线程 core（~31MB，COOP/COEP 启用）
├── scripts/
│   ├── copy-ffmpeg-core.mjs    # 构建前置：拷贝两套 wasm core 到 public/vendor
│   ├── pack-mac.mjs            # npm run pack:mac —— macOS App 一键打包（幂等、缺件即报）
│   └── e2e-smoke.mjs           # 端到端冒烟测试（需本地服务 + Playwright）
├── docs/                       # 团队产出文档
│   ├── site-spec.md            # 站点规格卡（架构 / 接口契约 / 错误码）
│   ├── content-plan.md         # 内容策划书（文案 / SEO）
│   ├── design-spec.md          # 设计规范（配色 / 组件 / 响应式 / 无障碍）
│   ├── prelaunch-checklist.md  # 上线前检查表
│   └── deploy-guide.md         # 部署指南（Vercel / Pages）
└── src/
    ├── main.ts                 # 入口
    ├── App.ts                  # 根组件，装配与调度
    ├── types.ts                # 全站类型（FileItem / TargetOptions / 引擎接口）
    ├── styles.css              # 设计系统（CSS 变量，深浅双主题）
    ├── engines/
    │   ├── ffmpegLoader.ts     # ffmpeg 单实例懒加载（同源优先 + 流式进度 + 超时降级）
    │   ├── ffmpegRunner.ts     # ffmpeg 执行器（MEMFS / 退出码校验 / 线程限幅 / OOM 判定）
    │   ├── audioEngine.ts      # 音频转码
    │   ├── videoEngine.ts      # 视频转码 + 抽音轨
    │   ├── imageEngine.ts      # 图片转换（HEIC 按需解码 + canvas 编码）
    │   ├── formatRegistry.ts   # 格式矩阵 + 参数 Schema（驱动动态参数面板）
    │   ├── taskQueue.ts        # 串行任务队列
    │   └── registry.ts         # 按类别分发引擎
    ├── components/             # NavBar / DropZone / FileList / OptionsPanel /
    │                           # ProgressArea / DownloadArea / Toast / Footer
    └── utils/                  # dom / download(JSZip 打包) / errorCodes
```

---

## 本地转换引擎与健壮性设计

### 1. HEIC / HEIF（苹果高效图片）

**引擎**：`libheif-js`，使用 `libheif-js/wasm-bundle` 子路径 —— **仅在处理 HEIC/HEIF 时动态按需加载**，普通 PNG/JPG/WebP 转换不下载 2MB 解码器。

流程：`HeifDecoder().decode(buffer)` → 取首张图 `get_width()/get_height()`
→ `image.display(imageData, cb)` 得到 RGBA → 写入 canvas → 按目标格式 `toBlob` 编码。

**已知限制**：

- **HEIC 仅作输入**，不提供 HEIC 输出 —— libheif-js 只含解码器，浏览器端无可用 HEIC 编码器
- 多图/动图 HEIF 只取第一张（静图）
- 超大图（>16384 像素边）直接报错，避免内存溢出
- 10-bit / 高色深 HEIC 由 libheif 内部转换，通常可正常解码

### 2. 通用健壮性设计

- **ffmpeg 加载**：`public/vendor/` 同源自托管优先；跨域隔离环境（COOP/COEP）下自动改用多线程 `@ffmpeg/core-mt`（1.8~3.4 倍转码提速），单源超时或异常自动降级同源单线程 core。非隔离环境同源失败时才回退 jsDelivr → unpkg，全失败报 `ERR_ENGINE_LOAD`
- **串行队列**：ffmpeg 是单实例，所有音频/视频任务严格串行（Promise 链），任务有排队中/转换中状态
- **内存管理**：每个任务结束后清理 MEMFS 输入/输出文件；OOM（stderr 含 memory/ENOMEM）单独识别为 `ERR_FFMPEG_OOM` 并重建 worker
- **错误可感知**：错误码表（见 `src/utils/errorCodes.ts`）映射为用户可读中文文案，行内显示 + Toast，附可复制诊断信息便于排查
- **隐私**：文件内容全程不出本机 —— 不 POST、不 PUT、不分片上传，`File` 对象只在页面进程内被读取。
  默认配置下转换期间**零外部请求**（e2e 把「任何非本域的请求」直接判为失败）。
  唯一的例外：非隔离环境下同源 `vendor/` 加载失败时，单线程路径会依次向 jsDelivr → unpkg 请求 ffmpeg 运行时（静态 GET，不含任何用户数据）。跨域隔离（COOP/COEP）环境下仅走同源，零外部请求。

---

## 测试

```bash
# 一条命令跑全部门禁：typecheck + eslint + prettier + 单元测试 + build + e2e 冒烟
npm test

# 只跑单元测试（格式矩阵不变量、core 选源、视频参数、错误码、进度与诊断）
npm run test:unit

# 端到端冒烟（自带临时静态服务，无需手工起 server；需已安装 playwright 浏览器）
npm run build && node scripts/e2e-smoke.mjs

# 同一套 e2e 在 COOP/COEP 跨域隔离下再跑一遍，验证多线程 core 真的被选中并可用
npm run test:mt

# 专项回归
npm run test:cancel     # ffmpeg 真取消
npm run test:resize     # 解码期缩放（含 HEIC 主图/增益图）
```

CI 见 `.github/workflows/ci.yml`。

---

## 部署

构建产物是纯静态文件，`base: './'` 可直接放任意静态托管。
详见 `docs/deploy-guide.md`（Vercel / GitHub Pages 步骤与 wasm 优化）。
根目录提供 `vercel.json`（含 COOP/COEP、安全头与长缓存策略），`vite.config.ts` 自动识别 `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`（显式 `SITE_URL` 优先）。

---

## 许可与合规

- **开源协议**：本项目以 **[GPL-2.0-or-later](LICENSE)** 开源发布。因为链接的 **FFmpeg**（`@ffmpeg/core` / `@ffmpeg/core-mt` 0.12.x）构建包含 **libx264 / libx265**，整个分发产物遵循 GPL-2.0-or-later，站点页脚同步提供公开源码地址。
- **第三方依赖**：FFmpeg（GPL-2.0-or-later）、libheif（LGPL）、JSZip（MIT）、@ffmpeg/ffmpeg 与 @ffmpeg/util（MIT/LGPL）。
