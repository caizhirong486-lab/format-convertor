# Changelog

## 2026-12-10 - 公开网页版移除加密音频解密（仅保留本地分支）

- Goal: 规避公网提供 DRM 技术保护措施解密工具的法律风险（《著作权法》第 49 条），公网公开版仅保留通用开放格式（音频/视频/图片/HEIC）互转；完整本地版本保留在未推送的本机分支 `local-ncm`。
- Changed:
  - 移除 `src/engines/ncmDecrypt.ts`、`src/utils/id3.ts`、对应单元测试与 NCM 测试脚本；
  - 卸载 `crypto-js`、`@types/crypto-js`、`esbuild`（同时消除 Vercel 上 `crypto-js` 废弃警告与重复 `esbuild` 提示，`audioEngine` chunk 体积大幅缩小）；
  - 清理 `audioEngine.ts`、`ffmpegRunner.ts`、`formatRegistry.ts`、`errorCodes.ts`、`App.ts`、`DropZone.ts`、`Footer.ts`、`index.html`、`public/og-image.png`、`README.md` 及部署文档中的相关文案与条目。
- Verified: `npm install` 更新 lockfile；`typecheck` / `lint` / `format:check` / `test:unit` / `build` / ST & MT `e2e-smoke` 全部复验通过。

## 2026-12-10 - 纯网页版（Vercel）上线前优化与真机调试

- Goal: 先清理工作区（提交 2026-12-02 遗留改动），随后完成面向 Vercel 纯网页托管的部署配置、公网加载与性能体验优化、以及真实浏览器视频多线程死锁调试。
- Changed:
  - 工作区提交：先验证 `npm test`（单元 123/123 + e2e 52/52）后以 `ba6fcd7` 提交 2026-12-02 改动。
  - **多线程视频死锁与编码器修复**：
    - `src/engines/ffmpegRunner.ts`：① 多线程 core 下为输入解码和输出编码显式加 `-threads ≤ 4`（按 `floor(cores/2)` 封顶 4）+ `-filter_threads 2`，避免突破 `@ffmpeg/core-mt@0.12.6` 写死的 `PTHREAD_POOL_SIZE=32` 触发 `libx264` 永久死锁；② 检查 `ffmpeg.exec()` 非零退出码（不再把失败产出的损坏文件标为成功）；③ 命中 OOM/`RuntimeError` 后调 `resetFFmpeg()` 重建 worker；④ 修复 `ensureFFmpeg` 成功后 `finally` 提前摘除 `onAbort` 导致执行期真取消监听失效的问题。
    - `src/engines/videoEngine.ts` / `src/engines/formatRegistry.ts` / `src/types.ts`：WebM 默认编码器由在 32-bit wasm 下 720p 即 OOM 崩溃的 `vp9` 改为实测稳定且提速 3.4× 的 `vp8`（`libvpx` + `-deadline realtime -cpu-used 5` + 默认 `2M`），`libopus` 显式加 `-ar 48000`；移除未编入 core 的 `av1`（`Unknown encoder 'libaom-av1'`）与必崩溃的 `vp9`；修复 `audioEngine` / `videoEngine` 把 `loadProgress` 二次乘以 `0.2` 导致加载条被压扁在 `0~4%` 的 bug。
  - **公网加载鲁棒性与首屏性能**：
    - `src/engines/coreSources.ts` + `scripts/copy-ffmpeg-core.mjs`：同源 vendor 目录改为带版本号路径（`vendor/st-0.12.10/`、`vendor/mt-0.12.6/`）并清旧残留，确保 1 年 `immutable` 缓存升级不锁死旧版；隔离模式下在同源 `mt` 后增加同源 `st` 兜底（100% 兼容 COEP、零外部请求）。
    - `src/engines/ffmpegLoader.ts`：31MB `.wasm` 改为流式 `fetch` + `ReadableStream` 汇报真实下载进度（0.02~0.18），接 `AbortController` 支持下载期真取消，单源加 60s 超时自动降级，用完立即 `revokeObjectURL`。
    - `src/engines/registry.ts`：动态 `import()` 失败时从缓存移除，允许公网抖动后重试。
    - `src/engines/imageEngine.ts`：`libheif-js/wasm-bundle`（2.0 MB）改为仅在 `decodeHeic()` 内按需动态加载，`imageEngine` chunk 从 `2,045 kB` 降至 `3.42 kB`（gzip `1.58 kB`）。
  - **Vercel 部署与 Web 体验收口**：
    - 新增 `vercel.json`（COOP/COEP、安全头、`/vendor/*` 1 年 `immutable` + `CORP`、`.wasm` MIME、`index.html` `must-revalidate`）；修正 `docs/deploy-guide.md` 中 Vercel `_headers` 误述与 Cloudflare Pages 25 MiB 限制说明；更新 `public/_headers`。
    - `vite.config.ts`：自动识别 Vercel 注入的 `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL`（显式 `SITE_URL` 仍优先）。
    - 生成 `1200×630` PNG 社交分享图 `public/og-image.png`，更新 `index.html` 的 `og:image` 与 `twitter:card=summary_large_image`。
    - `src/App.ts`：支持 `?tab=audio|video|image` URL 直达；`downloadAll` / `downloadSelected` 与当前 tab 统计口径对齐。
    - `src/components/FileList.ts`：修复 `aria-valuenow`/`aria-valuetext` 错挂在 `.progress-bar` 而非 `role="progressbar"` 外壳的 bug。
    - `src/components/Footer.ts`：格式数改为读取 `totalFormatCount()`（与 Hero 一致，不再硬编码 `30+`）；`src/components/OptionsPanel.ts` 修复 `warning-strip` 条件恒假 bug。
    - `scripts/e2e-smoke.mjs` + `scripts/fixtures/tiny-sample.mp4`（3KB）：补真实 MP4→MP4、MP4→WebM、非 HEIC 不拉 `libheif`、`?tab=image` 四条回归断言。
- Tried:
  - 2s 720p H.264 实测基准（Chromium）：ST `815ms`；MT 默认无线程上限 **15s 死锁超时**；MT `-threads 4` **`456ms`（1.8× 提速）**；ST VP8 `2421ms` vs MT VP8 `-threads 4` **`711ms`（3.4× 提速）**；ST/MT VP9 均在 720p 报 `Out of memory` / `memory access out of bounds`；AV1 报 `Unknown encoder 'libaom-av1'`。
- Verified:
  - `npm run typecheck` / `npm run lint` / `npm run format:check` 全绿；
  - `npm run test:unit`：**11 文件 125/125 PASS**（含 `@ffmpeg/core` 版本号一致性与 WebM 参数单测）；
  - `e2e-smoke.mjs`（ST）：**56/56 PASS**；`e2e-smoke.mjs --mt`（MT + COOP/COEP）：**58/58 PASS**；
  - `cancel-ffmpeg.e2e.mjs`：**5/5 PASS**；`image-resize.e2e.mjs`（含真实 4032×3024 HEIC）：**5/5 PASS**；`ncm-flac-cover.e2e.mjs`（含真实 NCM→FLAC）：**10/10 PASS**；
  - `VERCEL_PROJECT_PRODUCTION_URL=format-convertor.vercel.app npm run build && npm run check:deploy`：0 占位残留 PASS。
  - 脱敏与开源合规（方案 A）：移除所有脚本与文档中的本机绝对路径与 `__pycache__/*.pyc`（已加入 `.gitignore`）；补根目录 GPL-2.0 `LICENSE`、`package.json` `license` 字段、页脚开源源码链接与 README 公开 Web 版说明；重整为干净初始提交。
- Follow-up:
  - 推送到公开 GitHub 仓库后在 Vercel 导入部署（`vercel.json` 与 `VERCEL_PROJECT_PRODUCTION_URL` 已全自动适配）。

## 2026-12-02 - 规格与代码对齐，并量了一次真实 1080p

- Goal: 把 site-spec 里和实现分叉的段落改回来；用一段真实 1080p 量单线程与多线程转码耗时。
- Changed:
  - `docs/site-spec.md`：NCM 改回魔数 `CTENFDAM`、4 字节 keyLen、周期 256 的密钥流（不再写标准 RC4 / `NCME`）；GIF 只作输入；视频帧率/码率默认 0；去掉不存在的 `FileInput.ts`；core 选择改成「隔离走同源 mt，否则单线程再 CDN」。
  - `docs/audit-report.md` 文首标明这是 2026-10-17 的历史快照。
  - `src/engines/videoEngine.ts`：转码参数补上 `-f`。MEMFS 输出名是没有扩展名的 `output`，缺复用器时 ffmpeg 立刻报 `Unable to find a suitable output format for 'output'`。mkv 的复用器名是 `matroska`。`videoEngine.test.ts` 锁住这四条。
