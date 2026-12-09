# 代码审计报告

> **历史快照，不是当前状态。** 审计日 2026-10-17，对象是当时的 commit `798b1b8`。文中「产品当前不可用」和全部 P0 描述的是修复前的代码。阶段 1–11（见仓库根目录 `changelog.md`，止于 2026-10-18）已经把这些缺陷收进实现。当前行为以 `src/` 和 `docs/site-spec.md` 为准，不要按本报告改代码。

- **审计日期**：2026-10-17
- **审计对象**：commit `798b1b8`（fix: macOS App 点击选择文件无弹窗），工作区干净
- **审计方式**：全量源码通读（`src/` 3,331 行 TS + 1,427 行 CSS、`scripts/` 6 个脚本共 674 行）+ 设计文档比对（site-spec / design-spec / content-plan / prelaunch-checklist）+ **真实浏览器实测**（Playwright 驱动 `dist/`，合成 WAV/PNG/MP4/HEIC 样本走完整 UI 路径）
- **结论摘要**：**产品当前不可用**。三个 P0 缺陷叠加，导致音频类只能转 MP3 且 100% 失败、视频与图片两类**完全无法添加任何文件**；macOS App 的下载功能未实现。构建与类型检查是通过的（`tsc --noEmit` exit 0，`vite build` 113 模块 2.1s），问题全部在运行时与集成层，而非编译层。
- **审计范围声明**：本次只做审计，未修改任何源码。`dist/` 与 `public/vendor/` 为构建生成物（已在 `.gitignore` 中），审计结束时工作区仍为干净状态。

> 标记说明：**【实测】**= 已在浏览器中复现并取证；**【静态】**= 由代码路径推导，附精确行号，置信度高但未运行时复现。

---

## 1. 恶性 Bug（P0–P3）

### 定级标准

| 级别 | 含义 |
|---|---|
| **P0** | 核心功能完全不可用 / 主打卖点失效，无绕过路径 |
| **P1** | 主要路径失效或产出错误数据，有绕过路径但用户不会知道 |
| **P2** | 边界场景失效、可靠性缺口、明显体验损伤、部署阻断 |
| **P3** | 代码卫生、文档漂移、可访问性细节 |

---

### P0-1 · DropZone 类别固化，视频与图片两类无法添加任何文件 【实测】

`src/App.ts:102` 只在挂载时以 `activeTab`（恒为 `'audio'`）渲染一次 DropZone；`setTab()`（`src/App.ts:160-171`）重渲染了参数面板和文件列表，**唯独没有重渲染 DropZone**。而 `renderDropZone` 把 `category` 闭包捕获在两处：

- `src/components/DropZone.ts:27` —— `accept` 属性由 `CATEGORY_EXTS[category]` 生成
- `src/components/DropZone.ts:101` —— `dispatch()` 用 `CATEGORY_EXTS[category].includes(ext)` 做准入判断

因此无论切到哪个 tab，拖拽/选择的过滤规则永远是音频的白名单。

**实测取证**：

| 操作 | 结果 |
|---|---|
| 切到「视频」tab，读 `accept` | `.ncm,.mp3,.wav,.flac,.aac,.m4a,.ogg,.opus,.webm` |
| 视频 tab 注入 `clip.mp4` | 被拒，列表 0 行，toast：**「暂不支持 .mp4 格式。当前支持 …MP4… 等格式」** |
| 切到「图片」tab，读 `accept` | 同上，仍是音频列表 |
| 图片 tab 注入 `IMG_0001.HEIC` | 被拒，列表 0 行，toast：**「暂不支持 .heic 格式。当前支持 …HEIC… 等格式」** |

**影响**：视频转换、HEIC 转 JPG 两大功能 100% 不可用。而 HEIC 与视频正是 `index.html:6` 标题与 `index.html:9` description 的主打关键词（"NCM 转 MP3、HEIC 转 JPG、视频转 MP4"）—— **SEO 落地页承诺的三件事里有两件在页面上做不到**。Toast 文案自我矛盾（"不支持 .mp4"与"当前支持 MP4"同句出现），会直接劝退用户。

**规格比对**：违背 site-spec §3.2 / §3.3 输入矩阵（视频 6 种、图片 7 种输入全部作废），并连带违背 §9「移动端 `input[type=file]` 点击选择」（`accept` 错误导致系统选择器过滤掉目标类型）。prelaunch-checklist §2 冒烟项 2.4 / 2.5 / 2.6、§6.1、§9.1–9.3 全部 FAIL。

---

### P0-2 · `FileList.updateMeta` DOM 操作抛异常，所有转换 100% 失败 【实测】

`src/components/FileList.ts:118-121` 连续两次移动同一个节点：

```ts
slot.replaceWith(bar);                          // 118: slot 已脱离父节点
ref.progressBar = bar.querySelector('.progress-bar');  // 119
ref.metaSlot.replaceChild(bar, slot);           // 120: slot 已非子节点 → 抛 NotFoundError
slot.remove();                                  // 121: 永不可达
```

`replaceWith` 执行后 `slot.parentNode === null`，紧接着的 `replaceChild(bar, slot)` 必然抛 `DOMException: NotFoundError`。已在页面内用等价最小序列复现：

```
slotParentAfterReplaceWith: "null (已脱离)"
replaceChild: "NotFoundError code=8 :: Failed to execute 'replaceChild' on 'Node':
               The node to be replaced is not a child of this node."
```

**为什么是"所有转换全灭"而不是"进度条不显示"**：`src/App.ts:283-286` 的调用顺序是

```ts
item.status = 'running';
item.startedAt = Date.now();
fileListView.updateRow(item);   // 285 ← 在 try 之外抛出
try {                           // 286
  const engine = engineFor(item.category);
```

`updateRow` 位于 `try` **之外**，异常直接穿出 `job.run`，被 `taskQueue.runNext` 的 catch（`src/engines/taskQueue.ts:47-56`）接住 → `status='error'`、`stats.failed++`。**`engine.convert()` 从未被调用，ffmpeg 从未加载，32MB wasm 一次都没下载过。**

**实测取证**：注入合法 3,244 字节 WAV → 点「全部转换」→ 瞬时（无引擎加载等待）变为

```
cls:      "file-row status-error"
badge:    "失败"
errLine:  "发生未知错误，请重试（可联系支持反馈） #8"
```

**次生缺陷（同一处代码）**：错误码显示为 `#8` 而非 `#ERR_UNKNOWN`。原因是 `src/engines/taskQueue.ts:54` 与 `src/App.ts:312` 都用 `(e as {code?:string})?.code` 取码，而 **`DOMException` 有一个废弃的数字型 `.code` 属性**（`NotFoundError` = 8）。于是 `errorCode` 被赋成数字 `8`，`messageFor(8)` 查不到模板 → 回退 `ERR_UNKNOWN` 文案，`#${errorCode}` 直接渲染成 `#8`。**`errorCode: string | null`（`src/types.ts:29`）的类型契约在运行时被击穿，且没有任何校验。**

**第三层缺陷**：App 层的 toast（`src/App.ts:316-323`）在 `try` 内部，异常发生在 `try` 之前，所以 **toast 一次都没弹**。实测 `.toast-msg` 为空。用户只看到一行红字 `#8`，没有任何解释性提示。

---

### P0-3 · 输出格式下拉框首屏只有 1 个选项，无法选择目标格式 【实测】

`OptionsPanel` 的 `inputExts` 只在 `setContext()` 中被赋值，而 `setContext()` 的调用点只有两个：`src/App.ts:119`（挂载时传空数组 `[]`）与 `src/App.ts:166`（`setTab` 内）。**`addFiles()`（`src/App.ts:178-222`）从不调用它。**

于是 `outputFormats()`（`src/components/OptionsPanel.ts:106-118`）里 `all.size === 0` 恒成立，走兜底分支只塞一个默认格式。

**实测取证**：

| 时序 | `#opt-format` 选项 |
|---|---|
| 首屏加载（音频 tab） | `["mp3"]` — **1 项** |
| 注入 `test.wav` 之后 | `["mp3"]` — **仍 1 项** |
| 切到视频 tab | `["mp4"]` — 1 项 |
| 再切回音频 tab | `["mp3","flac","aac","ogg","opus"]` — **5 项，恢复正常** |

**影响**：用户必须知道"先切走再切回"这个魔法操作才能选到 WAV/FLAC/AAC/OGG/OPUS。而 `INPUT_TO_OUTPUT.audio.wav` 明确列出 5 个可达目标（`src/engines/formatRegistry.ts:85`），数据层是完整的——**纯粹是 UI 层没有把输入变化通知给参数面板**。这违背 site-spec §1 主流程第 2 步「选择目标格式（tab 决定可选集合）→ 参数面板联动刷新」，即产品主流程的第二步在首屏就是断的。

---

### P0-4 · macOS App 未实现 `WKDownload`，所有下载按钮静默失效 【静态】

`scripts/AppShell.swift` 中 `WKNavigationDelegate` 扩展（`:269-276`）只实现了 `didFail` 与 `didFailProvisionalNavigation` 两个方法。全文 grep `WKDownload` / `navigationResponse` / `decidePolicyFor` / `download` → **0 命中**。

macOS 的 WKWebView 与文件选择框是同一类问题：**它不自带下载处理**。`<a download href="blob:...">`（`src/utils/download.ts:7-17`）触发的导航必须在 `webView(_:navigationResponse:decidePolicyFor:)` 里返回 `.download` 并设置 `WKDownloadDelegate` 才能落盘，否则静默丢弃。

**影响**：README `:26-28` 把 macOS App 标为「推荐」使用方式，而该路径下 `downloadOne` / `downloadAll` / `downloadZip` 三个入口（`src/App.ts:331-365`）**全部无反应**。这是 pitfall.md `:44` 已经写下的 Prevent 条款——「只要有上传/下载/alert 需求，就必须实现 WKUIDelegate」——里明确提到的"下载"，代码只做完了"上传"和"alert"两半。

---

### P1-1 · 「提取音频」参数从未写入 options，ffmpeg 收到 `undefined` 字面量 【实测显示层 + 静态参数层】

`defaultOptionsFor('video')`（`src/components/OptionsPanel.ts:345-355`）返回的对象**不含** `bitrateKbps` / `sampleRateHz` / `channels` 三个键（它们在 `src/types.ts:64-66` 是可选字段）。用户打开「提取音频」开关时：