- Tried: 多线程在 Chromium（headless shell 与 Chrome for Testing）里都过不了加载。页面 `crossOriginIsolated` 为真，`vendor/mt` 的 js / worker / wasm 都是 200，worker.js 被请求几十次，徽标停在「加载转换引擎…」。换项目自己的 `server.py` 也一样。60 秒与更早一次 3 分钟都没有进入转码。
- Verified:
  - 素材：本地实拍 1080p MOV 样本（HEVC，带 -90° 旋转）。截 8.0 秒，转成 H.264 High + AAC，像素 1080×1920、30fps、240 帧、约 6.3MB，放在 `/tmp`，不进仓库。
  - 单线程（普通页面，同源 `vendor/ffmpeg-core`，默认 MP4 / auto → libx264 veryfast / 原始分辨率）：加载 1.1s，转码 27.1s，整段 28.1s。约 8.9 帧/秒，大约比实时慢 3.4 倍。按同样密度外推，1 分钟这种 1080p 大约要 3.4 分钟转码。
  - `vitest run src/engines/videoEngine.test.ts` 2/2；`npm run build` 通过；eslint 这两个文件无问题。没有重跑完整 `npm test`。
- Follow-up: 多线程没有耗时数字。macOS App 会加 COOP/COEP，因此会选 mt；这次没有在 WKWebView 里复测。

## 2026-10-18 - 阶段 10b：新产物装进本机 App + 请求日志回归

- Goal: 用户要求先把本地做好 —— 把阶段 1–11 的全部改动同步进 `~/Applications/Format Convertor.app`，并在真机里验证。
- Changed:
  - 旧 bundle（35MB，只有一套 core）改名为 `Format Convertor.app.bak-20261018` 保留，未删除；`npm run pack:mac` 装入新产物（66MB，单线程 + 多线程两套 core 齐全）。
  - `scripts/server.py`：`log_message` 从 `pass` 改为输出一行标准请求日志。**这是本仓库 pitfall 里那条老坑的复发** —— 静音之后，"WKWebView 到底有没有取到页面"在现场日志里一行都看不出来。AppShell 每次启动会截断日志文件，量有界。
- Verified（全部在真实 App 上，不是合成环境）:
  - 静态：`plutil -lint` OK、`codesign --verify --deep --strict` valid、`file` 确认 arm64、`diff -rq dist <bundle>/Contents/Resources/web` **零差异**、`vendor/mt/ffmpeg-core.worker.js` 在位。
  - 生命周期：`kill -9` App → 服务 0.5s 内自行退出、端口释放、日志出现 `[FC] 父进程已退出（stdin EOF），服务退出`（阶段 5 的机制在真机复验）；AppleEvent 正常退出同样停止服务。
  - 渲染：请求日志里出现 `GET /`、`GET /assets/index-*.js`、`GET /assets/index-*.css` 全 200 —— 证明 WKWebView 真的加载了新构建，而不是"进程活着但白屏"。
  - 跨域隔离：`Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp` 在响应头里，`/vendor/mt/ffmpeg-core.wasm` 以 `application/wasm` 200 返回（32.6MB）→ App 内会走多线程 core。
  - 端口：重启后按设计从 8731 换到 8732（`findFreePort` 扫 8731–8735），服务与 App 均健康。
- 未做：App 内的原生对话框（NSOpenPanel 选文件、NSSavePanel 存下载）与一次真实转换的 GUI 操作 —— 需要驱动本机界面，说一声我就跑。

## 2026-10-18 - 阶段 11：审计报告逐条复核 + 性能预期对外交代（§5.2）

- Goal: 不靠 changelog 的自述，把审计 §3 / §4 / §5 每一条**对着代码重验一遍**，确认是真关闭而不是被声称关闭；补上复核中唯一发现的缺口。
- 复核结论（逐条给证据）:
  - §3.2 WKWebView 能力矩阵 → pitfall 里那张 ✅/❌ 表已存在，checklist 2.10 是它的验收位；下载（P0-4）与 Edit 菜单（P2-20）已实现。
  - §3.4 ①「OOM 正则识别其实没实现」→ `ffmpegRunner.ts` 现在是**异常 message + 本任务累积的 ffmpeg 日志尾部**一起匹配 `OOM_RE`，并落 `ERR_FFMPEG_OOM`；②按类别上限 → 阶段 7。
  - §3.5 代理拦截 → `start.command` 走独立 Chrome profile（`CHROME_PROFILE`），不再依赖"Chrome 没在运行"这个不成立的前提。
  - §3.8 `resultFrom` → 已收敛成 `utils/result.ts` 单份，且**直接把 Uint8Array 交给 Blob**（注释写明自行取 `.buffer` 会丢 byteOffset）；全仓 `grep "\.buffer"` 只剩 ncmDecrypt 里一处刻意拷贝。
  - §4.2 / §4.3 / §4.4 → 三份副本已收敛（上限、默认值、格式矩阵），死代码与逐字重复在阶段 1–3、6、9 清完，本轮逐条读码确认无残留。
  - §4.5 类型逃逸 → 阶段 9 归零。
  - §5.1 验证盲区 → CI + vitest + 黄金值 + 合成样本（阶段 2）。§5.3 → 阶段 7。§5.5 → 阶段 8。§5.7 → 阶段 8（决策仍归用户，已挂 checklist 8.5 阻塞项）。§5.9 → ESLint/Prettier/vitest/CI/`npm test`/`esbuild` 显式依赖，全部到位。
  - §5.4「无中断 + 无持久化」→ 真取消与行内取消、`beforeunload` 拦截已做；**持久化是记录在案的非目标**（site-spec:53「不持久化队列，不做断点续传——本地工具，明示提示」），且它与页脚「不存储任何文件内容」的声明直接冲突，不该由技术侧悄悄推翻。
  - §5.6 部署阻断项 → `npm run check:deploy` 现在会明确报「发现 9 处 example.com 占位」并给出 `SITE_URL=... npm run build` 的解法，且这一条在 CI 里；占位本身是**部署输入**（域名未定），不是代码缺陷。
  - §5.8 macOS 分发链路 → pack:mac（阶段 10）、无绝对路径（`grep /Users/` 零命中）、签名边界写清；**实际签名/公证未做**，需要用户的 Developer ID 证书。
- Changed（复核发现的唯一缺口，§5.2）: 性能天花板此前只有"任务级"提示（≥50MB 视频入队预提示 + 转换中 ETA），**没有一句长期可见的交代**。新增 FAQ 第 7 条「转换要多久？」：说清 wasm 视频转码慢于本机软件、1080p 要几分钟、刷新会中断、建议先试小文件。content-plan §3.4 是文案源，Footer 逐字镜像（确认没有第三份 JSON-LD FAQ 需要同步）。
- Verified: `npm test` 全绿（typecheck / eslint / prettier / 单元 **121/121** / e2e **52/52**）；上述每条结论都附可复跑命令（`grep` / `npm run check:deploy` / 读码行号），不依赖 changelog 的自述。

## 2026-10-18 - 阶段 10：`npm run pack:mac` 固化 + App 路径口径统一 + 签名边界（审计 §4）

- Goal: 把 README 里 4 条手工打包命令变成一条幂等脚本，并修掉「三处 App 路径不一致」——其中 README 写的 `/Applications/Format Convertor.app` **根本不存在**，照抄命令会 rsync 进一个不存在的 bundle。
- Changed:
  - 新增 `scripts/pack-mac.mjs`（`npm run pack:mac`）：build → 建 bundle → `sips`+`iconutil` 生成 `AppIcon.icns` → `rsync dist → Resources/web` → 拷 `server.py` → `swiftc`（按 `process.arch` 选 `arm64`/`x86_64` target）→ **ad-hoc 签名**。支持 `--skip-build` 与 `--dest`。末尾输出**缺件自检**（web/index.html、server.py、icns 任一缺失都标出来）—— 过去漏 `cp server.py` 的症状是 App 起来白屏，现在不会静默。
  - 路径单一来源：默认 `~/Applications/Format Convertor.app`（磁盘上真实存在的那个，bundle id `app.local-web.formatconvertor`，用户目录不需要管理员权限）。README 三处旧口径（`/Applications/...`）全部改掉，并写明签名边界。
  - `.gitignore` 加 `.pack-mac-icon.iconset/`（脚本自己会删，崩溃时不留垃圾在工作区）。
  - 签名/公证：脚本只做 `codesign --sign -`（本机自用足够），并在结束时打印分发所需的三步 —— Developer ID + `--options runtime`（Hardened Runtime 是公证前置）、`notarytool submit`、`stapler staple`，以及"未公证的 .app 被 Gatekeeper 拦成身份不明开发者"这句话。**不代跑**：那需要开发证书与 App 专用密码，属于用户账号与商业决策。
- Root cause: 打包这类"只有作者本机跑过"的流程，最容易同时烂掉文档和产物 —— 4 条命令里第 3 条的目标路径写错，意味着 README 的说明从来没被完整执行过。固化成脚本顺带把口径钉死在一处。
- Verified:
  - **对着临时目标跑，没有覆盖用户已有的 App**：`npm run pack:mac -- --skip-build --dest /tmp/fc-pack-test.app` 两次（第二次验幂等），产物 `plutil -lint` OK、`codesign --verify --deep --strict` 报 valid + satisfies DR、`file` 确认 arm64 Mach-O、bundle 66MB、`Resources/web/index.html` 就位。临时产物与中间 iconset 目录已删除。
  - 过程中真发现一个 bug 并修掉：`iconutil -c iconset` 是**反向**操作（icns → iconset），正向要 `-c icns` —— 第一次跑就硬失败，不是靠读代码猜出来的。
  - 前端与测试链路未受影响（本阶段没碰 src/）；`prettier --check` 通过。
  - **未做**：没有把新产物安装到 `~/Applications`（那是覆盖用户机器上正在用的 App，需要点头）；App 内的真机生命周期（stdin EOF）在阶段 5 已用 SIGKILL 实测过，但**没有**在重新打包后的 App 里再走一遍。

## 2026-10-18 - 阶段 9：类型逃逸清零 + P2-10 流式打包的边界（审计 §4.4 / §4.5）

- Goal: 把 `as unknown as` / `as readonly string[]` 清零，并给 P2-10（zip 流式）一个**有理由的结论**而不是一条沉默。
- Changed（§4.5，6 处 `as unknown as` + 8 处 `as readonly string[]` → 全 0）:
  - `engines/registry.ts`：三处 `import('./xEngine') as unknown as Promise<Engine>` **本来就是多余的** —— 每个引擎模块只导出 `convert`，模块命名空间对象结构上就满足 `Engine`。删断言后 `tsc` 依旧通过，并留注释说明"将来加别的导出也照样只要求 convert"。
  - `types.ts`：`Audio/Video/ImageTargetOptions` 从 `interface` 改为 **type 别名**。这是 OptionsPanel 那 3 处断言的真正根因 —— interface 不带隐式索引签名，`Record<string, unknown>` 赋值必然要断言；type 别名带。改完 OptionsPanel 只需一个 `bag()` 出口，且**出口内部零断言**。
  - `utils/dom.ts`：`h()` 里 `on*` + function 的分支是**死代码** —— attrs 的类型里根本没有函数，全站 32 处事件一律 `addEventListener`。删掉它，src 里最后一个 `as unknown as` 随之消失。
  - `formatRegistry.ts`：新增 `hasExt(list: readonly string[], ext)`，替掉 4 处 `(X as readonly string[]).includes(ext)`；`DropZone` 新增 `acceptAttr(exts)` 替掉 2 处 `.map()` 前的断言。窄联合元组的 `includes` 只接受那几个字面量，过去是靠断言放弃检查。
- Changed（§4.4 逐条复核）: `resultFrom()` 已抽到 `utils/result.ts`（audio/video 共用）；`DownloadArea` 相邻重复行、`FileList` 的 `'移除' : '移除'` 三元、`slot`/`old` 同值、两个 `@media (max-width:639px)` 块、`imageEngine` HEIC 与普通图双路径编码 —— 读代码确认**均已在阶段 1–3 与 P3 批次落地，无残留**；`-f adts` 只出现在音频目标格式一处，视频侧的 `aac` 由容器决定，P2-3 的分歧不存在了。
- Changed（P2-10）: `downloadZip` 加 `streamFiles: true`（每文件不再整块缓冲，峰值从「全部产物 ×2」降到「最大产物 + 累计包」），并把**为什么不做端到端流式**写进代码注释与 site-spec §6.4：边生成边写盘需要文件写入汇，只有 Chromium 系有 `showSaveFilePicker`，而本产品主形态（macOS App 的 WKWebView、iOS Safari）没有，且该分支在 headless e2e 里无法覆盖 —— 与其上线一条一半用户走得到、另一半从未执行过的代码，不如把边界写清楚。
- Root cause: 审计说"每一处断言都对应一个真实缺陷"，实测下来是三类：**多余的**（registry，照抄来的）、**指向设计的**（OptionsPanel，interface vs type）、**掩盖死代码的**（dom.ts 的 `on*` 分支）。逐个"改写断言"只会得到第三种好看，问"它在保护什么"才能一次删对。
- Verified: `npm test` 全绿（typecheck / eslint 0 问题 / prettier / 单元 **121/121** / e2e **52/52**）；`grep -rn "as unknown as|as any|as readonly string[]" src/`（排除测试与注释）**无匹配**；断言删除后 `tsc --noEmit` 单独复跑通过。

## 2026-10-18 - 阶段 8：对外声明按真实能力收敛（审计 §5.5 隐私 / §5.7 许可 + 三处过期文档）

- Goal: 把"看起来比实际更强"的对外说法改成**可验证且有边界**的说法；顺手清掉三份已经和代码脱节的文档描述。
- Changed:
  - **隐私（§5.5）**：README 原来写「全流程无任何网络上传，可验证转换期间零外部请求」—— 前一半永远成立（不 POST、不 PUT、不分片上传，`File` 只在页面进程内读），后一半不成立：单线程路径在同源 `vendor/` 失败时会向 jsDelivr → unpkg 请求运行时。改为写明这条唯一例外及其性质（一次静态 GET，不含用户文件、文件名、表单数据），并说明**跨域隔离（COOP/COEP）下走同源 `vendor/mt/`，一个外部请求都不会有**。同时写明这个口径是被 e2e 守住的：任何非 127.0.0.1 的请求直接判失败（P2-22 修的就是"只看 requestfailed，成功上传反而算通过"）。
  - **许可（§5.7）**：删掉与 GPL 直接矛盾的「本项目代码可自由使用」，改为陈述约束：链接的 ffmpeg 构建含 libx264/libx265 → 产物按 GPL-2.0-or-later 看待 → **一旦公网分发，前端源码需以 GPL 兼容许可一并提供**。同时写明"换成 LGPL 构建"这条路对本产品等于不可选（失去 H.264 即失去 mp4 输出）。`LICENSE` 文件与源码公开链接**仍未落地**，因为那是商业决策，不是技术活。
  - `docs/prelaunch-checklist.md` 新增 **8.5 GPL 分发决策（阻塞项）**，汇总与合计随之从 56 → 57；README 里"53 项"的过期计数一并纠正（用脚本数过真实行数：6+11+7+5+11+4+4+5+4 = 57，与汇总表逐格相符）。
  - `README.md`：`CORE_URLS`（阶段 4 已删）→ 指向 `src/engines/coreSources.ts` 的选源规则。
  - `docs/design-spec.md` §8 动效表：进度条"引擎加载 stripes 1s 无限"→ 改为「0–20% 加载区间 + 文案」（条纹动画随 P2-33 删除，规范没跟上）。
  - `docs/site-spec.md` §8.1：删掉不存在的 `parentOf(code)` 函数说法，改为"映射只作为 `errorCodes.ts` 行注释里的文档口径存在，没有消费点就不先造空壳"。
- Root cause: 这三处（零外部请求 / 代码可自由使用 / parentOf）都不是笔误，而是**声明跑到了实现前面**：写的时候按"应该如此"落笔，实现做了取舍后没人回来改句子。这类失真比 bug 更危险，因为它是用户与合作方据以决策的依据。
- Verified: `prettier --check README.md docs/*.md` 通过；`vitest run` 121/121 未受影响（纯文档批次）；检查表条数用脚本核对（57 行，逐区块与汇总表一致）；README 隐私段所依赖的"任何外部请求即失败"断言在阶段 7 的 e2e 52/52 里实际跑过。

## 2026-10-18 - 阶段 7：按类别的真实大小上限 + 两处静默失真（P2-28 / §5.3 / §2.14）

- Goal: 把「大小上限」从一个写下来好看的 500MB 变成**按类别、按设备实时计算**的真实数字，并清掉同一批「代码与对外说法不一致」的口径问题。
- Changed:
  - `formatRegistry`：`MAX_FILE_SIZE`/`MAX_FILE_SIZE_MOBILE` → `MAX_FILE_SIZE_BY_CATEGORY`（桌面 音视频 300MB / 图片 100MB，窄屏 100MB / 50MB），依据写在注释里：MEMFS 同时驻留输入+输出，`arrayBuffer()`/`readFile()` 各再拷一份 → 峰值 ≈ 4× 输入；图片另有字节看不见的约束（RGBA = 宽×高×4，48MP ≈ 430MB）。拆出纯函数 `maxFileSizeFor(category, narrow)`，`maxFileSize(category)` 只负责读环境（同 `pickCoreSources` 的拆法，六种组合才测得到）。
  - `DropZone`：上限文案改为每次实时算 + 切 tab 刷新 + 监听 `matchMedia(NARROW_QUERY)` 跨断点刷新；拒收判定按 `currentCategory` 取上限。此前是**渲染时读一次**，切到图片 tab 仍写着音视频的上限。
  - `App.onRejected`：`ERR_TOO_LARGE` 的 `{detail}` 按 `activeTab` 传入，报的是该类别的真实上限。
  - `Footer` FAQ 不再自带数字，按 `MAX_FILE_SIZE_BY_CATEGORY` 拼出「音频 300MB、视频 300MB、图片 100MB」，杜绝 FAQ 与代码再次分叉。
  - `OptionField.sentinel` + `rangeLabel`：视频码率 range 停在 0 时右侧显示「交给编码器默认」，不再显示 `0Mbps`（读起来像编码器坏了）；顺手把 range 的两个 `input` 监听合成一个（填充色/读数/状态三件事同源）。
  - `canPassthrough`（新导出）：NCM 同格式直通原本对 FLAC 也生效，导致 **NCM→FLAC 静默丢掉曲名/艺术家/专辑与封面**（MP3 有轻量 ID3 写入器所以没这问题）。现在 FLAC 只要有元数据可写就走转码。
  - 文档：content-plan §2.4/§2.8/FAQ 6、design-spec §6、site-spec §6.1/§6.3/§6.5、prelaunch-checklist 4.2 全部改为按类别的数字；site-spec 参数表里 `fps`/`bitrateMbps` 的「默认 30 / 2」纠正为代码真实的 0 / 0（旧值会让人以为默认就在降帧率降码率）；`>100MB 才分块读`纠正为「NCM 主体始终按 4MB 分块」。