1. `src/components/OptionsPanel.ts:258-266` 的 click handler 只调 `setField(f, next)`，而 `setField`（`:307-315`）**只写 `f.key` 这一个键**（即 `extractAudio`）
2. 随后 `render()` 重建字段，`renderField` → `fieldValue`（`:302-305`）在 `options[key]` 为 `undefined` 时**返回 `f.default` 用于显示**，但不回写
3. 结果：**UI 显示 192 kbps / 44100 Hz / 立体声，而 options 对象里这三个键仍是 `undefined`**

实测取证（打开提取音频开关后）：

```json
{ "changeEventsFiredByUser": 0,
  "displayedValues": { "opt-extractAudioFormat":"mp3", "opt-bitrateKbps":"192",
                       "opt-sampleRateHz":"44100", "opt-channels":"2" } }
```

`change` 事件数为 **0**，证明这三个显示值全部来自 schema 兜底，没有任何一条写回状态。

`src/engines/videoEngine.ts:48-49` 随即拼出：

```ts
if (fmt !== 'wav') args.push('-b:a', `${opts.bitrateKbps}k`);   // → "-b:a", "undefinedk"
args.push('-ar', String(opts.sampleRateHz), '-ac', String(opts.channels));  // → "-ar","undefined","-ac","undefined"
```

ffmpeg 会以 `Unable to parse option value "undefined" as double` 失败。**除非用户手动去动这三个控件（触发 change），提取音频 100% 失败。** 这同时违背 site-spec §4.2 对 `TargetOptions` 字段契约的规定与 §5.2 提取音频参数表的默认值约定。

> 这是本项目最典型的**架构级缺陷**：默认值有三处定义（`App.ts:389-405`、`OptionsPanel.ts:335-364`、`formatRegistry` 各字段的 `default`），语义还互不相同——只有第三处参与显示，前两处参与状态。详见 §4。

---

### P1-2 · `TaskQueue.stats` 跨「清空列表」累积，队列统计永久失真 【实测】

`src/engines/taskQueue.ts:46/55` 对 `this.stats.done` / `this.stats.failed` 做自增，**全类无任何重置路径**。`clearFinished()`（`:86-90`）只过滤 `jobs`，不碰计数（且它自身有缺陷，见 P2-14）。`App.clearList()`（`src/App.ts:249-259`）绕过队列，直接给 `progressArea.update()` 传一个硬编码的全零对象——**UI 被清零了，队列内部计数没有**。下一次 `recalc()` 会用陈旧计数重算 `total`（`:106`），并通过 `notify` 把失真数据推回 UI。

实测取证（连续两轮）：

| 步骤 | 队列徽标显示 |
|---|---|
| 加入 3 个音频文件 → 全部转换 | 转换中 0 / 排队中 0 / 已完成 0 / **失败 4** ← 应为 3，多出的 1 是上一轮遗留 |
| 点「清空列表」 | **失败 0** ← App 硬编码写零，队列内部仍是 4 |
| 加入 1 个文件 → 转换 | **失败 5** ← 单个文件却报 5，进度条 `--pct: 100%` |

计数器在整个会话内单调递增，与可见文件列表完全脱钩。`ProgressArea.update`（`src/components/ProgressArea.ts:55-61`）用 `done+failed+running+waiting` 自行重算 total 与百分比，因此百分比同样被污染。

---

### P1-3 · `cancel()` 对排队中的任务无效，已删除的文件仍会跑完整个 ffmpeg 流程 【静态】

`src/engines/taskQueue.ts:22-30` 的 `enqueue` 把 `() => this.runNext(job)` **直接挂进了 Promise 链**：

```ts
this.chain = this.chain.then(() => this.runNext(job)).catch(() => {});
```

而 `cancel()`（`:69-83`）对尚未开始的任务走 else 分支，只是把 job 从 `this.jobs` 数组里 splice 掉、置 `status='canceled'`。**链上那个 `.then` 回调没有被撤销**。等前序任务结束、链推进到它时，`runNext(job)` 照常执行：`:33-34` 的 `indexOf` 返回 -1（已被 splice），代码不做任何判断，继续 `:35-44` 设 `runningId`、建 `AbortController`、**真正调用 `job.run()` 启动转换**。

后果链：`App.removeFile()`（`src/App.ts:224-234`）已把该 item 从 `files` 数组移除 → UI 里没有这一行 → 但 ffmpeg 仍在跑一个用户已经"删除"的文件，串行队列被它阻塞；跑完后 `stats.done++/failed++` 写入一个幽灵计数（叠加 P1-2）；`notify` 回调里 `files.find()` 找不到，`updateRow` 静默 no-op。

对动辄数分钟的视频转码，"删掉了但还在偷偷跑"是用户能直接感知的失控。

---

### P1-4 · NCM 头部只读 1024 字节，元数据偏大即解出噪声 【静态】

`src/engines/ncmDecrypt.ts:145-146` 把全部头部结构解析限制在前 1KB：

```ts
const headLen = Math.min(file.size, 1024);
const head = await readChunk(file, 0, headLen);
```

`:193` 的元数据解析前提是 `head.length >= metaBlockStart + metaLen`。`metaBlockStart = 14 + keyLen`，真实样本 `keyLen = 144`（pitfall.md `:9` 与 README `:117` 均已记录该动态值），故 `metaBlockStart = 158`，**要求 `metaLen ≤ 866`**。

一旦 `metaLen > 866`：条件为假，且 `:233` 的 `else if (metaLen === 0)` 也为假 → **两个分支都不进** → `audioStart` 停留在 `metaAfter = 158`（即元数据块的起点，而非音频流起点）。后续 `:244-265` 的封面区解析会在元数据 JSON 的中间读取 `coverFrameLen` / `imgLen`，得到垃圾值，`audioStart` 彻底错位 → `:274-288` 从错误偏移开始 XOR → **输出全是噪声，但文件头探测（`:291-295`）读的是错位的字节，大概率抛 `ERR_NCM_DECRYPT`，也可能碰巧通过而产出损坏音频**。

风险评估：真实网易云 NCM 的元数据 JSON 普遍包含 `albumPic`（一个完整的 `http://p3.music.126.net/...jpg` URL），加上中文曲名/专辑名的 UTF-8 多字节展开与 Base64 的 4/3 膨胀，**超过 866 字节是常态而非例外**。changelog `:23` 记录的已验证样本元数据恰好是 `{"musicName":"精心安排的骗局","artist":"郭思达/南国宪","album":"美人余 影视原声配乐","bitrate":320000,"format":"mp3"}` —— **不含 `albumPic`**，属于最短的一类。也就是说，唯一的验证样本正好落在安全区间内，而这个 1KB 上限从未被边界测试触碰过。

> 讽刺的是 `:193` 已经把 `metaLen` 上限放宽到 `64 * 1024`，说明作者预期到了大元数据，但读取窗口没有相应放宽。

---

### P1-5 · 首屏加载 764 KB gzip JS，零懒加载，`manualChunks` 分包失效 【实测】

构建产物：

```
dist/assets/index-Bj7JbhYX.js   2,160.37 kB │ gzip: 764.40 kB   ← 主包
dist/assets/zip-CloJHA3V.js         97.18 kB │ gzip:  30.00 kB
dist/assets/ffmpeg-BlKniV9h.js       4.14 kB │ gzip:   1.59 kB
dist/assets/heif-D5Dao81r.js         0.81 kB │ gzip:   0.43 kB   ← 见下
dist/assets/index-BjIrv6d1.css      20.76 kB │ gzip:   5.01 kB
dist/vendor/ffmpeg-core.wasm     32,232,419 B（实测 HTTP 200, application/wasm）
```

**`heif` 分包完全失效**：`vite.config.ts:14` 配的是 `heif: ['libheif-js']`，但 `src/engines/imageEngine.ts:9` 导入的是子路径 `'libheif-js/wasm-bundle'` —— Rollup 的 manualChunks 按模块 id 匹配，匹配不上，于是那 0.81 kB 的 `heif` chunk 里**只有 Rollup 的 ESM 互操作样板函数，一行 libheif 代码都没有**（已 cat 全文确认）。内嵌 base64 wasm 的 libheif 全量进了主包，这就是主包 2.16 MB 的主要来源。

**零懒加载**：`dist/index.html` 把全部 chunk 都写成了 `<script type="module">` + `<link rel="modulepreload">`：

```html
<script type="module" crossorigin src="./assets/index-Bj7JbhYX.js"></script>
<link rel="modulepreload" crossorigin href="./assets/heif-D5Dao81r.js">
<link rel="modulepreload" crossorigin href="./assets/zip-CloJHA3V.js">
<link rel="modulepreload" crossorigin href="./assets/ffmpeg-BlKniV9h.js">
```

全项目 grep `import(` 动态导入 → **0 处**。`src/engines/registry.ts:5-7` 静态 import 三个引擎，三个引擎又静态 import libheif / crypto-js / ffmpeg，链条一路回到 `main.ts`。所以**只想转个 MP3 的用户，也要下载 HEIC 解码器（含内嵌 wasm）、JSZip、crypto-js**。实测 `performance.getEntriesByType('resource')` 确认首屏即加载 `index:2114KB + zip:95KB + ffmpeg:4KB + heif:1KB`。

对以 SEO 获客的工具站，764 KB gzip 的首屏 JS 会直接压垮 LCP/INP，prelaunch-checklist 4.1「首屏 JS 总量合理」不成立。

---

### P1-6 · 视频默认参数会主动劣化画质，且 wasm 下极慢 【静态】

`defaultOptionsFor('video')`（`src/components/OptionsPanel.ts:345-355`）与 `App.defaultOptions`（`src/App.ts:393-402`）给出 `fps: 30`、`bitrateMbps: 2`。这两者都是**非零值，即"生效"**：

- `src/engines/videoEngine.ts:82` `if (opts.fps > 0) args.push('-r', String(opts.fps))` → **所有视频被强制重定时到 30fps**。24fps 电影、25fps PAL、60fps 游戏录像全部被改帧率。`src/types.ts:60` 与 `formatRegistry.ts:319` 都注明「0 = 不指定/原始帧率」，默认值却选了 30。
- `:85-87` `if (opts.bitrateMbps > 0 && codec !== 'vp9') args.push('-b:v', '2M')` → **所有视频被压到 2 Mbps**。1080p60 或 4K 素材在 2 Mbps H.264 下会出现明显块效应。`src/types.ts:61` 同样注明「0 = 交给编码器默认」。