- Root cause: 这三处（500MB、0Mbps、FLAC 直通）共同点是**没有任何一层会发现它失真** —— 上限是文案与代码各写一份，哨兵值只在 tooltip 里解释、读数区不解释，直通丢元数据不报错也不提示。所以修法都是"把数字收敛到一处 + 让展示层从同一处取值"，而不是再补一句说明。
- Verified:
  - `npm test` 全绿：单元 **121/121**（新增 11 条：六种类别×设备组合、窄屏不高于桌面、图片不高于音视频、哨兵读数、`canPassthrough` 三种路由）、e2e **52/52**（新增 2 条：音频 tab 文案含 300 MB、切到图片 tab 变 100 MB）。
  - `npm run test:ncm-flac` 10/10（真实 NCM→FLAC 仍带 PICTURE 与 VORBIS_COMMENT，确认转码路径没被改坏）。**注意**：该样本是「NCM 内含 MP3 → 目标 FLAC」，走的一直是转码路径；本次改的是「NCM 内含 FLAC → 目标 FLAC」，这一格只有 `canPassthrough` 单测覆盖，没有真实样本端到端验证。
  - `tsc --noEmit`、`eslint src`（0 error 0 warning）、`prettier --check .` 通过。

## 2026-10-18 - 阶段 6：删死 CSS + 移动端 44px 触摸目标（P2-33 / 审计 §2.13）

- Goal: 用户拍板「删死 CSS + 只补 44px 触摸目标」——不做固定底栏、不做平板档图标化按钮。但只删不防等于下轮再长回来，所以这一阶段的交付物是「删掉 + 一个防回归门禁」。
- Changed:
  - `src/styles.css` 删除只写进 CSS、TS 从未用过的：`.mobile-bar`（3 处）、`.dropzone.is-hover`（2 处）、`.progress-bar.is-loading` + `@keyframes stripe`（这条动画只有它用）、`.text-btn.warn`、`.dropzone input[type='file']`（input 早已是 label 的**兄弟**节点，选择器永远不匹配）、以及为那条不存在的底栏预留的 `.download-area { padding-bottom: calc(--sp-8 + 60px) }`。
  - `.sr-only` **不删，改为落地**：`DropZone.ts` 隐藏 input 从 `style.display='none'` 换成 `class:'sr-only'`（`display:none` 会把 input 从无障碍树整个摘掉）。`tabindex="-1"` 保留并写明理由：Tab 停靠点只有 label 一个，否则焦点停在一个 1px 元素上、没有可见焦点环。图标颜色改由 `.dropzone > svg` 元素选择器承担，不新增类。
  - 移动端 44px：`.btn/.btn-lg/.tab/.control` → 44px 高；`.text-btn` → `min-height:44px`；checkbox/toggle 的 `<label>` 撑满整行（`flex:1` + 44px，点文字即点控件）；range 直接把 input 提到 44px（轨道与 thumb 仍居中，截图肉眼确认）；toggle 视觉尺寸不变，用 `::after { inset: -12px -6px }` 扩点击区。
  - `src/stylesGuard.test.ts`（新增）：解析 styles.css 的全部 class 选择器（逐层剥声明块，`@media` 外壳也能处理），逐个在 `src/**/*.ts`（排除测试）+ `index.html` 里找引用，缺失即失败。
  - `videoEngine.buildScaleFilter`：删掉永远走不到的 `typeof res === 'object'` 分支，并把 `VideoTargetOptions.resolution` 收窄为 `VideoResolution = 'original'|'720p'|'1080p'|'4k'` —— 旧类型既漏了下拉真正给出的 '720p'/'1080p'/'4k'，又多了 UI 无法产生的对象分支；`RESOLUTION_PRESETS` 改为 `Record<Exclude<VideoResolution,'original'>, number>`，档位漏配会直接编译失败。
  - `e2e-smoke.mjs` 步骤 9（375px，5 条新断言）：input 用 sr-only 且非 `display:none`、点 label 仍触发 `filechooser`、四类控件实测高度 ≥44、toggle 上方 8px 也能点中（验证 `::after` 生效）、320/375/768 三档无横向溢出。
  - **顺带抓到一个真 bug**：新的溢出断言立刻红了 —— `.footer-formats` 里格式徽标之间没有空白文本节点，行内排版找不到断行点，375px 下 `scrollWidth=578`。改为 `display:flex; flex-wrap:wrap; gap`（间距不再用 `.fmt` 的 `margin-right`）。
  - 文档：design-spec §5.2（hover 图标不变色）、§5.3（stripes 描述改为「0–20% 加载区间」）、§6（底栏与平板图标化用删除线标注「不做」及理由）、§7.1、§7.2（sr-only + tabindex 决策）、自检清单；site-spec 的 `resolution` 类型与参数表；prelaunch-checklist 6.1/6.2 标注哪些子项已转自动断言。
  - devDeps 新增 `@types/node`，tsconfig `types` 加 `"node"`（守卫测试要读文件）。
- Root cause: P2-33 的根因不是"多写了几个类"，而是**没有任何机制会发现 CSS 与 TS 漂移** —— design-spec 写得很细，实现漏了也没人回头改文档。溢出同理：桌面 1440px 永远测不出窄屏问题，所以补的是窄屏断言而不是"下次记得看"。
- Verified:
  - `npm test` 全绿：单元 **110/110**（含新守卫 1 条）、e2e **50/50**（含移动端 5 条）；`tsc --noEmit`、`eslint src`、`prettier --check .` 通过。
  - 守卫测试不是空跑：先在改动前的 `styles.css` 上跑出 8 个死类（`mobile-bar` / `is-loading` / `warn` / `status-*` / `toast--*`），删完并补上前缀白名单后才转绿；另用独立 `node -e` 复核 token 数 105、unused 0。
  - 375px 截图肉眼确认：range 轨道与 thumb 居中、toggle 视觉未变、文件行与批量栏不换行错位。
  - **未做**：iOS Safari / Android 真机触摸实测（6.1 剩余部分），以及 `.mobile-bar` 若将来要做需要的设计决策。

## 2026-10-18 - 阶段 5：stdin EOF 替掉三重看门狗（§3.1 方案 A）

- Goal: 用户拍板只做方案 A。原来的「App PID 探测 + ppid 变 1 + 心跳文件超时」三重兜底，本质是在补偿"没用对机制"，代价是后台线程、`beginActivity` 防 App Nap、PID 文件、下次启动时校验进程身份再 SIGKILL 一整套。
- Changed:
  - `scripts/server.py`：`watchdog()` → `stdin_watch()`（阻塞读 stdin，EOF 即 `os._exit(0)`），新增 `--watch-stdin` 开关；位置参数解析改为忽略 flag。**净删 60 行里的 40 行**。
  - `scripts/AppShell.swift`：起服务时 `proc.standardInput = Pipe()` 并**用属性持有写端**（`serverStdin`，释放它等于提前杀服务）；删除 `heartbeatFile()` / `startHeartbeat()` / `pidFile()` / `processArguments(for:)` / `cleanupStaleServer()` / `ServerProcessRecord`；`stopServer()` 改为先关写端再 terminate/SIGKILL。**473 行 → 377 行**。
  - `start.command`：去掉心跳文件与多余位置参数。**不传 `--watch-stdin`** —— 这里的 stdin 是终端，让服务去读会吞掉用户按键；它已有 SIGHUP + EXIT trap 兜底。
  - 文档：pitfall「local-app 关闭后服务残留」改写为 stdin 方案并保留"走过的弯路"清单（terminate 兜底 / ppid 检测 / 心跳轮询各自为什么不行）；README 自清理表同步。