叠加 `:68-69` 的 `-c:v libx264 -pix_fmt yuv420p` **没有指定 `-preset`**，ffmpeg 默认 `medium`。在单线程 wasm（当前用 `@ffmpeg/core` 非 mt 版）里，`medium` 的 x264 通常是**慢于实时数十倍**的量级。用户面对的是"画质变差 + 等十分钟"的组合，而 UI 没有任何耗时预期提示。

---

### P1-7 · `buildScaleFilter` 缺 `force_divisible_by=2`，缩放后编码器报错 【静态】

`src/engines/videoEngine.ts:115`：

```ts
return `scale='min(${max},iw)':'min(${max},ih)':force_original_aspect_ratio=decrease`;
```

`force_original_aspect_ratio=decrease` 会把画面等比塞进目标盒子，**结果宽高可以是奇数**（例如 1919×1079）。而 `:69` 对 h264 强制了 `-pix_fmt yuv420p`，该像素格式要求宽高均为偶数，libx264 会报 `width not divisible by 2`。`:111` 的对象分支加了 `pad`，但 pad 的 `(ow-iw)/2` 在奇数差值下同样产生半像素问题。

正确写法是补 `force_divisible_by=2`。**用户一旦选择 720p/1080p/4K 任一预设分辨率（`:306-309` 提供的四个选项中的三个），转换就会失败**——而失败信息还会因为 P2-15 的 OOM/日志缺陷退化成无信息量的 `ERR_FFMPEG`。

---

### P1-8 · GIF 输出选项在主流浏览器中不可能成功 【静态】

`formatRegistry.ts:14` 的 `IMAGE_OUTPUT_FORMATS` 含 `gif`，`:102-108` 的矩阵把 `gif` 列为 heic/heif/jpeg/png/webp 的合法输出，`OptionsPanel` 会渲染它，`imageEngine.ts:17` 的 MIME 表也有 `gif: 'image/gif'`。

但 `src/engines/imageEngine.ts:213` 走的是 `canvas.toBlob(outCanvas, 'image/gif', undefined)`。**Chrome / Safari / Firefox 均不支持 GIF 编码**，`toBlob` 会返回 `null`（→ `:164` 抛 `ERR_IMAGE_ENCODE`）或静默降级为 PNG（→ 用户拿到一个扩展名为 `.gif` 的 PNG 文件）。

这正是 pitfall.md `:11-16` 那个坑（libheif-js 无 HEIC 编码器 → 只作输入）的**同构复现**：pitfall 的 Prevent 写的是「在格式矩阵里显式标注方向性，避免 UI 给出不可达组合」，但这条预防措施没有推广到 GIF。UI 甚至已经为它准备了提示文案（`OptionsPanel.ts:156-158`「GIF 输出为静态 GIF（取首帧）」）—— 提示了"静态"，没提示"根本编不出来"。

---

### P1-9 · HEIC/iPhone 照片 EXIF 方向丢失，输出图片旋转 90° 【静态】

`src/engines/imageEngine.ts:100-112` 用 `image.display()` 拿到 RGBA 像素后直接 `putImageData`（`:45`）。libheif-js 的 `display()` **只输出解码后的原始像素，不应用 EXIF Orientation**。iPhone 拍摄的 HEIC 几乎总带 Orientation 标记（竖拍为 6 或 8），且代码全程没有读取任何 EXIF 元数据（grep `exif` / `orientation` → 0 命中）。

后果：**用户把 iPhone 竖拍照片转成 JPG，得到的是横躺的图片**。这是 HEIC 转换场景里最高频的真实素材来源，也是最容易被立刻发现的产出错误。非 HEIC 路径（`:52` `createImageBitmap(file)`）依赖浏览器默认 `imageOrientation`，新版 Chrome/Firefox 已默认 `from-image`，Safari 行为不一致，同样需要显式指定。

---

### P2 级问题

| # | 位置 | 问题 |
|---|---|---|
| **P2-1** | `formatRegistry.ts:8` + `:406` | `webm` 同时出现在 `AUDIO_INPUT_EXTS` 与 `VIDEO_INPUT_EXTS`，`categoryOf()` 先查音频 → **`.webm` 视频被归类为音频**。配合 P2-2 必然失败 |
| **P2-2** | `audioEngine.ts:6` vs `:57-104` | 文件头注释声称「其他输入：ffmpeg 直接转码（**-vn 丢弃视频轨**）」，但 `buildAudioArgs()` **从未 push `-vn`**。含视频流的输入（如 P2-1 的 webm）转 mp3 会因容器无法承载视频流而失败。**注释与代码不符** |
| **P2-3** | `audioEngine.ts:73` vs `videoEngine.ts:46` | 同为 ADTS AAC，音频引擎用 `-f adts`，视频引擎用 `-f aac`。两个 muxer 名不总是等价，属无必要的分歧 |
| **P2-4** | `videoEngine.ts:74` | vp9 加了 `-b:v 0`（CRF 模式）但**没给 `-crf` 值**，也没有 `-deadline`/`-cpu-used`/`-row-mt` 之外的提速项 → wasm 下 VP9 编码慢到不可用 |
| **P2-5** | `videoEngine.ts:71` + `:85` | av1 分支给了 `-crf 32`，随后 `:85-87` 又追加 `-b:v 2M` → CRF 与码率约束同时生效，`-crf` 实际被架空 |
| **P2-6** | `videoEngine.ts:90` | 无 `-movflags +faststart`，mp4/mov 输出的 moov 在文件尾，网页/流式播放需完整下载才能起播 |
| **P2-7** | `videoEngine.ts` 全文 | 无 `-map` 控制。多音轨 MKV 或带字幕的 MKV 转 MP4 时，默认流选择会挑中字幕轨，mp4 容器承载失败 |
| **P2-8** | `ffmpegLoader.ts:43-46` + `ffmpegRunner.ts:59-63` | **OOM 判定形同虚设**。runner 用 `-loglevel error` 压制了输出，loader 的 log handler 只在 `import.meta.env.DEV` 下 `console.debug`、**从不累积任何日志**（注释自己写着「预留：可收集 stderr」）。`:61` 只匹配 `e.message`，而 wasm OOM 通常表现为 worker 崩溃，message 里不含 `memory/ENOMEM`。README `:174` 与 pitfall.md `:22` 都声称该机制在工作 |
| **P2-9** | `ffmpegRunner.ts:34-39` | `signal` 只在 `exec` **之前**检查两次。`@ffmpeg/ffmpeg` 0.12 的 `exec()` 无法中断（需 `terminate()` 重建实例）。**长视频转换一旦开始，取消/移除都无法让它停下**，UI 也没有任何"取消"按钮（`FileList.ts:171-188` 只提供下载/重试/移除） |
| **P2-10** | `download.ts:67-80` | `downloadZip` 把所有产物读进内存生成完整 zip，无流式；且对 mp3/mp4/jpg 等**已压缩媒体**用 `DEFLATE level 6`，纯耗 CPU 无体积收益（应用 `STORE`）。500MB 上限下极易 OOM |
| **P2-11** | `start.command:11,25` | 服务在子 shell 中 `(… &)` 脱离启动，末尾的 `wait` 立即返回 → **脚本注释「关闭本窗口即可停止服务」是假的**，python 服务会一直残留（与 pitfall.md `:32-37` 关注的问题同源，却在另一条启动路径上重演） |
| **P2-12** | `start.command:8` | `lsof -ti tcp:4173 \| xargs kill -9` **无差别 SIGKILL 任何占用 4173 的进程**，不校验进程身份。4173 正是 `vite preview` 的默认端口 → 会杀掉开发者正在跑的预览服务 |
| **P2-13** | `start.command:15-18` | `open -a "Google Chrome" --args --proxy-bypass-list=…` —— **`--args` 只在 Chrome 未运行时生效**。Chrome 已开则参数被丢弃，pitfall.md `:29` 记录的解法在最常见场景下失效 |
| **P2-14** | `taskQueue.ts:86-90` | `clearFinished()` 调 `this.notify(null as unknown as FileItem)`，而 App 的回调（`App.ts:146`）立即执行 `item.id` → **TypeError**。类型断言把 null 硬塞进非空参数。目前无人调用（死代码），一旦被接上即崩 |
| **P2-15** | `server.py:49-53` | `SimpleHTTPRequestHandler` 不处理条件请求、不发 `Cache-Control` → **每次刷新页面都从磁盘重传 32MB wasm** |
| **P2-16** | `AppShell.swift:52,128` | 回退路径硬编码 `/Users/<dev>/Documents/CODEX PROJECT/format-convertor/…`。App 二进制内含开发者用户名与绝对路径：换机器即坏，且属信息泄露 |
| **P2-17** | `AppShell.swift:35` | `config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")` —— **通过 KVC 调私有 API 放宽同源限制**。页面实际从 `http://127.0.0.1` 加载，该设置毫无必要，纯属安全面扩大 + 系统升级即碎 + App Store 拒审 |
| **P2-18** | `AppShell.swift:194-205` | `cleanupStaleServer()` 注释写「仅当进程仍在**且是 http.server** 时才杀」，代码只有 `kill(oldPid, 0) == 0`，**从不校验进程身份** → PID 复用时 SIGKILL 无辜进程。注释与代码不符 |
| **P2-19** | `AppShell.swift:163-171` | `loadPage()` 用固定 `0.6s` 延时等服务就绪，无轮询、无重试、无失败恢复。冷启动 python3 慢于 0.6s 时用户看到空白窗口，`didFailProvisionalNavigation` 只写 NSLog |
| **P2-20** | `AppShell.swift` 全文 | 无 `NSMenu`/`mainMenu` → **Mac App 里 Cmd+C / Cmd+V / Cmd+A / Cmd+X 全部失效**（NSApplication 无默认 Edit 菜单） |
| **P2-21** | `e2e-smoke.mjs:28` | 读 `r.querySelector('.row-error')`，而实际类名是 `.file-error-line`（`FileList.ts:130`）→ **错误信息永远取到空字符串**，失败时无诊断输出 |
| **P2-22** | `e2e-smoke.mjs:49-54,108` | **隐私检查逻辑反了**：只监听 `requestfailed`，即只有"向外部发请求且失败"才报警。**成功上传到第三方的请求会被判定为"✓ 未检测到外部上传请求"**。而隐私零上传正是产品核心卖点与 checklist §8.1 的验收项 |
| **P2-23** | `e2e-smoke.mjs:63,87,124` | 测试样本路径硬编码 `/Users/<dev>/Music/…`、`/Users/<dev>/Downloads/…`，缺失时 `⚠ 跳过` 并继续；`results` 为空 → `failed === 0` → **`process.exit(0)` 假绿** |
| **P2-24** | `ncm-node-test.mjs:8,12` | `import { build } from 'esbuild'`，但 **`esbuild` 未在 `package.json` 声明**（仅靠 vite 的传递依赖被提升到 node_modules 才碰巧可用）；NCM 路径硬编码且**无 `existsSync` 守卫**，缺文件直接 ENOENT 崩溃。无法进 CI |
| **P2-25** | `copy-ffmpeg-core.mjs:18-21` | 找不到 `@ffmpeg/core` 时 `console.warn` + **`process.exit(0)`** → 构建静默成功但产物无 wasm，运行时悄悄回退 CDN（`ffmpegLoader.ts:19-25`）。构建期缺件应硬失败 |
| **P2-26** | `public/robots.txt`、`public/sitemap.xml` | 仍为 `https://example.com` 占位。按现状部署会向 Google 提交指向 example.com 的 sitemap |
| **P2-27** | `index.html` | 无 `<link rel="canonical">`、无 `og:image`、无 `og:url`、无 twitter card、**无 JSON-LD**（changelog `:11` 声称 index.html「含 TDK / OG / JSON-LD 占位」）。checklist 5.8 / 5.9 为必检项 → FAIL |
| **P2-28** | `Footer.ts:13` vs `DropZone.ts:16` vs `content-plan §2.4/2.8` vs `site-spec §6.3` | 文件大小上限**四方矛盾**：FAQ 说「移动端上限 100MB」，代码恒为 500MB 且无移动端分支，content-plan 说 300MB 桌面/100MB 移动，site-spec 说 500MB |
| **P2-29** | `ncmDecrypt.ts:219-226` | 元数据（曲名/艺术家/专辑/码率）与 `albumPic` 全部解析出来后**只用于 `:297` 判定 format**，其余字段无人消费 → NCM 转 MP3 **丢失全部 ID3 标签与封面**，而保留标签通常正是用户做 NCM 转换的目的 |
| **P2-30** | `imageEngine.ts:36-48,60-72` | 全尺寸像素进 canvas，未用 `createImageBitmap(file, {resizeWidth, resizeHeight})` 在解码期缩放。3024×4032 已是 48MB RGBA + 48MB canvas；`maxDimension`（`:144-151`）在**全尺寸 canvas 建好之后**才生效，对 8000×6000 级素材仍会 OOM |
| **P2-31** | `NavBar.ts:32` | `aria-controls` 指向 `panel-audio/video/image`，**全页无对应 id 元素**（实测 `ctrlExists: false`）。design-spec §7.2 明确要求指向 tabpanel |
| **P2-32** | `styles.css:165-169` | `:focus-visible { outline: none; box-shadow: … }` —— **字面违反 design-spec §7.1「不得移除 outline」**。box-shadow 在 `overflow:hidden` 容器内会被裁掉，且 Windows 高对比度模式依赖 outline |
| **P2-33** | `styles.css:1337-1354` 等 | design-spec 要求的移动端固定底栏 `.mobile-bar`、无障碍工具类 `.sr-only`、`.dropzone.is-hover`、`.progress-bar.is-loading`、`.dropzone-icon`、`.text-btn.warn` —— **6 个类只有 CSS，TS 中 0 引用**（已 grep 确认）。§6 要求的平板档"行内按钮只留图标"、触摸目标 ≥44px 补偿均未实现（实测按钮 36/40px、`text-btn` 约 33px） |
| **P2-34** | 全项目 | 无首屏 loading / 骨架屏 / `<noscript>`。2.1MB JS + 32MB wasm 期间 `<div id="app">` 是空的。site-spec §6.2 要求的「加载转换引擎…」进度文案全库无实现 |

---

### P3 级问题（代码卫生 / 文档漂移）

| # | 位置 | 问题 |
|---|---|---|
| P3-1 | `utils/dom.ts:74-85` | `esc()` 导出但 **0 引用**（全项目走 `textContent`，本身无 XSS 风险，函数是纯死代码） |
| P3-2 | `utils/errorCodes.ts:36-38` | `parentOf()` **0 引用**；`:29-34` 的 `PARENT` 映射表随之失效 |
| P3-3 | `utils/errorCodes.ts:8-11` | `ERR_UNSUPPORTED` / `ERR_CORRUPT` / `ERR_PARSE` / `ERR_TOO_LARGE` **在任何引擎中无抛出点**（grep 确认，只有 `imageEngine.ts:54` 抛 `ERR_DECODE`）。14 个码中 4 个不可达；README `:175` 称"11 个错误码" |
| P3-4 | `OptionsPanel.ts:53-56` | `setOptions()` **0 引用**（注释称"如重试保持原参数"，但 `App.retryFile` 并未调用） |
| P3-5 | `taskQueue.ts:86-100` | `clearFinished()`、`get size()` 外部 **0 引用** |
| P3-6 | `ffmpegLoader.ts:29-31,71-73` | `getFFmpeg()`、`isFFmpegLoaded()` **0 引用** |
| P3-7 | `utils/dom.ts:49` | `paths.spinner = []` 空数组死条目；`FileList.ts:156` 实际用的是 CSS `.spinner` span |
| P3-8 | `types.ts:10` | `FileStatus.canceled` 全链路不可达（`removeFile`/`clearList` 都直接从数组移除），types.ts 自己的注释也承认「保留用于日志，实际从列表移除」。`styles.css` 亦无 `.badge.status-canceled` 规则 |
| P3-9 | `ncmDecrypt.ts:41` | `audioFormat: 'mp3'\|'flac'\|'other'` 中的 `'other'` 不可达（`:293-295` 已提前抛错） |
| P3-10 | `App.ts:389-405` | `defaultOptions()` 与 `OptionsPanel.ts:335-364` 的 `defaultOptionsFor()` **逐字重复**（App 里注释还写着"OptionsPanel 同源"）。App 版仅在 `:94` 用一次，随即被 `:119` 的 `setContext` 覆盖 → **事实上的死代码** |
| P3-11 | `audioEngine.ts:106-111` ≡ `videoEngine.ts:118-123` | `resultFrom()` 两处逐字重复 |
| P3-12 | `audioEngine.ts:108`、`videoEngine.ts:120` | `data.buffer instanceof ArrayBuffer ? data.buffer : data.slice().buffer` **忽略 `byteOffset`**：若 ffmpeg 返回大 buffer 上的视图，会多切出前置字节。直接 `new Blob([u8])` 即可（Blob 构造器正确处理 ArrayBufferView 的 offset/length）—— pitfall.md `:55` 记的坑其实有更简单的解 |
| P3-13 | `DownloadArea.ts:47,49` | 两行 `this.selBtn.disabled = selectedCount !== 1;` **完全相同**（中间只隔一条注释） |
| P3-14 | `FileList.ts:184` | `text: item.status === 'pending' \|\| item.status === 'running' ? '移除' : '移除'` —— **三元两支字面相同** |
| P3-15 | `App.ts:146` | `const it = files.find(...);    if (it) {` 两条语句挤在一行（格式未过 lint；项目无 lint 配置） |
| P3-16 | `App.ts:380-386` | `renderNavBar2()` 通过 `host.firstChild as unknown as {__setActiveTab…}` 从 DOM expando 取控制器。`renderNavBar` 返回 `void`，靠强转逃逸类型系统 —— 应直接返回控制器对象 |
| P3-17 | `formatRegistry.ts:16-37` | `MIME_MAP` **缺 `webp`** → `.webp` 输入的 `FileItem.type` 落到 `application/octet-stream`；`FORMAT_INFO` 亦缺 `webp` 条目（design-spec 抽查已确认） |
| P3-18 | `FileList.ts:99,143` | `slot` 与 `old` 是同一个 `ref.metaSlot.lastChild`，取了两次；`:137` 对游离节点 `el` 调 `replaceWith(wrap)` 属无效操作 |
| P3-19 | `styles.css:1279` 与 `:1386` | **两个独立的 `@media (max-width: 639px)` 块**；`.mobile-bar` 在 `1337/1382/1387` 定义 **3 处** |
| P3-20 | `FileList.ts:130,136` | `.file-error-line` 有 CSS，但 `.file-error-wrap` 与 `.badge-text` **TS 在用、CSS 零规则**（已 grep 确认）→ 错误行与徽标文字无布局样式 |
| P3-21 | `App.ts:367-371` | `selected` 是**跨 tab 全局** Set，而 `doneCount`/`totalFiles` 按 `filesInTab()` 统计 → 「已选 N 个」与「已完成 M 个」口径不一致 |
| P3-22 | `App.ts:262-271` | `convertAll()` 先 `filter(f => f.status==='pending')` 得 `items`，循环内又 `if (it.status === 'pending')` 重复判断 |
| P3-23 | `App.ts:146` | `files.find(f => f.id === item.id)` 是多余的：`queue.enqueue({item, …})` 传的就是同一个对象引用，`item` 即 `it` |
| P3-24 | `App.ts:338-345` | `downloadSelected()` 只处理 `picked.length === 1`，多选时**静默 no-op**。目前被 `DownloadArea.ts:47` 的 `disabled` 挡住，属防御性死分支 |
| P3-25 | `FileList.ts` | 无「全选」复选框，批量场景需逐个勾选 |
| P3-26 | `Toast.ts` | 无数量上限、不去重（`addFiles` 的 reject 循环会叠一串）、悬停不暂停 3.5s 计时；`sub` 参数全项目恒传 `undefined`（`App.ts:320`）→ `.toast-sub` 死样式 |
| P3-27 | `Toast.ts:14-18,26` | 容器与每条 toast **都带 `role` + `aria-live`** → 嵌套重复 live region，读屏会重复播报 |
| P3-28 | `NavBar.ts:33` + `dom.ts:17` | `'aria-selected': t === 'audio'` 经 `h()` 的 `v === true → setAttribute(k,'')` 处理，实测得到 `aria-selected=""`（**空串非合法值**），其余两个 tab 属性完全缺失；CSS `.tab[aria-selected="true"]` 因此初始无选中样式。初始三个 tab `tabIndex` 全为 0，roving tabindex 未生效（实测切过 tab 后才变 `0/-1/-1`） |
| P3-29 | `index.html` vs `content-plan §2.1/§3.2` | H1 冲突：content-plan 要求「全能格式转换」，实现为「拖入文件，立即转换」（`App.ts:66`）。hero 徽章文案亦与 §4.2 不一致；`pending` 徽标 content-plan 说「待转换」、实现是「排队中」（`FileList.ts:160`） |
| P3-30 | `App.ts:68`、`index.html:9,19`、`Footer.ts:27` | 「30+ 种格式」：实际输入 22 种、输出 14 种、去重后约 24 种，且同格式互转被禁 → 数字站不住 |
| P3-31 | `formatRegistry.ts:421` | site-spec §3.1 规定同格式项应「**置灰**」，实现是 `filter` **直接排除**；`OptionsPanel.ts:3` 的注释仍写着"同输入格式置灰" |
| P3-32 | `download.ts:16` | `revokeObjectURL` 固定 4s，大文件下载未开始即被回收；应监听 `a.click` 后更长窗口或改用 File System Access API |
| P3-33 | `download.ts:45-61` | `uniqueNameInZip(names, name)` 有副作用（修改传入的 Set），却命名得像纯查询函数 |
| P3-34 | `crypto-js` 依赖 | 200KB+ 的库只用了 AES-128-ECB 一处。WebCrypto 不支持 ECB，但可对 ~10 个块逐块 CBC(IV=0) 解密，或直接内置 60 行 AES-128 → 可显著减包（与 P1-5 相关） |
| P3-35 | 无 lint / 无格式化配置 | 项目无 ESLint / Prettier / stylelint。P3-13/14/15 这类重复行与格式问题本可自动拦下 |