- Root cause: 检测父进程死亡在 Unix 上有现成且**内核保证**的机制（管道 EOF），它在 SIGKILL 和崩溃下同样成立；轮询 PID 是在用户态重新发明这件事，且必须搭配"下次启动时清理"，而那又引入 PID 复用误杀的新风险（P2-18 当初就是为它打的补丁）。
- Verified:
  - `python3 -m py_compile scripts/server.py` 通过；`swiftc -typecheck scripts/AppShell.swift` 退出码 0。
  - **SIGKILL 实测**：用一个 Python 父进程以 `stdin=PIPE` 起服务 → `curl` 确认 HTTP 200 → `kill -9` 父进程 → 服务在 0.5~3s 内自行退出，`curl` 变 000，日志出现 `[FC] 父进程已退出（stdin EOF），服务退出`。
  - `npm test` 全绿（单元 109/109、e2e 45/45），确认前端与构建链路未受影响。
  - **未做**：没有重新编译并安装 `.app`（README 的打包是 4 条手工命令，且会写到 `/Applications`），所以 App 内的真机生命周期留待 `pack:mac` 固化后一并验证。

## 2026-10-18 - 阶段 4：多线程 ffmpeg（§2.3，本地与网页两端）

- Goal: 用户拍板「两端都做」。wasm 单线程 x264 慢于实时数十倍是修复 P0 之后留存率的最大杀手（审计 §5.2），多线程是本项目单点回报最大的性能改动。
- Changed:
  - 依赖：新增 `@ffmpeg/core-mt@0.12.6`（放 dependencies，与 `@ffmpeg/core` 一致，prebuild 要用）。
  - `scripts/copy-ffmpeg-core.mjs`：改成按表拷贝两套 core —— `@ffmpeg/core` → `public/vendor/`，`@ffmpeg/core-mt`（含 `ffmpeg-core.worker.js`）→ `public/vendor/mt/`。任一缺件仍然硬失败。**代价：`dist/vendor` 31MB → 62MB。**
  - 新增 `src/engines/coreSources.ts`：`pickCoreSources(env)` 纯函数负责选 core。跨域隔离（`crossOriginIsolated && SharedArrayBuffer`）→ 只给**同源 mt**；否则「同源 st → jsDelivr → unpkg」。
  - **关键约束**：COEP `require-corp` 之下，没有 CORP 头的跨域子资源会被浏览器直接拦掉 —— 也就是说**启用隔离等于失去 CDN 回退能力**。所以隔离分支不给任何公网源，失败时错误 detail 明确写「检查 vendor/mt」，而不是让用户对着一条 worker 错误猜。这一条同时让 §5.5 的隐私承诺在隔离路径上变成真的。
  - 注入隔离头：`scripts/server.py` 的 `CachedHandler.send_response`（本地 App 与 `start.command` 两条路径都走它，一处生效两处）；新增 `public/_headers`（Vercel / Cloudflare Pages / Netlify 通用，含原有缓存策略）。
  - deploy-guide：方案表与两处「仅 CDN 方案 B 才需要 COOP/COEP」的旧结论改写为「加=多线程，不加=自动回退单线程，功能不坏」，并写明副作用（外站无法 iframe 嵌入）。
  - 验证：`e2e-smoke.mjs --mt` 让临时服务带上 COOP/COEP，另加两条断言（`crossOriginIsolated` 为真、请求里确实出现 `/vendor/mt/ffmpeg-core*`）；CI 在常规 `npm test` 之后**再跑一遍隔离版 e2e**。
- Root cause: 能力判定如果留在 `ffmpegLoader` 里就测不到 —— 浏览器 e2e 只能覆盖它实际运行的那一侧。所以把 `pickCoreSources` 拆成独立纯模块，6 条单测覆盖「只有 SAB / 只有隔离头 / 两者都有 / 子路径部署 / URL 必须绝对」这些在单一运行环境下永远碰不到的组合。
- Verified: `npm test` 全绿（**单元 109/109**、e2e **45/45** 单线程路径）；`npm run test:mt` 全绿（e2e **47/47**，含两条 MT 证据）；`du -sh dist/vendor` = 62M（两套 core 均在产物内）。
- 说明: MT 的**提速倍数没有测**——e2e 用的是合成小样本（0.4s 音频 / 伪 MP4），转码耗时被引擎加载主导，量不出有意义的数字。要真实评估需要一段 1080p 视频，建议下一步用 `~/Downloads` 里的样本手动对比一次。

## 2026-10-18 - 阶段 3B：长任务的四道保护（§2.1 / §2.2 / §2.9 / §2.11）

- Goal: 审计 §5.4 的判断——「无中断 + 无持久化 = 任何误操作的代价都是从零再来」。本轮补齐取消、耗时预期、文件夹批量、刷新拦截四项。
- Changed:
  - **§2.1 行内独立「取消」**：`FileList` 在 pending/running 行加「取消」按钮，语义与「移除」分开（取消只中止任务、行留在列表给出诚实的「已取消」状态；移除才请出列表）。「已取消」行同时给出「重新转换」，`retryFile` 相应放开 canceled。
  - **§2.2 耗时预期**：新增 `src/utils/progress.ts`（`formatDuration` / `estimateRemainingMs` / `runningLabel`）。**不引入 ffprobe**——进度比例本身就能反推剩余时间（`elapsed / p * (1-p)`），而多一套 ffprobe wasm 依赖不划算；比例 <5% 时不给估计，避免前 1% 抖动能算出几十分钟。加载阶段（进度 <0.2）单独显示「加载转换引擎…」，这是 site-spec §6.2 一直没人实现的文案。>50MB 视频入队时给一次耗时预期（`SLOW_HINT_BYTES`）。
  - **§2.9 文件夹递归**：`DropZone` 的 drop 改走 `DataTransferItem.webkitGetAsEntry` + 递归展开（`readEntries` 每批最多 100 条，必须循环读到空数组才算完）。上限 300 个文件，超出通过新增的 `onNotice` 回调明确告知，而不是静默截断。
  - **§2.11 刷新拦截**：有活跃任务时 `beforeunload.preventDefault()`。状态**实时向队列取**（`queue.getStats()`）而不是缓存 notify 里的值——`enqueue` 并不回调 notify，用缓存值会漏掉「刚入队还没起跑」这一段时间。
  - `TaskQueue.cancel` 改为返回 boolean；`enqueue` 清掉上一轮的取消标记。
  - 测试：`progress.test.ts` 12 条（时长格式化、ETA 外推与下限、加载/转码两态文案）；e2e 加 3 步——**3** 入队瞬间 beforeunload 被拦、**5b** 真实 `DragEvent` drop 两个文件（`setInputFiles` 绕开 entry 收集路径，不补就等于整条没测）、**7b2** 取消按钮 → 行仍在且状态为已取消；另在转换中留一张 `running-row.png`。
- Root cause（本轮唯一一处"写完才发现不成立"）：给 pending 行加取消按钮后，e2e 直接 FAIL 在 `status-pending`。原因是**「加了文件」和「入了队」是两件事**——没点「全部转换」的条目压根不在 `TaskQueue.jobs` 里，`queue.cancel` 找不到它，什么也不会发生。所以取消必须分两半：队列里有的交给队列，没入队的由 App 直接落状态。
- Verified: `npm test` 全绿 —— tsc 0 错、eslint 0 问题、prettier 通过、**单元测试 102/102**、build 通过、**e2e 45/45**；截图确认加载阶段文案与「取消 / 移除」双按钮布局正确。
- 未做（需决策）：**IndexedDB 产物持久化**（§2.11 的后半）。它不是"加个拦截"的量级——涉及 blob 存储配额、产物生命周期（何时清）、以及"关页面回来还能下载"的状态恢复，建议单独一轮定范围。

## 2026-10-18 - 阶段 3A：同格式转码（§2.8）+ 失败可诊断（§2.12）

- Goal: 把审计点名的两个「产品级缺口」补上——流量最大的需求（同格式压体积/改码率）此前在矩阵里根本不存在；而任何失败只收敛成一行红字，纯前端产品没有后端，用户连原因都交不出去。
- Changed:
  - **§2.8 同格式转码** `formatRegistry.ts`：`outputFormatsFor` 从「filter 掉同格式」改为「矩阵列 ∪ 自身」，规则是**该格式本身可作为本类别输出才给自环**（`OUTPUT_BY_CATEGORY` + `FORMAT_ALIAS` 把 jpg 归一到 jpeg）。选规则而非手写 20 条自环，是因为「能不能编码该格式」已经由 `*_OUTPUT_FORMATS` 表达：ncm/heic/gif 无编码器、avi/m4v/m4a 只是输入容器，它们自然拿不到自环，矩阵变动也不会漏改。`canConvertTo` 改为直接走 `outputFormatsFor`，两者从此不可能不一致。
  - 文档同步：site-spec §3.1 的注（原写「同格式置灰」）、design-spec §输出格式分组、`OptionsPanel.ts` 头注释。
  - **§2.12 诊断信息**：新增 `src/utils/diagnostics.ts`（`buildDiagnostics` + `copyText`）；`FileItem` 加 `errorDetail`，App 的 catch 把引擎错误的 message（ffmpegRunner 里已带日志尾部）存进去，此前它被 `errorCodeOf` 之后直接丢弃；错误行加「复制诊断信息」按钮，走 `navigator.clipboard` 失败再退 `execCommand`。
  - **顺手修掉一个刚被测出来的文案缺陷**：`messageFor` 在无 detail 时渲染出「转码失败（）」，现在连括号一起去掉并截断长 detail。
  - **新增测试**：`formatRegistry.test.ts` 加同格式自环的 5 组断言（含「无编码器不得有自环」「未知输入不给候选」）；`diagnostics.test.ts` 6 条；`errorCodes.test.ts` 10 条（DOMException 数字 code 闸门、未知码回落、每个码都有专属文案）。e2e 加两步：**6b** 伪 MP4 转换失败 → 错误行有按钮 → 剪贴板里确实是结构化报告（需要 `context.grantPermissions(['clipboard-read','clipboard-write'])`），并存一张 `error-row.png`；**7c** WAV→WAV 真转换成功且 meta 显示 `WAV → WAV`。
- Root cause: `errorCodeOf` 只取 code 不取 message，等于把引擎唯一的失败线索扔了——`engineError(code, detail)` 的 detail 本来就藏在 `e.message` 里（ffmpegRunner 已把日志尾部拼进去）。所以这次没加任何日志采集，只是「别再把已有的信息丢掉」。
- Verified: `npm test` 全绿 —— tsc 0 错、eslint 0 问题、prettier 通过、**单元测试 90/90**、build 通过、**e2e 41/41**；截图确认错误行布局未被新按钮挤坏、`转码失败，可尝试更换目标格式或降低参数 #ERR_FFMPEG` 无空括号。
- 本轮新发现（**未修**，已并入阶段 4 的口径收口）：
  - 视频「码率」默认为 0（=交给编码器）时 UI 直接显示 `0Mbps`，读起来像"码率为零"，应显示「不指定/交给编码器」。
  - NCM→FLAC 且源本就是 FLAC 时走 `audioEngine` 快路径原样输出，不写标签与封面（MP3 有 `writeId3` 所以没这问题）——需要决定是放弃快路径还是给 FLAC 加轻量 VORBIS_COMMENT 写入器。

## 2026-10-18 - 阶段 2：验证体系（vitest + 黄金值 + 合成 NCM + CI 门禁）

- Goal: 审计 §5.1 的判断是「本次暴露的根本问题不是三个 bug，而是『验证通过』的定义太宽松」；§3.7 又指出 NCM 的知识只以注释存在、唯一验证依赖私有样本。本轮把这两条补成可执行的门禁，为阶段 3 的产品改动铺回归网。
- Changed:
  - **单元测试落地**：`vitest@2.1.9`（**不能装 v5**：v5 的 peer 是 vite ^6/^8，本项目 vite 5.4，`npm i -D vitest` 直接 ERESOLVE）+ `vitest.config.ts`（独立于 vite.config.ts，避免 index.html 占位注入插件参与测试）。69 条断言，`environment: node`，全部纯逻辑、不开浏览器。
  - **NCM 黄金值**（§3.7 第 1、2 条）：`ncmDecrypt.ts` 导出 `buildKeyBox` / `buildKeyStreamTable` / `u8ToWordArray` / `wordArrayToU8`（注释明确标注「仅为测试锁死，不是公共 API」）。`ncmKey.test.ts` 冻结同一固定种子的 S 盒前 16 字节与 256 字节密钥流全表，另加 WordArray 往返恒等（0/1/3/4/5/127/144/1024 等长度）与 `sigBytes === 字节数`。
  - **合成 NCM 端到端**（§3.7 第 3 条）：`ncmSynthetic.test.ts` 按文件布局现场构造合法 NCM（AES-ECB 加密侧、PKCS7、base64、XOR 0x64/0x63、封面区 5B 间隙 + frameLen + imgLen、周期 256 密钥流 XOR），断言解出的音频**逐字节等于**原始负载。**刻意把元数据撑到 metaLen > 866**（真实网易云普遍带长 `albumPic` 外链），这正是 P1-4 那个固定 1024B 窗口漏掉的边界；另覆盖 metaLen=0、跨 256 边界、fLaC 识别、非 NCM 魔数、keyLen 篡改、音频流截断。
  - **矩阵不变量** `formatRegistry.test.ts`：同一扩展名不得跨类别（P2-1 根因）、GIF 永不作输出（P1-8）、每个输入都有可输出格式与 MIME（P3-17）、`canConvertTo` 与 `outputFormatsFor` 结论一致、`totalFormatCount()` 等于「输入 ∪ 矩阵输出」去重数（jpg/jpeg 归一，P3-30 不许虚报）。
  - **ID3 字节级** `id3.test.ts`：synchsafe 头每字节只用 7 位且与总长自洽、帧长字段是大端非 synchsafe、UTF-16LE+BOM 码元字节序、APIC 的 MIME\0 + 类型 0x03 + 描述终止、已有 ID3 头时剥离重写不叠加、非 BMP 字符降级为 `?`。
  - **CI**：`.github/workflows/ci.yml`（npm ci → playwright install chromium → `npm test` → 带 `SITE_URL` 重新构建后跑 `check:deploy`）。仓库当前无远端，workflow 作为交付物，本地以 `npm test` 为实际门禁。
  - **聚合命令**：`npm test` = typecheck + lint + format:check + test:unit + test:e2e:ci。
  - **§3.2 落实**：pitfall.md 文末新增「WKWebView 能力对照清单」（8 项能力 × 需要实现 × 当前状态，含 prompt/window.open/右键菜单为 ❌ 但当前无调用点的判定），并把原 Prevent 指向该表；prelaunch-checklist 加 1.6（自动化门禁）、2.10（壳层矩阵）、2.11（首屏无残留加载态），合计 53 → 56。
  - README「测试」章节重写：以 `npm test` 开头，标注哪些脚本依赖私有样本因而进不了 CI；顺带修掉「e2e 需手工起静态服务」的过时说明（脚本自带临时服务）。
- Root cause（本轮踩到的）：
  - **TS ≥5.7 把 `Uint8Array` 变成 `Uint8Array<ArrayBufferLike>`**，显式写返回类型 `Uint8Array` 会让 `new File([bytes])` 报「SharedArrayBuffer 不能当 BlobPart」。解法是不写死返回注解、让 `new Uint8Array(n)` 推断出 `Uint8Array<ArrayBuffer>`，或在边界拷一份 —— 与 pitfall 记的 SharedArrayBuffer 那条同源，只是这次是类型层而非运行时。
  - 三条测试初跑失败全是**我的期望值算错**（600 MB 不是 572 MB、`精` 的 UTF-16LE 是 `be 7c` 不是 `9c 7c`、`totalFormatCount` 对 jpg/jpeg 归一），源码没有一处被改。写测试时把「我以为的值」和「规范的值」混在一起就会这样。
- Verified: `npm test` 全绿 —— tsc 0 错、eslint 0 问题、prettier 全通过、**单元测试 69/69**、build 通过、**e2e 35/35**。黄金值不是自证：另写一份独立 Python 实现（按 taurusxin/ncmdump 语义）对同一种子逐字节比对，`diff` 结果 IDENTICAL 后才冻结常量。
- Follow-up: 阶段 3 产品功能（同格式转码 §2.8、诊断信息 §2.12）现在有了回归网可以动；`ncm-node-test.mjs` / `probe_ncm.py` 仍依赖私有样本（保留为人工调试工具，已由测试覆盖其职责）。

## 2026-10-18 - 阶段 1：审计「已完成但没做完」的收口 + 一处可见回归

- Goal: 上一轮把 P0~P3 与 §2 多项标为已完成，但对照源码发现 9 项是半成品、1 项是修复引入的回归。本轮只做收口，不开新功能。
- Changed（逐项）：
  - **P2-34 回归修复** `src/App.ts`：`root.append` → `root.replaceChildren`。`#boot` 首屏骨架是 `#app` 的子节点且全项目无移除逻辑，append 会让那个 60vh 的转圈块永久压在真实 UI 上方——而 tsc/eslint/build/e2e 全绿，属于典型的「无头验证盲区」（详见 pitfall）。
  - **§2.7 后半** `videoEngine.ts`：x264 补 `-preset veryfast`（此前跑 ffmpeg 默认 medium，单线程 wasm 下慢数十倍于实时）。
  - **§2.5 后半** `utils/download.ts`：JSZip 改为用户点打包时 `import()`。主包 47.0 KB gzip → **16.1 KB gzip**，jszip 独立成 97 KB 懒加载 chunk。
  - **P0-1 残留** `DropZone.ts` + `App.ts`：`dispatch` 现在把拒绝分成 too-large / wrong-category / unsupported 三桶分别回调。此前 `wrong-category` 是声明了却从不产生的死分支，跨类别拖入弹的是「暂不支持 .mp4……当前支持 MP4……等格式」这种自我矛盾文案；现在给「请切换到「视频」标签页」指引，且 `addFiles` 与拒绝路径共用同一个 `switchTabHint()` 口径。顺带用 `isSupportedExt()` 替掉一处 `as readonly string[]` 断言。
  - **P3-3** `errorCodes.ts` + README + site-spec §8：`ERR_UNSUPPORTED` / `ERR_TOO_LARGE` 接到拒绝路径的展示点（`messageFor` 渲染），`ERR_PARSE` 保留为 `ERR_NCM_NOT_NCM` 的父码，删除无归属的 `ERR_CORRUPT`。`ERR_TOO_LARGE` 文案里的硬编码「500MB」改为 `{detail}`，由调用方按 `maxFileSize()` 实时传入（移动端 100MB 分支此前与文案矛盾）。14 码 → 12 码，README 口径同步。
  - **P3-8** `FileList.ts`：`updateBadge` 补 `canceled` 分支（此前落到兜底 else 显示「待转换」）。
  - **P1-8 残留**：`ImageOutputFormat` 去 `'gif'`、`imageFieldsFor` 的 gif 死分支、imageEngine 的 gif MIME 与两处注释、`FORMAT_INFO.gif` hint 改为如实写「仅支持输入」、README 首屏特性列表去 GIF。
  - **产品行为修正**（上一轮留给决策的那条）：`OptionsPanel.setContext` 只在类别变化时重置默认，同类别追加文件保留用户已填参数；仅当新输入使当前目标格式不可达时才回落默认。
  - **e2e**：删掉指责 `TaskQueue.stats` 未重置的过时诊断（`reset()` 已存在）；新增 3 条断言——`#boot` 已移除、跨类别切换指引、追加文件后参数不被重置。