---

## 2. 可优化项（大幅提升用户体验）

按「投入产出比」排序。前四项是我认为最该做的。

### 2.1 让转换真的能中断（当前完全不能）

`ffmpegRunner.ts:34-39` 的 `signal` 只在 `exec` 之前生效，`@ffmpeg/ffmpeg` 0.12 的 `exec()` 不可中断。用户点「移除」一个正在转的视频，ffmpeg 会继续跑到底（还叠加 P1-3 的幽灵任务）。

- 在行内提供真正的「取消」按钮，语义为 `ffmpeg.terminate()` + 重新 `load()`（代价是丢掉已加载的 wasm，但比让用户干等十分钟好）
- 或降级为"标记放弃"：任务跑完后丢弃结果，并明确告知用户"取消将在当前任务结束后生效"
- **关键是给用户一个诚实的状态**，而不是现在的"点了移除但风扇还在转"

### 2.2 给出耗时预期与进度语义

wasm 单线程视频转码通常慢于实时数十倍，而 UI 只有一个百分比。ffmpeg 的 `progress` 事件里其实带了已处理时长，`ffmpegRunner.ts:49` 只取了 `progress` 比例值。

- 用 `ffprobe`（core 内置）先读时长，把进度换算成**已用时间 / 预估剩余时间**
- 首次转换时明确提示"浏览器本地转码，1 分钟 1080p 视频约需 X 分钟"
- 落实 site-spec §6.2 要求的「加载转换引擎…」阶段文案（当前 0.2 之前的进度没有任何文字解释，用户看着 20% 卡住会以为死了——那其实是在下 32MB wasm）
- 对 >50MB 的视频，入队时就提示预期，而不是转了 5 分钟才让用户后悔

### 2.3 换成 `@ffmpeg/core-mt` + 跨域隔离头，视频转码提速数倍

当前用非 mt 版 core 是为了绕开 COOP/COEP 配置（README `:151-152` 对 libheif 也是同样思路）。但：

- **本地 App 路径加这两个头是零成本的**：`server.py` 的 `QuietHandler` 覆写 `end_headers()` 注入 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: require-corp` 即可，`start.command` 同理
- 网页路径在 deploy-guide 里把这两个头写成 Cloudflare Pages / Vercel 的 `_headers` 配置项
- 多线程 x264 在 M 系列 Mac 上通常是 **2–4 倍**的实际收益，这是本项目单点回报最大的性能改动

### 2.4 把「默认值」收敛为单一来源，一次修掉 P1-1

`formatRegistry` 的字段 schema 已经有完整 `default`，但 `OptionsPanel.fieldValue()` 只把它用于**显示**。改成 `render()` 时把所有字段的 `default` **落地写入 `this.options`**（缺失的键才补），然后：

- 删掉 `App.ts:389-405` 的 `defaultOptions()`（P3-10 的重复）
- `defaultOptionsFor()` 只保留 `format`/`codec` 这类不在字段 schema 里的键
- **P1-1 自动消失**，且未来新增字段不会再犯同类错误

### 2.5 懒加载：让首屏只下载当前 tab 需要的东西

配合修好 P1-5 的分包：

```
main.ts → App.ts（骨架 + DropZone + FileList）
        ├─ 按需 import('./engines/audioEngine')   // 含 crypto-js
        ├─ 按需 import('./engines/videoEngine')
        └─ 按需 import('./engines/imageEngine')   // 含 libheif 内嵌 wasm
JSZip 只在用户点「下载全部（ZIP）」时 import()
```

`registry.ts:5-7` 从静态 import 改为 `const ENGINES = { audio: () => import('./audioEngine'), … }` 即可，接口不变。预计首屏 JS 从 764 KB gzip 降到 **100 KB 量级**，图片 tab 的 libheif 只在真正需要时下载。

### 2.6 保留 NCM 的标签与封面

`ncmDecrypt` 已经把 `musicName / artist / album / bitrate / albumPic` 全解出来了（`:219-226`），却一个都没用。转 MP3 时通过 ffmpeg 写回去：

```
-metadata title=<musicName> -metadata artist=<artist> -metadata album=<album>
```

封面可从 NCM 的封面区读出（`:247-259` 已经算出了 `imgLen` 与偏移，只是跳过了数据），以 `-attach` + `-metadata:s:v title="Album cover"` 嵌入。**"NCM 转 MP3 保留歌曲信息"是这个功能的主要用户预期**，现在的输出是一堆无名无姓的音频文件。

### 2.7 修正视频默认值：不指定就是不指定

`fps: 30` → `fps: 0`（原始帧率），`bitrateMbps: 2` → `bitrateMbps: 0`（交给编码器默认），并给 x264 加 `-preset veryfast`（wasm 下 `medium` 与 `veryfast` 的画质差距远小于耗时差距）。**默认路径应该是"忠实转封装/轻转码"，把压码率作为用户显式选择。**

### 2.8 支持同格式转码（压缩场景）

`formatRegistry.ts:421` 把 `f === inputExt` 过滤掉了，于是 MP3→MP3 改码率、MP4→MP4 压缩都做不了。而"把视频压小一点"是格式转换站**流量最大的需求之一**，比格式互转还大。site-spec §3.1 的原意是"置灰不做无意义转换"，但同格式+不同参数恰恰是有意义的。

### 2.9 批量能力补齐

- 「全选」复选框（`FileList.ts:190-209` 目前只能逐个勾）
- 多选时 `downloadSelected()` 走 ZIP（当前 `App.ts:338-345` 只处理单选，多选静默 no-op）
- 拖入文件夹时递归展开（`DataTransferItem.webkitGetAsEntry`），HEIC 用户通常是整批相册导出

### 2.10 图片解码期缩放，避免大图 OOM

`imageEngine.ts:52` 改为 `createImageBitmap(file, { resizeWidth, resizeHeight, imageOrientation: 'from-image' })`，把 `computeTargetSize` 的计算前置到解码期。这同时解决 P1-9（EXIF 方向）与 P2-30（内存峰值）。

### 2.11 状态持久与误操作保护

- 有进行中任务时挂 `beforeunload` 拦截（刷新即丢失全部队列与 Blob 产物，对分钟级任务代价太高）
- 已完成的产物考虑落 IndexedDB，支持"转换完成后关页面、回来还能下载"

### 2.12 错误信息可诊断

现在任何失败都收敛到 `#8` 或 `ERR_UNKNOWN`。建议：

- `errorCode` 赋值前做 `typeof code === 'string' && code.startsWith('ERR_')` 校验，否则归 `ERR_UNKNOWN`（修 P0-2 的次生缺陷）
- 落实 P2-8：在 `ffmpegLoader.ts:43` 的 log handler 里维护**最后 200 行的环形缓冲**，失败时拼进 `engineError` 的 detail，让用户能复制出真正的原因
- 错误行提供「复制诊断信息」按钮（错误码 + ffmpeg 尾部日志 + UA + 文件大小），这对一个没有后端的纯前端产品是唯一可行的报障通道

### 2.13 移动端落实

design-spec §6 要求的 `.mobile-bar` 固定底栏、触摸目标 ≥44px、平板档图标化按钮，目前**只有 CSS 没有 TS**（P2-33）。移动端「单文件 100MB」的差异化上限也只在 FAQ 文案里存在（P2-28）—— 要么实现，要么把文案改成 500MB。

---

## 3. 踩坑记录复盘：有没有更好的解决办法

pitfall.md 记录了 8 个坑。**其中 4 个的解法是"补丁式"的，存在结构性更优解；2 个的预防措施没有被贯彻，导致同类问题在其他地方复现。**

### 3.1 服务残留（pitfall.md:32-37）—— 当前解法过度复杂，有更好的机制

**现状**：三重看门狗（App PID 探测为主 + ppid 变 1 + 心跳文件 15s 兜底），代价是 `AppShell.swift` 里的心跳后台线程、`beginActivity` 防 App Nap、PID 文件、`cleanupStaleServer()` 的 SIGKILL，加 `server.py` 的 30 行轮询线程。**四套机制互相兜底，本质是在补偿"没用对机制"。**

**更好的解法 A（最小改动，可删掉全部心跳/PID 代码）**：让 server.py 监听 stdin。

```python
# App 侧：proc.standardInput = Pipe() 并持有写端
# server.py 侧：
threading.Thread(target=lambda: [None for _ in sys.stdin] or os._exit(0), daemon=True).start()
```

App 退出（**包括 SIGKILL 和崩溃**）时内核关闭管道写端，server.py 的 stdin 立即读到 EOF → 退出。这是 Unix 下检测父进程死亡最可靠的机制：**零轮询、零临时文件、零 PID 复用风险、零 App Nap 顾虑**。可一次性删除：心跳文件（`AppShell.swift:96-115`）、PID 文件与 `cleanupStaleServer`（`:189-205`）、`server.py:18-46` 的整个 watchdog 函数。

**更好的解法 B（彻底消除这个问题）——不要 python 服务**：

WKWebView 有两条路可以完全不用 HTTP 服务：

1. `WKURLSchemeHandler`：注册自定义 scheme（如 `fcapp://`），Swift 侧自己应答 `Resources/web/` 下的文件。约 40 行代码，可精确设置 MIME 与 `Cache-Control`（顺带解决 P2-15 的 32MB 重传）
2. `loadFileURL(_:allowingReadAccessTo:)`：唯一障碍是 `file://` 下 ES module 被 CORS 拒；把 vite 产物改成 IIFE 单文件（`build.rollupOptions.output.format: 'iife'` + wasm 内联）即可绕过

**方案 B 的收益远超"服务残留"这一个坑**：没有端口 → 没有端口冲突与 `findFreePort`（`AppShell.swift:143-161`）；没有服务进程 → 没有看门狗；没有 HTTP → **没有系统代理拦截问题（pitfall.md:25-30 整个坑消失）**；没有 0.6s 就绪等待（P2-19）；没有 `start.command`（P2-11/12/13 三个坑一起消失）。**这是本次审计中回报最高的单项重构建议。**

### 3.2 WKWebView 文件选择框（pitfall.md:39-44）—— Prevent 条款写对了，但没执行完

pitfall 的 Prevent 原文：「只要有**上传/下载/alert** 需求，就必须实现 WKUIDelegate」。三项里只做了上传（`runOpenPanelWith`）和 alert/confirm，**下载完全没做**（P0-4）。

**更好的办法**：把这个坑升级成一张 **WKWebView 能力对照清单**，一次性补齐而不是等用户逐个报障：

| 能力 | 需要实现 | 当前 |
|---|---|---|
| `<input type=file>` | `WKUIDelegate.runOpenPanelWith` | ✅ |
| `alert()` / `confirm()` | `runJavaScriptAlertPanel` / `ConfirmPanel` | ✅ |
| `prompt()` | `runJavaScriptTextInputPanel` | ❌ |
| **文件下载** | `navigationResponse` → `.download` + `WKDownloadDelegate` | ❌ **P0-4** |
| `target=_blank` / `window.open` | `createWebViewWith` | ❌ |
| 右键菜单 | `WKUIDelegate` 的 context menu 系列 | ❌ |
| Cmd+C/V/A | `NSApp.mainMenu` 的 Edit 菜单 | ❌ **P2-20** |

**流程层面的教训**：pitfall 的 Prevent 写得很准，但缺少"落实检查"。建议 pitfall 的 Prevent 段落改成可勾选的清单形式，并在 prelaunch-checklist 里加一条"WKWebView 能力矩阵全绿"。

### 3.3 HEIC 无编码器（pitfall.md:11-16）—— 解法对，但预防措施没推广

Prevent 写的是「在格式矩阵里显式标注方向性，避免 UI 给出不可达组合」。**同一个坑在 GIF 输出上原样复现了**（P1-8）：`canvas.toBlob('image/gif')` 在主流浏览器不可能成功，但 gif 仍在 `IMAGE_OUTPUT_FORMATS` 与 `INPUT_TO_OUTPUT` 矩阵里，UI 还给它写了提示文案。

**更好的办法：把"人工维护白名单"换成"运行时能力探测"。** 白名单会随浏览器版本漂移（今天是 GIF，明天可能是 WebP 的某个特性），而探测不会：

```ts
// 启动时探一次，缓存结果
function canEncode(mime: string): Promise<boolean> {
  return new Promise(res => {
    const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
    c.toBlob(b => res(!!b && b.type === mime), mime);   // 注意校验 b.type，浏览器会静默降级为 png
  });
}
```

`outputFormatsFor()` 用探测结果过滤，不可编码的格式直接从矩阵消失（而不是"置灰 + 点了报错"）。**这条思路可推广到全项目**：`MediaRecorder` 的容器支持、`createImageBitmap` 的选项支持、WebGL 可用性，都该探不该猜。

### 3.4 ffmpeg.wasm 内存/加载（pitfall.md:18-23）—— 方向对，两件事没做完

「单实例串行 + MEMFS 用完即删 + 同源自托管」都对。两个遗留：

1. **"OOM 用正则识别"实际没实现**（P2-8）。`ffmpegRunner.ts:61` 只匹配 `e.message`，而 `:53` 用 `-loglevel error` 压制了输出、`ffmpegLoader.ts:43-46` 的 log handler 只在 DEV 下 `console.debug`（注释自己写着「预留：可收集 stderr」）。**pitfall 记录了一个未完成的修复，README:174 却把它写成了已生效的机制。** 更好的办法：log handler 里维护最后 200 行的环形缓冲，`exec` 失败时拼进 error detail 再匹配关键词。
2. **串行队列是"绕开"并发 OOM，不是"解决"内存**。真正的解法是 `@ffmpeg/core-mt`（见 §2.3）+ 输入分片。另外 MEMFS 里同时存输入和输出，实际安全上限远低于 500MB（`DropZone.ts:16`）—— 32 位 wasm 地址空间 ~2-4GB，300MB 的视频已有相当概率 OOM，而 OOM 检测又是失效的，用户只会看到 `#8`。**上限应按 category 分档并给出真实可达的数字**，而不是一个统一的 500MB。

### 3.5 本地站点被代理拦截（pitfall.md:25-30）—— 解法在最常见场景下失效

`open -a "Google Chrome" --args --proxy-bypass-list=…` 的前提是 **Chrome 未在运行**；Chrome 已开时 `--args` 被完全忽略（P2-13）。而用户机器上 Chrome 几乎总是开着的。

**更好的办法**（按优先级）：

1. **独立实例**：`open -na "Google Chrome" --args --user-data-dir="$HOME/.fc-profile" --proxy-bypass-list="127.0.0.1;localhost" URL`。`-n` 强制新实例，参数必然生效，且独立 profile 不干扰用户日常浏览器
2. **`start.command` 里用 `python3 -c` 起一个带 `--proxy-bypass` 无关的服务**并直接用 `open` 打开默认浏览器 —— 但这条路本质上治不了代理，不如放弃
3. **最彻底**：只保留 App 壳路径（WKWebView 不走系统代理），删掉 `start.command`。若采纳 §3.1 的方案 B，代理问题在两条路径上同时消失

### 3.6 DropZone 点击递归（pitfall.md:46-50）—— `stopPropagation` 是补丁，结构上可以不存在这个坑

`DropZone.ts:31` 的 `input.addEventListener('click', e => e.stopPropagation())` 能工作，但它是在**修复一个本不该存在的结构**：input 是 dropzone 的子元素，父容器代理点击。

**更好的办法**：用 `<label>` 的原生关联，递归从结构上不可能发生：

```ts
const input = h('input', { type:'file', id:'fc-file-input', class:'sr-only', multiple:true, accept });
const dz = h('label', { for:'fc-file-input', class:'dropzone', tabindex:'0', role:'button' }, […], );
container.append(input, dz);   // input 不是 dz 的子元素
```

label 的关联点击由浏览器内部转发，**不会以 click 事件冒泡回 label**，连监听器都不需要。附带收益：`accept` 更新只需改一个元素（也更容易修 P0-1）；`.sr-only` 这个 design-spec 要求但目前零使用的类（P2-33）顺便落地；`tabindex:-1`（`DropZone.ts:26`，违背 design-spec §7.2「input 保持可聚焦」）的问题也一并解决。

### 3.7 NCM 自推导算法错（pitfall.md:3-9）—— 解法对，但知识没有沉淀成可执行的防护

「有权威开源实现时先读源码再写」是正确的教训，`:6-7` 对 S 盒不 swap、密钥流周期 256、WordArray ×4 的记录也很精确。**问题是这些知识只以注释形式存在**，而唯一的验证脚本 `ncm-node-test.mjs`：

- 依赖 `/Users/<dev>/Music/` 下的私有真实文件（P2-24），别人跑不了、CI 跑不了
- 无 `existsSync` 守卫，缺文件直接崩
- 隐式依赖未声明的 `esbuild`
- **只测了一个恰好没有 `albumPic` 的短元数据样本**，因此完全没触及 P1-4 的 1024 字节窗口上限

**更好的办法**：把 pitfall 里的两个易错点变成**黄金值断言**，不需要真实 NCM 文件：

1. **密钥流表黄金值**：给定一段固定的 RC4 种子，断言 `buildKeyStreamTable(buildKeyBox(seed))` 的前 64 字节等于从 `taurusxin/ncmdump` 的输出里抓下来的常量。这一条就能永久锁死"S 盒不再 swap"这个坑
2. **WordArray 往返测试**：`wordArrayToU8(u8ToWordArray(x))` 对随机长度（含非 4 倍数）的 `x` 恒等 —— 锁死"×4"那个坑
3. **合成 NCM 样本**：用 ncmdump 的逻辑反向构造一个 ~2KB 的合法 NCM（元数据可以塞一个长的 `albumPic` URL），提交进仓库做 fixture。**这样 P1-4 那类"验证样本恰好落在安全区间"的问题才会被边界测试捕获**

### 3.8 构建期小坑（pitfall.md:52-56）—— 第三条有比"记住它"更好的解

- `dom.ts` 的 children 类型放宽：合理，已落实（`dom.ts:7,23`）
- Swift `bind()` 冲突用 `Darwin.` 前缀：合理，已落实（`AppShell.swift:154`）
- **`SharedArrayBuffer` 不能当 `BlobPart`，需 `data.slice().buffer`**：这个解法被复制到了 `audioEngine.ts:108` 和 `videoEngine.ts:120` 两处，而且 `data.buffer instanceof ArrayBuffer ? data.buffer : …` 的写法**忽略了 `byteOffset`**（P3-12）。

**更好的办法**：根本不需要碰 `.buffer`。`new Blob([uint8array])` 中，Blob 构造器接受 `ArrayBufferView` 并**正确使用其 `byteOffset` 与 `length`**（对 SharedArrayBuffer 支撑的视图同样有效，会做一次拷贝）。所以：

```ts
// 一个工具函数替代两处重复的 resultFrom
function u8ToBlob(u8: Uint8Array, mime: string): Blob { return new Blob([u8], { type: mime }); }
```

**这一条同时消掉 pitfall 记录本身、两处重复代码、以及 byteOffset 隐患。** 是"更好的解法"最干净的例子：不是记住坑，而是让坑不存在。

---

## 4. 代码简洁性与可用性评估

### 4.1 总体判断：**架构选型克制，但存在明显的"规格驱动过度"与"三处定义同一事实"**

规模数据：

| 部分 | 行数 | 评价 |
|---|---|---|
| `src/**/*.ts` | 3,331 | 对一个三类别转换器而言**是克制的** |
| `src/styles.css` | 1,427 | 偏大，含 6 个死类 + 3 处重复定义 |
| `scripts/` | 6 个脚本 / 674 行 | AppShell.swift 282 行里约 80 行是服务生命周期管理，可用 §3.1 方案 B 整体删除 |
| 运行时依赖 | 5 个 | `crypto-js` 只用了 AES-128-ECB 一处（P3-34） |