- Root cause（两条反直觉的）：
  - **断言全绿 ≠ 页面是对的**。`#boot` 那个坑活了整整一轮（期间 e2e 跑过 31/31），因为自动化只验证「元素存在且能点」，不验证「没有多余东西」。所以本轮起，改首屏/挂载路径必须看截图。
  - **toast 断言不能用 `first()`**：容器里可能还压着上一条未过期的提示，`first()` 取到最旧那条，新弹的在第二个位置。改为读全部 `.toast-msg` 做集合匹配。
- Verified: `tsc --noEmit` 0 错；`eslint src` 0 问题；`prettier --check .` 全通过；`npm run build` 通过（主包 44,254 B / **gzip 16,052 B**）；**e2e 35/35 通过**；`test:ncm-tags` 6/6、`test:resize` 5/5、`test:cancel` 5/5、`test:ncm-flac` 10/10 全绿；e2e 截图人工确认首屏无残留转圈、跨类别 toast 文案正确。
- Follow-up: `-preset` 只做了代码层验证（e2e 用伪 MP4，走不到真实转码）；`canceled` 徽标分支在现有交互路径下仍难被看到（移除即删行），属正确性补齐而非可见功能。下一阶段转入验证体系建设（vitest + NCM 黄金值 fixture + CI）。

## 2026-10-17 - P2/P3 收尾：NCM 保留标签封面、真取消、位图缩放、lint 就位

- Goal: 用户点名批准的四项（P2-9 真取消 / P2-29 NCM 保留 ID3 与封面 / P2-30 解码期缩放 / P3-13~35 剩余卫生项），外加审计报告 §2 产品优化与 §4 代码简洁性的前置清理。
- Changed（逐项提交）：
  - P2-9 + P2-29 `e31967b`：
    - **真取消**：`ffmpeg.exec` 一旦开始就停不下来，`exec(args, t, {signal})` 只是让 Promise 立刻 reject、wasm 仍在跑满 CPU。改为 abort 时 `resetFFmpeg()` 杀 worker。两个坑：① 只杀 `instance` 会漏掉**正在 load 的 pending 实例**（那个 worker 还在下载 32MB core）；② 加载期间被取消时 `load` 会以 `ERROR_TERMINATED` 被拒，不拦住就会掉进「换下一个 CDN 继续试」的正常重试逻辑，且绝不能把死实例/被拒的 Promise 缓存下来，否则后续所有转换永久失败（`generation` 计数解决）。abort 监听必须挂在 `ensureFFmpeg` **之前**，否则 core 加载那 1~3s 取消不了；catch 里取消判定要置于 OOM 之前——`ERROR_TERMINATED` 既不像 OOM 也不带 code。
    - **NCM 保留标签与封面**：此前曲名/艺术家/专辑与内嵌 albumPic 全丢。新增 `src/utils/id3.ts`（ID3v2.3 写入器：synchsafe size、UTF-16LE+BOM 文本帧、APIC）；`ncmDecrypt` 读取 cover_frame 并 sniff 真实 MIME。MP3 一律走 `writeId3`（含 ffmpeg 转码路径），FLAC 走 ffmpeg `attached_pic`。**附加封面时不能发 `-vn`**，它与 `-map 1:v:0` 语义冲突。
  - P2-30 `6e4044f`：缩放从「全尺寸 canvas + drawImage」改为位图层（`createImageBitmap` 的 resize 选项），4K 图省掉一张 ≈48MB 画布。必须**校验返回位图的实际尺寸**——Safari 16- 会静默忽略这些选项，只看「没抛异常」会输出一张根本没缩小的图。`encodeCanvas` 不再自己算尺寸，否则会缩两次。
  - P3-13~P3-34 `dd4add0`：重复行/三元两支相同；`renderNavBar` 改为直接返回控制器（删掉 `host.firstChild as unknown as {...}` 的 DOM expando 逃逸）并补初始 roving tabindex；FileList 重复取节点 + 对游离节点 `replaceWith`；CSS 两段相同 `@media 639px`、`.mobile-bar` 定义 3 处；`.file-error-wrap`/`.badge-text`/`.badge.status-canceled` 有 TS 无 CSS；「已选 N」与「已完成 M」口径不一致（selected 跨 tab、后两者按 tab）；`downloadSelected` 多选静默 no-op；补「全选」复选框；Toast 去重+上限 3+悬停暂停+拆成 polite/assertive 两个容器（嵌套 aria-live 会重复播报）；H1 改站名（design-spec §416 与 content-plan §2.1 冲突）；「30+ 种格式」站不住（实际 20）→ `totalFormatCount()` 单一来源 + vite 注入 `{{FORMAT_COUNT}}`；**crypto-js 改按需子模块引入**，audioEngine 78.09 kB → 26.68 kB（gzip 29.85 → 9.89）。
  - P3-35 `46b8855`：引入 ESLint 9 flat config + Prettier（printWidth 100），并按 lint 结论清掉 4 处 `!` 非空断言与 4 处 `let`→`const`。
- Root cause（两个反直觉的点）：
  - **加文件会重置参数面板**：`addFiles` 调 `optionsPanel.setContext()` 重置为默认值，而 `queueConvert` 是**转换时**才从 `currentOptions` 取快照。所以「先设参数再加文件」会被清掉——写 e2e 时必须「先加文件再设参数」。（这个是实测踩到的，不是看代码看出来的。）
  - **filter 的谓词在 map 回调里不生效**：`files.filter(f => f.output?.blob).map(f => f.output!.name)` 里的 `!` 只是骗过类型检查，改用 `flatMap` 才是真收窄。
- Verified: `tsc --noEmit` 0 错；`eslint src` 0 问题；`prettier --check .` 全通过；build 通过；e2e 31/31；真实 NCM 解密 27ms/6,400,365B/合法 MP3；ID3 标签与封面 Node 端全绿（长度守恒 6,569,655 == 169,335 + 6,400,320）；NCM→FLAC 浏览器端全绿（PICTURE type=3 mime=image/jpeg，VORBIS_COMMENT 含 title/artist/album）；缩放 5/5（不缩放 2400×1800、25% → 600×450、HEIC 主图 4032×3024、最长边 800 → 800×600）；取消 5/5（加载阶段/执行阶段 30ms 生效，且后续转换仍能成功）。
- Follow-up（本次**未**做，留给用户决策）：审计报告 §2 产品优化（耗时预期、core-mt + COOP/COEP、状态持久化、同格式转码 §2.8、批量能力）与 §4 代码简洁性（~150 行死代码、三处定义同一事实）；GPL 部署策略；「加文件会重置参数」是否要改成保留用户已填值。

## 2026-10-17 - 全能格式转换（音频/视频/图片）首次交付 + macOS local-app 打包

- Goal: 参考 audio-convertor.com 的交互（拖拽、批量、目标格式选择、进度、一键下载），做一个**纯本地**的格式转换应用：音频必须支持 NCM 解密转 MP3/WAV/FLAC；视频互转 + 提取音频；图片支持 HEIC/HEIF 输入；文件不上传服务器；并附带 NCM / HEIC 本地兼容性方案。