**做得好的地方（应保留）**：

- **无框架、无状态管理库、无 UI 组件库**。`h()` + `icon()` 两个工具函数（`utils/dom.ts`，共 85 行）替代了整个渲染层，对一个单页工具站是恰当的选择，没有过度工程
- **`formatRegistry.ts` 作为单一数据源驱动 UI** 的设计是正确的：格式矩阵、参数 schema、MIME 表、编码器兼容表集中一处，`OptionsPanel` 完全由 schema 驱动。这是本项目最好的抽象
- **`taskQueue` 的 Promise 链互斥**（`:25-29`）用最少的代码表达了串行语义，没有引入并发库
- **`ncmDecrypt.ts` 的注释质量**：文件头 19 行完整记录了字节布局、算法出处（taurusxin/ncmdump）、易错点。这是 pitfall 知识正确沉淀的范例
- **git 卫生干净**：`dist/`、`public/vendor/`（32MB）、`node_modules/`、`.workbuddy/`、`.remember/` 全部忽略；`git ls-files` 中 vendor/dist 命中 0
- **引擎接口统一**（`types.ts:94-96` 的 `Engine.convert(ctx)`），`registry.ts` 只有 17 行

**臃肿/失衡的地方**：

### 4.2 「同一个事实的三份副本」—— 本项目最值得收敛的抽象

默认转换参数被定义了 **三次**，且语义互不相同：

| 位置 | 作用 | 问题 |
|---|---|---|
| `App.ts:389-405` `defaultOptions()` | 供 `initialOptions` | 挂载后立即被 `setContext` 覆盖 → **事实死代码**（P3-10） |
| `OptionsPanel.ts:335-364` `defaultOptionsFor()` | 供 `setContext`/`setFormat` | 视频分支**缺** `bitrateKbps`/`sampleRateHz`/`channels` → **P1-1 的直接原因** |
| `formatRegistry.ts` 各 `OptionField.default` | 供 `fieldValue()` **显示兜底** | 只显示不回写 → **P1-1 的另一半原因** |

三份副本不仅重复，还**互相不一致**，而 P1-1 正是这个不一致的产物：显示层从第三份取值，状态层从第二份取值，两者对不上时用户看到的是 192、程序拿到的是 `undefined`。

**收敛方案**（同时修掉 P1-1 与 P3-10）：让 `formatRegistry` 的字段 schema 成为**唯一**默认值来源。`OptionsPanel.render()` 时遍历字段，把 `options[key] === undefined` 的键用 `f.default` **落地写入** options。`defaultOptionsFor()` 只保留 `format`/`codec` 这类不属于任何字段的键，`App.defaultOptions()` 整个删除。

**这是一处修改解决两个缺陷的典型例子，也是判断"是否该抽象"的正确标准：不是为了未来扩展，而是因为当前的重复已经产生了 bug。**

### 4.3 死代码与不可达路径（可安全删除约 150 行）

**导出但零引用**（grep 全 `src/` 确认）：`esc()`、`parentOf()`（含 `PARENT` 表）、`OptionsPanel.setOptions()`、`TaskQueue.clearFinished()`、`TaskQueue.size`、`getFFmpeg()`、`isFFmpegLoaded()`、`App.defaultOptions()`、`icon` 的 `spinner` 空条目、`Toast` 的 `sub` 参数。

**永不可达的枚举/分支**：`ErrorCodes` 的 `ERR_UNSUPPORTED`/`ERR_CORRUPT`/`ERR_PARSE`/`ERR_TOO_LARGE`（无抛出点）、`FileStatus.canceled`（全链路不可达，types.ts 自己的注释已承认）、`NcmDecryptResult.audioFormat` 的 `'other'`、`buildScaleFilter` 的 `typeof res === 'object'` 分支（`resolution` 实际只被赋字符串预设）、`downloadSelected()` 的多选分支。

**CSS 有、TS 无**：`.mobile-bar`（3 处定义）、`.sr-only`、`.dropzone-icon`、`.dropzone.is-hover`、`.progress-bar.is-loading`、`.text-btn.warn`、`.toast-sub`。

**这些死代码的危害不只是行数**。`ERR_UNSUPPORTED` 等 4 个码的存在让 README 能声称"11 个错误码映射为用户可读文案"（`:175`），而实际可达的只有 8 个且 `messageFor` 的 fallback 掩盖了缺口；`FileStatus.canceled` 的存在让 `taskQueue` 多了一套取消状态机，而这套状态机正是 P1-3 的现场。**未使用的抽象会掩盖未实现的功能。**

### 4.4 重复代码（逐字复制）

- `audioEngine.ts:106-111` ≡ `videoEngine.ts:118-123` —— `resultFrom()` 完全相同，且共享 P3-12 的 `byteOffset` 隐患
- `videoEngine.ts:45` 与 `audioEngine.ts:62-81` 的音频编码器选择逻辑重叠（`libmp3lame`/`pcm_s16le`/`aac` 三元 vs switch），且 `-f adts` 与 `-f aac` 分歧（P2-3）
- `imageEngine.ts:36-48` 与 `:60-72` —— HEIC 与普通图两条路径各建一次 canvas、各调一次 `encodeCanvas`，可合并为"先拿到 canvas，再统一编码"
- `DownloadArea.ts:47` 与 `:49` —— 相邻两行完全相同
- `FileList.ts:184` —— 三元表达式两支字面相同（`'移除' : '移除'`）
- `styles.css:1279` 与 `:1386` —— 两个独立 `@media (max-width:639px)` 块
- `FileList.ts:99` 的 `slot` 与 `:143` 的 `old` 是同一个值

### 4.5 类型系统的逃逸舱

`as unknown as` / `as any` 类断言在 3,331 行里出现了若干处，且**每一处都对应一个真实缺陷**：

| 位置 | 断言 | 后果 |
|---|---|---|
| `App.ts:382-385` | `host.firstChild as unknown as {__setActiveTab…}` | NavBar 控制器靠 DOM expando 传递，重排序子节点即碎（P3-16） |
| `taskQueue.ts:89` | `null as unknown as FileItem` | 回调里 `item.id` 必崩（P2-14） |
| `taskQueue.ts:54`、`App.ts:312` | `(e as {code?:string})?.code` | 把 DOMException 的数字 `.code` 当字符串错误码 → `#8`（P0-2 次生） |
| `OptionsPanel.ts:303,313` | `this.options as unknown as Record<string, unknown>` | 字段名写错编译器不报，`extractAudioFormat` 拼错也照样编译通过 |
| `formatRegistry.ts:40` 等 8 处 | `as readonly string[]` | 为了让 `.includes(ext: string)` 通过而放弃元组字面量类型检查 |

**这不是"TypeScript 严格模式的代价"，而是类型系统正在正确地报告设计问题**：`errorCode` 该是 `ErrorCode` 联合类型而非 `string`（这样 `8` 根本赋不进去）；`renderNavBar` 该返回控制器而非 `void`；`TargetOptions` 该是判别联合并按 category 收窄（现在靠 `as AudioTargetOptions` 硬转，`OptionsPanel` 只能退化成 `Record<string, unknown>`）。

### 4.6 可用性（作为产品的整体判断）

- **首次使用路径**：打开页面 → 拖入文件 → 点转换 → **立刻看到红字 `#8`**。没有 toast、没有解释、没有诊断信息。这是当前用户的完整体验
- **主打功能可达性**：`index.html` 标题承诺 NCM/HEIC/视频三件事，**只有 NCM 能进入流程**（且仍会失败于 P0-2），HEIC 与视频连文件都加不进来（P0-1）
- **绕过路径的存在与否**：P0-3（格式下拉）有一个用户不可能自己发现的绕过方式（切走再切回）；P0-1 和 P0-2 无任何绕过路径
- **文档与实现的一致性**：README 的「实测验证」段落（`:134-141`、`:157-162`）展示的是 **Node 端算法层**的成功输出，容易被读成"转换功能已验证"。changelog `:26` 诚实地写了「浏览器内完整 UI 流程待用户验收」，但 README 没有这个限定。**README 对当前状态的描述过于乐观**，尤其在"OOM 判定"（`:174`，实际未实现，P2-8）和"错误可感知"（`:175`，实际是 `#8`）两处

---

## 5. 潜在待解决的问题（整体使用性）

### 5.1 【最关键的流程问题】验证体系存在结构性盲区

三个 P0 全部落在**浏览器 UI 路径**上，而项目已有的两个验证手段都只覆盖**算法层**：

| 验证手段 | 覆盖范围 | 能否拦住 P0 |
|---|---|---|
| `ncm-node-test.mjs` | Node 端 NCM 解密（changelog `:23` 的 18ms/6.4MB 结果来自这里） | ❌ 不碰 DOM |
| `probe_ncm.py` | 只读结构探针 | ❌ |
| `npm run build` / `tsc --noEmit` | 类型与编译 | ❌ 三个 P0 都是运行时/集成问题，类型检查全绿 |
| **`e2e-smoke.mjs`** | **浏览器完整 UI 路径** | ✅ **本可拦住全部三个 P0** |

`e2e-smoke.mjs` 从未执行（changelog `:12` 与 `:26` 均记录「playwright 未安装」）。而它的设计其实是对的：`:69` 会断言"NCM 文件未能加入列表"，`:80` 的 `waitForStatus` 会在徽标出现「失败」时返回 FAIL。**如果它跑过一次，P0-1 和 P0-2 会立即暴露**（P0-3 因为脚本用 `selectOption('mp3')` 恰好选了唯一存在的选项而漏过，但它自己的 HEIC 段 `:89-92` 会因 P0-1 而超时失败）。

这个脚本自身还有三处缺陷会让它即使跑了也不够可靠：

- `:28` 读 `.row-error`，实际类名是 `.file-error-line` → 失败时错误信息恒为空（P2-21）
- `:49-54` 隐私检查只捕获 `requestfailed` → **成功的外部上传会被判为通过**（P2-22），而这是 checklist §8.1 的验收项、也是产品的核心卖点
- `:63,87` 样本文件缺失时静默跳过，`:124` `results` 为空 → `exit(0)` 假绿（P2-23）

**建议**：把 `playwright` 提为 devDependency，`npm run build && npm run test:e2e` 串成一条命令，并在 changelog 的 Verified 段落里区分「算法层验证」与「UI 路径验证」—— **本次审计暴露的根本问题不是三个 bug，而是"验证通过"的定义太宽松**。

### 5.2 性能天花板没有对用户交代

`@ffmpeg/core`（非 mt）+ x264 `medium` preset + 单线程 wasm，意味着视频转码通常**慢于实时数十倍**。产品侧完全没有任何铺垫：没有预估耗时（§2.2）、没有"建议先用小文件试"、没有 `-preset` 调优（P1-6）、没有多线程（§2.3）。用户会认定页面卡死并关闭。**这是修复 P0 之后留存率的最大杀手**，优先级应高于任何新功能。

### 5.3 500MB 上限与 wasm 内存现实的差距

`DropZone.ts:16` 的 500MB 上限是一个"写下来好看"的数字。实际约束是：32 位 wasm 地址空间 ~2-4GB，MEMFS 里同时驻留输入与输出（`ffmpegRunner.ts:48-56`），加上 `file.arrayBuffer()`（`audioEngine.ts:45`、`videoEngine.ts:37`）在 JS 堆里的又一份拷贝 —— **一个 300MB 的视频峰值可能触及 1GB 量级**。而 OOM 检测是失效的（P2-8），所以用户拿到的是 `#8` 而不是"文件太大，请降低分辨率"。

同时这个 500MB 还与另外三个数字矛盾（P2-28）：content-plan 说 300MB 桌面/100MB 移动，site-spec §6.3 说 500MB，Footer FAQ 说移动端 100MB（代码无此分支）。**需要先定一个真实可达的数字，再让四处文案和代码一致。**

### 5.4 无中断 + 无持久化 = 长任务的代价极高

- 开始一个长视频任务后无法真正停下（P2-9 + P1-3）
- 刷新页面丢失全部队列与已转换产物（Blob 只在内存），无 `beforeunload` 拦截
- 串行队列下一个失控任务会阻塞后续全部任务

对一个单任务可能耗时十分钟的产品，这三条叠加起来意味着**任何误操作的代价都是"从头再来"**。

### 5.5 隐私承诺缺可验证证据，且与 CDN 回退冲突

README `:176` 声称「全流程无任何网络上传，可用 DevTools Network 面板验证转换期间零外部请求」。但：

- `ffmpegLoader.ts:19-25` 的 CDN 回退（jsDelivr / unpkg）**本身就是外部请求**。同源 vendor 存在时不触发，可 `copy-ffmpeg-core.mjs:18-21` 缺文件时是 `exit(0)` 静默通过（P2-25）→ 构建产物可能根本没有 wasm，首屏就会向 jsDelivr 发请求
- 唯一的自动化验证（`e2e-smoke.mjs` 的隐私检查）逻辑是反的（P2-22）

**建议**：把隐私声明限定为「默认配置下零外部请求；ffmpeg core 加载失败时会向公共 CDN 请求运行时（不含用户文件）」，或者把 CDN 回退改成需要用户显式确认。同时把 `copy-ffmpeg-core.mjs` 的静默失败改成硬失败，并在 e2e 里断言"任何非 127.0.0.1 请求都算失败"。

### 5.6 部署阻断项

按现状部署会立刻出问题：

1. `robots.txt` / `sitemap.xml` 仍是 `https://example.com` 占位（P2-26）→ 向 Google 提交无效 sitemap
2. 无 `canonical` / `og:image` / JSON-LD（P2-27）→ checklist 5.8/5.9 FAIL，社交分享无缩略图
3. 32MB wasm 无缓存策略（P2-15）→ 每次访问重下；deploy-guide 提到 gzip/brotli，但 `SimpleHTTPRequestHandler` 两者都不做
4. `lastmod` 硬编码 `2026-10-17`（`sitemap.xml`），未接入构建

### 5.7 许可风险需要在公开部署前决策

README `:211-213` 已诚实标注：`@ffmpeg/core` 0.12.x 含 libx264/libx265，**整体按 GPL-2.0-or-later**。但同一份 README `:210` 写「本项目代码可自由使用」，且 index.html/内容规划明显是面向公网 SEO 部署的。

**GPL 的传染性意味着：一旦公网部署，本站全部前端源码需以 GPL 兼容许可开放。** 这与「代码可自由使用」（一个宽松得多的表述）不一致。若不接受 GPL，需要换用不含 x264/x265 的 LGPL 构建（代价是失去 H.264 编码，即失去 mp4 输出 —— 对本产品是致命的）。**这是一个必须在部署前做出的商业/法律决策，不是技术问题。**

### 5.8 macOS App 分发链路不完整

- 无代码签名与公证流程，Gatekeeper 会拦截（用户需右键打开或 `xattr -d com.apple.quarantine`）
- App 二进制内含 `/Users/<dev>/…` 绝对路径（P2-16）→ 换机器即坏
- 无 `NSMenu`（P2-20）→ Cmd+C/V/A 失效
- 无下载支持（P0-4）→ 核心功能不可用
- README `:36-42` 的重新打包步骤是 4 条手工命令（build + rsync + swiftc + cp），**没有做成 `npm run pack:mac`**，容易漏步（例如忘了 cp server.py）
- README `:28` 说 App 在 `/Applications/Format Convertor.app`，changelog `:13` 说在 `/Users/<dev>/Applications/`，`:38-41` 的命令用的是 `/Applications/` —— **三处路径不一致**

**综合判断**：macOS App 路径目前有 4 个独立缺陷（P0-4、P2-16、P2-19、P2-20），且它是 README 标注的「推荐」使用方式。若采纳 §3.1 的方案 B（`WKURLSchemeHandler` 或 file:// + IIFE 构建），可以一次性消掉 P2-15、P2-19 与整个服务生命周期复杂度，把注意力集中到 P0-4 的下载支持上。

### 5.9 工程基础设施缺口

- **无 ESLint / Prettier / stylelint**：P3-13/14/15（相邻重复行、挤在一行的语句）本可自动拦下
- **无任何测试框架**（无 vitest/jest）：§3.7 建议的黄金值断言无处安放
- **无 CI**：三个 P0 全部会被一次最基础的 e2e 拦下，但没有自动化门禁
- **`esbuild` 未声明为依赖**（P2-24）：`ncm-node-test.mjs` 靠传递依赖碰巧可用，换包管理器或 `npm i --production` 即坏
- **无 `npm run test` 脚本**：`package.json:7-14` 只有 dev/build/preview/typecheck

---

## 附录 A · 修复优先级建议

若要把产品推到"可用"，建议按此顺序（前三步之后即可开始真实用户验收）：

| 序 | 动作 | 解除的缺陷 | 预估改动量 |
|---|---|---|---|
| 1 | `setTab` 中重新渲染 DropZone（或改用 §3.6 的 label 结构 + 一个 `setCategory()` 方法） | **P0-1** | ~10 行 |
| 2 | 删除 `FileList.ts:120-121` 的冗余 `replaceChild`/`remove`；`errorCode` 赋值前加字符串校验 | **P0-2** + 次生缺陷 | ~5 行 |
| 3 | `addFiles` 末尾调用 `optionsPanel.setContext(activeTab, filesInTab().map(f=>f.ext))` | **P0-3** | 1 行 |
| 4 | `AppShell.swift` 实现 `navigationResponse` → `.download` + `WKDownloadDelegate` | **P0-4** | ~40 行 |
| 5 | `OptionsPanel.render()` 把 `field.default` 落地写入 options；删 `App.defaultOptions` | **P1-1**、P3-10 | ~15 行 |
| 6 | `TaskQueue` 加 `reset()`，`clearList` 调用它；`runNext` 开头判断 job 是否已被取消 | **P1-2**、P1-3 | ~10 行 |
| 7 | `ncmDecrypt` 头部窗口从 1024 改为按 `keyLen`+`metaLen` 动态读取 | **P1-4** | ~15 行 |
| 8 | `buildScaleFilter` 补 `force_divisible_by=2`；从输出矩阵移除 gif；视频默认 fps/bitrate 改 0 | **P1-7**、P1-8、P1-6 | ~10 行 |
| 9 | `createImageBitmap` 加 `imageOrientation:'from-image'` + 解码期缩放 | **P1-9**、P2-30 | ~10 行 |
| 10 | `registry.ts` 改动态 import；`vite.config.ts` 的 manualChunks 改成 `'libheif-js/wasm-bundle'` 或改用函数形式 | **P1-5** | ~20 行 |
| 11 | 修 `e2e-smoke.mjs` 三处缺陷并把 playwright 提为 devDependency；补 §3.7 的黄金值测试 | §5.1 流程缺口 | ~40 行 |

第 1–3 步合计约 16 行改动即可让**音频路径**端到端跑通；第 4 步让 macOS App 可用；第 5–9 步覆盖全部 P1。

## 附录 B · 审计取证方式

- **静态**：通读 `src/` 全部 18 个 TS 文件、`src/styles.css`、`scripts/` 全部 6 个脚本、`index.html`、`vite.config.ts`、`package.json`、`.gitignore`、`public/*`；对 docs/ 下 5 份规格文档做了逐条比对（含 53 项 prelaunch-checklist）
- **构建**：`npx tsc --noEmit` → exit 0；`npm run build` → exit 0，113 模块，2.10s；实测各 chunk 的 raw 与 gzip 体积；`cat` 了 `heif-*.js` 全文与 `dist/index.html` 全文；`curl` 验证 wasm 的 HTTP 状态与 `Content-Type: application/wasm`
- **运行时**：Playwright（Chromium）加载 `http://127.0.0.1:4199/`（`dist/` 静态服务），在页面内合成合法 WAV（3,244B，含完整 RIFF/fmt/data 头）、PNG、伪 MP4、伪 HEIC 样本，通过 `DataTransfer` 注入 `.dropzone input[type=file]` 并派发 `change`，完整走了「加载 → 添加文件 → 切 tab → 开提取音频 → 全部转换 → 清空列表 → 再添加再转换」路径，逐项读取 DOM 状态取证
- **grep 交叉验证**：所有"死代码"结论均以 `grep` 全 `src/` 零命中为依据；所有"CSS 有 TS 无"结论均以类名双向 grep 为依据
- **未做**：未修改任何源码文件；未执行真实 NCM/HEIC 大文件转换（缺样本文件，且 P0-1/P0-2 会使其无法进入引擎）；未在真实 macOS App 内验证 P0-4（需重编译 App，超出只读审计范围，结论基于 `AppShell.swift` 全文 grep 零命中 `WKDownload`/`navigationResponse`/`decidePolicyFor`）