- Changed:
  - 技术栈：Vite 5 + TypeScript 5（无框架），@ffmpeg/ffmpeg 0.12 + core 0.12.6，libheif-js 1.18（wasm-bundle），crypto-js 4.2，JSZip 3.10。
  - `src/engines/`：ncmDecrypt（NCM 解密）、audioEngine / videoEngine（ffmpeg.wasm）、imageEngine（libheif + canvas）、ffmpegLoader（多 CDN 回退）、ffmpegRunner（MEMFS + 进度 + OOM 判定）、taskQueue（串行队列）。
  - `src/components/`：DropZone、FileList、OptionsPanel（随目标格式动态切换）、ProgressArea、DownloadArea（批量 ZIP）、NavBar、Footer、Toast。
  - 文档：`docs/site-spec.md`（全队唯一事实来源）、`content-plan.md`、`design-spec.md`、`prelaunch-checklist.md`、`deploy-guide.md`；`README.md` 含 NCM/HEIC 兼容性处理方案。
  - 脚本：`scripts/copy-ffmpeg-core.mjs`（prebuild 复制 wasm 到 public/vendor，实现同源自托管）、`probe_ncm.py`（只读结构探针）、`ncm-node-test.mjs`（Node 端用真实代码跑真实 NCM）、`e2e-smoke.mjs`（Playwright 冒烟，本次未执行，playwright 未安装）。
  - local-app：`scripts/AppShell.swift`（原生壳 + WKWebView）、`scripts/server.py`（静态服务 + 看门狗）、AI 生成图标 `assets/*.png` → `AppIcon.icns`；产物 `~/Applications/Format Convertor.app`（`app.local-web.formatconvertor`）。
  - `start.command`：macOS 双击启动器，绕过系统代理打开本地端口。

- Tried:
  - NCM 解密最初自行推导 → 两处叠加 bug（标准 RC4 PRGA、crypto-js WordArray 长度 ×4）。用户指出应参考开源实现后，clone `taurusxin/ncmdump` 读源码重写。
  - 服务自清理先后试过：PID 文件 + SIGKILL（App 被强杀时清理代码来不及跑）、ppid 变 1 检测（Foundation Process 启动的子进程初始 ppid 可能就是 1，失效）、心跳文件 5s 超时（App 场景未触发）→ 最终采用 **App 进程 PID 探测为主判定**，心跳 15s 兜底。
  - 心跳写入从主线程 Timer 改为后台线程 + `beginActivity` 防 App Nap 节流。

- Verified:
  - `npm run build` 通过（113 模块，约 4.6s）；12 个 TS 报错与 1 处 CSS `@keyframes` 未闭合已修复。
  - NCM 实测：`郭思达,南国宪 - 精心安排的骗局.ncm` → 18ms 解出 6,400,365 bytes 合法 MP3（ID3 头正确），元数据 `精心安排的骗局 / 郭思达/南国宪 / 美人余 影视原声配乐 / 320000 / mp3`。
  - HEIC 实测：`IMG_0610.HEIC` 3024×4032 → 420ms 解出 48,771,072 bytes RGBA。
  - local-app：启动 HTTP 200；`kill -9` 强杀 App → 4s 内服务自动退出（日志确认）、端口释放；`kill -TERM` 优雅退出 → 服务同步退出。
  - 未验证：`scripts/e2e-smoke.mjs` Playwright 端到端未跑（依赖未安装）；浏览器内完整 UI 流程待用户验收。

- Follow-up:
  - 用户验收：NCM→MP3/FLAC、HEIC→JPG、视频转 MP4、批量 ZIP 下载。
  - 需要时补跑 Playwright 冒烟（`npm i -D playwright && npx playwright install chromium`）。
  - 部署暂缓（用户明确先验收）；`docs/deploy-guide.md` 已就绪。

## 2026-10-17 - 修复 local-app「点击选择文件」无反应

- Goal: 用户反馈在 macOS App 里点击「点击选择文件」没有任何弹窗。
- Changed:
  - `scripts/AppShell.swift`：新增 `WKUIDelegate` 扩展，`webView.uiDelegate = self`；实现 `runOpenPanelWith`（NSOpenPanel 接管文件选择，支持多选、不过滤 UTType）、`runJavaScriptAlertPanel`、`runJavaScriptConfirmPanel`。
  - `src/components/DropZone.ts`：file input 新增 `accept`（按当前类别的扩展名生成）；给 input 自身加 `click` 监听 `stopPropagation()`，切断与父容器点击代理的递归；隐藏仍由 CSS 完成。
- Verified: `tsc --noEmit` 无错；`npm run build` 通过；swiftc 编译通过；dist 已同步进 App 并重启（8731 存活）。文件选择弹窗需用户在 App 内实际点击确认。
- Follow-up: 若仍无弹窗，看 `/tmp/format-convertor-server.log` 与系统控制台是否有 App 崩溃日志。

## 2026-10-17 - 修复真实 HEIC 转换永久卡 30%

- Goal: 用户实测 IMG_0127.heic（Apple HDR 增益图）卡在「转换中 30%」永不结束。
- Changed:
  - `src/engines/imageEngine.ts`：`display()` 改传 `new ImageData(w, h)`（官方契约要求调用方预分配 data），并加 30s 超时兜底收敛为 ERR_HEIC_DECODE。
  - `src/types/libheif.d.ts`：display 签名按真实契约修正。
  - `scripts/heic-repro.mjs`：真实 HEIC 复现脚本（Playwright 驱动 dist，轮询进度轨迹）。
- Root cause: `display({width,height})` 时 wasm 内部 `A.data.set()` 抛 TypeError 且逃逸为未捕获错误，回调永不触发 → Promise 永不 settle。App 里任何 HEIC 都会卡死，此前 e2e 用合成 PNG 探不到该路径。
- Verified: IMG_0127.heic（HDR gain map）与 IMG_0610.HEIC（SDR）均 ~1s 到 status-done；e2e 31/31 通过；dist 已同步进 App 并重启。
- Follow-up: 无。

## 2026-10-17 - 审计后全量修复：4 个 P0 + 9 个 P1

- Goal: 审计报告（docs/audit-report.md）判定「产品当前不可用」——tsc/build 全绿但运行时全废。目标是把 macOS App 推到真正可用，架构仍保持 web（未来可能公网部署）。
- Changed（逐项提交）：
  - P0-1/2/3 `bb0a13c`：DropZone 类别固化（改用 `setCategory()` + `<label for>` 结构）、FileList `updateMeta` 的 `replaceWith` 后再 `replaceChild` 抛 NotFoundError（调用点在 try 之外 → ffmpeg 从未加载）、`addFiles` 不调 `setContext`；附 `errorCodeOf()` 类型闸门。
  - `056378b`：e2e 冒烟重写（`.row-error`→`.file-error-line`、隐私检查改为监听全部请求、样本合成而非静默 exit(0)），31 条断言。
  - P0（新发现）`6e81b75`：`ffmpegLoader` 的 coreURL 用相对路径，在 worker 内按 worker URL 解析 → 404 → 静默回退 jsdelivr 拉 32MB。改绝对 URL。
  - `2367353`：`h()` 对 `aria-*` 布尔属性写空串 → CSS `[aria-selected="true"]` 永不匹配，首屏无 tab 高亮。
  - P0-4 `2aa4d25`：AppShell 补 `WKDownloadDelegate` + `NSSavePanel`，App 内下载可用。
  - P1-1 `81e0996`：默认值收敛为单一来源（`materializeDefaults()`），删掉 App.ts 重复定义，修 `-b:a undefinedk`。
  - P1-2/P1-3 `8b57d26`：`TaskQueue.reset()` + `cancelled` 集合，统计不再跨清空累积、取消对排队任务生效。
  - P1-4 `9ebc911`：NCM 头部窗口 1024B → 按 keyLen/metaLen 动态（含 albumPic 的常见文件此前会解出噪声）。
  - P1-6/P1-8 `000d9d5`：视频默认 fps/bitrate 改 0；移除不可能成功的 GIF 输出。
  - P1-7 `248c364`：scale 滤镜补 `force_divisible_by=2`。
  - P1-9 `e8a489a`：非 HEIC 路径 `createImageBitmap` 加 `imageOrientation:'from-image'`；HEIC 实测 libheif 已应用变换，不可二次旋转。
  - P1-5 `7f21a2c`：引擎动态 import + 去掉手写 manualChunks，首屏 764KB gzip → 47KB gzip。
- Verified: `tsc --noEmit` 0 错；`npm run build` 通过；**e2e 31/31 通过**（含零外部请求、图片 tab 可加文件、下拉 >1 项、无 NotFoundError）；真实 NCM 解密复测 PASS（20ms / 6,400,365 bytes / 合法 MP3 / 含 albumPic）；swiftc 编译通过。
- Follow-up（未做，需决策）：core-mt + COOP/COEP（2–4 倍提速，但要求真实 HTTP origin）、真取消（`FFmpeg.terminate()` + re-init）、stdin EOF 替换三重看门狗、懒加载后的 P2/P3 清理、部署前门禁（GPL、robots/sitemap 占位、500MB 口径）。

## 2026-10-17 - 仓库初始化

- Goal: 项目此前无版本控制，补上 git 仓库并提交首个可用版本。
- Changed: 新增 `.gitignore`（node_modules / dist / public/vendor / .workbuddy / .remember）、`changelog.md`、`pitfall.md`。
- Verified: `git status` 干净，`git log` 有初始提交。
