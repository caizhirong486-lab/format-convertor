# 站点规格卡 site-spec.md

> **项目**：全能格式转换（纯浏览器本地工具站）
> **文档性质**：全队唯一事实来源（Single Source of Truth），前后端（本团队只有前端）均以此实现。
> **版本**：v1.0（G0 需求确认后定稿）
> **维护人**：文构间（requirement-architect）
> **状态**：实现已落地。2026-12-02 起，§3 矩阵、§5 视频/图片默认值、§6.1 NCM 布局、§7 目录、§9 core 选择与代码对齐。NCM 字节布局以 `src/engines/ncmDecrypt.ts` 为准。

---

## 0. 项目定位与约束（不可变更）

| 项 | 内容 |
|---|---|
| 产品形态 | 单页应用（SPA），桌面 + 移动端响应式 |
| 数据流 | 全部转换在浏览器本地完成，**文件永不离开用户设备**（无任何上传行为） |
| 参考交互 | https://audio-convertor.com/ncm-to-wav/ 的拖拽上传、批量处理、目标格式选择、转换进度、一键下载 |
| 技术栈（锁定） | Vite + TypeScript + 原生 TS（无框架）；@ffmpeg/ffmpeg 0.12.x + @ffmpeg/util + @ffmpeg/core 与 core-mt 0.12.x；libheif-js（wasm-bundle）；NCM 解密见 §6.1 |
| 托管 | 静态托管（GitHub Pages / Vercel / 任意静态托管）；wasm 大文件走 CDN 或同源，见 §9 |
| 浏览器支持 | 现代 Chromium / Safari / Firefox（ES2020+，Worker 可用） |

---

## 1. 站点地图

单页 SPA，无路由。页面 = 顶栏 + 三大标签页 + 底部说明区。

```
┌────────────────────────────────────────────────────────────┐
│ 顶栏 NavBar：Logo + 站点名 + 标签切换（音频/视频/图片）        │
├────────────────────────────────────────────────────────────┤
│ ① 通用拖拽区 DropZone（跨三个 tab 共用）                     │
│ ② 文件列表 FileList（共用）                                 │
│ ③ 参数面板 OptionsPanel（随「目标格式」动态切换）             │
│ ④ 转换进度区 ProgressArea（每文件独立进度条）                │
│ ⑤ 下载区 DownloadArea（批量打包 / 单文件下载）               │
├────────────────────────────────────────────────────────────┤
│ 底部 Footer：隐私声明（本地处理不上传）+ 支持格式说明          │
└────────────────────────────────────────────────────────────┘
```

**用户主流程**：

1. 拖拽/点击选择文件 → 落入文件列表（自动校验类型、大小、重复）
2. 选择目标格式（tab 决定可选目标格式集合）→ 参数面板联动刷新默认值
3. 点击「开始转换」→ 任务入队 → 串行执行 → 每文件实时进度
4. 完成后进入「可下载」状态 → 单文件下载或「全部下载」（zip 打包，JSZip）
5. 失败文件明确显示错误码 + 用户可读文案，可移除重试

**边界情况**：
- 无文件时「开始转换」禁用
- 转换中再次点击 = 追加排队（不支持的文件类型在入队时即拦截）
- 页面刷新即中断（不持久化队列，不做断点续传——本地工具，明示提示）

---

## 2. 页面 / 组件清单

| 组件 | 文件（约定） | 职责 |
|---|---|---|
| `App` | `src/App.ts` | 根组件，装配顶栏/标签/拖拽区/列表/面板/进度/下载；持有全局状态 |
| `NavBar` | `src/components/NavBar.ts` | 品牌区 + 三个 tab 切换（activeTab 状态提升到 App） |
| `DropZone` | `src/components/DropZone.ts` | 拖拽上传 + 点击打开文件选择器；过滤不支持的扩展名；触发 `filesAdded` 回调 |
| `FileList` | `src/components/FileList.ts` | 渲染 FileItem[]：文件名/大小/类型/状态徽标/进度条/移除按钮/下载按钮；支持勾选下载 |
| `OptionsPanel` | `src/components/OptionsPanel.ts` | 目标格式选择器 + 参数表单；字段来自 `formatRegistry`，随目标格式重渲染 |
| `ProgressArea` | `src/components/ProgressArea.ts` | 汇总队列状态：进行中/排队中/成功/失败计数 + 整体进度 |
| `DownloadArea` | `src/components/DownloadArea.ts` | 单文件下载、勾选批量下载、全部下载（JSZip 打包） |
| `Toast` | `src/components/Toast.ts` | 轻提示：队列已满、格式不支持、转换完成等（复用 ErrorCodes 文案） |
| `Footer` | `src/components/Footer.ts` | 隐私声明 + 支持格式速览 |

**引擎与工具模块（非 UI）**：

| 模块 | 文件（约定） | 职责 |
|---|---|---|
| `FileItem` 类型 | `src/types.ts` | 全站数据类型定义（§4） |
| `formatRegistry` | `src/engines/formatRegistry.ts` | 格式支持矩阵 + 参数 Schema（§3、§5），单一数据源 |
| `audioEngine` | `src/engines/audioEngine.ts` | ffmpeg 音频转码 + NCM 解密入口 |
| `videoEngine` | `src/engines/videoEngine.ts` | ffmpeg 视频转码 + 抽音轨 |
| `imageEngine` | `src/engines/imageEngine.ts` | libheif 解码 HEIC/HEIF → canvas → 编码（toBlob） |
| `ncmDecrypt` | `src/engines/ncmDecrypt.ts` | NCM 解密。魔数 `CTENFDAM`，密钥流周期 256，不是标准 RC4 PRGA（§6.1） |
| `ffmpegLoader` | `src/engines/ffmpegLoader.ts` | 单实例懒加载；取消时 terminate worker |
| `ffmpegRunner` | `src/engines/ffmpegRunner.ts` | MEMFS 读写、进度节流、OOM 判定 |
| `coreSources` | `src/engines/coreSources.ts` | 按是否跨域隔离选择单线程或 `vendor/mt` |
| `taskQueue` | `src/engines/taskQueue.ts` | 串行任务队列（Promise 链），驱动进度回调 |
| `download` | `src/utils/download.ts` | Blob → 下载；JSZip 批量打包 |
| `errorCodes` | `src/utils/errorCodes.ts` | 错误码 → 用户文案映射（§8） |

---

## 3. 功能清单 —— 格式支持矩阵

### 3.1 音频（tab: audio）

| 输入 \ 输出 | mp3 | wav | flac | aac | ogg | opus |
|---|---|---|---|---|---|---|
| **ncm** | ✅* | ✅* | ✅* | ✅* | ✅* | ✅* |
| mp3 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| wav | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| flac | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| aac | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| m4a | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| ogg | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| opus | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

> ✅* = NCM 先解密成内嵌的 MP3 或 FLAC，再按目标格式决定直通还是 ffmpeg（见 §6.1）。
> 对角线的 ✅ 是同格式重编码，由 `outputFormatsFor()` 在矩阵列之外补上：该格式本身能作为本类别输出才给自环。`INPUT_TO_OUTPUT` 里不手写这 20 条。
> NCM / HEIC / GIF 没有编码器，AVI / M4V / M4A 只是输入容器，它们没有自环。
> **webm 只进视频 tab。** `categoryOf()` 先查音频，若把 webm 同时放进音频扩展名，视频文件会被当成音频（P2-1）。抽 webm 音轨走视频页的「提取音频」。

### 3.2 视频（tab: video）

| 输入 \ 输出 | mp4 | webm | mkv | mov | 提取音频(mp3/wav/aac) |
|---|---|---|---|---|---|
| mp4 | ✅ | ✅ | ✅ | ✅ | ✅ |
| mov | ✅ | ✅ | ✅ | ✅ | ✅ |
| mkv | ✅ | ✅ | ✅ | ✅ | ✅ |
| webm | ✅ | ✅ | ✅ | ✅ | ✅ |
| avi | ✅ | ✅ | ✅ | ✅ | ✅ |
| m4v | ✅ | ✅ | ✅ | ✅ | ✅ |

> avi / m4v 没有自环：它们不在 `VIDEO_OUTPUT_FORMATS` 里。mp4 / webm / mkv / mov 的对角线由 `outputFormatsFor()` 补上。

> 「提取音频」是 mp4/webm/mkv/mov/avi/m4v 输入的通用动作，输出 mp3/wav/aac（复用音频参数面板）。

### 3.3 图片（tab: image）

| 输入 \ 输出 | jpeg | png | webp |
|---|---|---|---|
| **heic** | ✅ | ✅ | ✅ |
| **heif** | ✅ | ✅ | ✅ |
| jpeg | ✅ | ✅ | ✅ |
| png | ✅ | ✅ | ✅ |
| webp | ✅ | ✅ | ✅ |
| gif | ✅ | ✅ | ✅ |

> **HEIC/HEIF 仅作为输入**（libheif-js 解码 → canvas）。不提供 HEIC 输出。
> **GIF 仅作为输入**，取第一帧。主流浏览器的 `canvas.toBlob('image/gif')` 不能编码 GIF，所以 `IMAGE_OUTPUT_FORMATS` 里没有 gif。jpeg / png / webp 的对角线由 `outputFormatsFor()` 补上。

---

## 4. 接口契约表（唯一契约，字段名/类型前后端必须照此实现）

### 4.1 核心数据模型 `FileItem`

```ts
// src/types.ts
export type FileStatus =
  | 'pending'    // 已入队，等待转换
  | 'running'    // 转换中
  | 'done'       // 转换成功，可下载
  | 'error'      // 转换失败，见 errorCode
  | 'canceled';  // 用户移除（保留用于日志，实际从列表移除）

export interface FileItem {
  id: string;                 // 唯一 id（crypto.randomUUID()）
  name: string;               // 原始文件名（含扩展名）
  size: number;               // 字节数
  type: string;               // MIME，如 'audio/ncm'；未知用 'application/octet-stream'
  ext: string;                // 小写扩展名，如 'ncm'
  category: 'audio' | 'video' | 'image';  // 按扩展名归类（归入当前 tab 类别）
  status: FileStatus;         // 见上
  progress: number;           // 0~1，转换进度（ffmpeg progress 或解码百分比）
  errorCode: string | null;   // 失败时错误码（见 §8），null = 无错误
  input: File;                // 原始 File 对象（本地引用，不上传）
  output: {
    blob: Blob | null;        // 转换结果；done 后非 null
    name: string;             // 输出文件名：{原名去扩展名}.{targetExt}
    ext: string;              // 目标扩展名（小写）
    mime: string;             // 目标 MIME
    size: number;             // 输出字节数
  } | null;
  targetOptions: TargetOptions; // 转换参数快照（见 §5），开始转换时冻结
  queuedAt: number;           // 入队时间戳
  startedAt: number | null;   // 开始转换时间戳
  finishedAt: number | null;  // 完成/失败时间戳
}
```

### 4.2 目标参数 `TargetOptions`（联合类型，按 category 区分）

```ts
export type TargetOptions =
  | AudioTargetOptions
  | VideoTargetOptions
  | ImageTargetOptions;

export interface AudioTargetOptions {
  format: AudioOutputFormat;          // 'mp3'|'wav'|'flac'|'aac'|'ogg'|'opus'
  bitrateKbps: number;                // 比特率 kbps（wav 忽略；flac 用 lossless 恒量）
  sampleRateHz: number;               // 采样率：8000|16000|22050|24000|32000|44100|48000
  channels: 1 | 2;                    // 声道：1=单声道, 2=立体声
  gainDb: number;                     // 音量增益 dB（-12 ~ +12，0=不变）
}

export interface VideoTargetOptions {
  format: VideoOutputFormat;          // 'mp4'|'webm'|'mkv'|'mov'
  extractAudio: boolean;              // true 时输出音频文件，忽略其余字段
  extractAudioFormat: 'mp3' | 'wav' | 'aac'; // extractAudio=true 时生效
  resolution: VideoResolution;               // 'original'|'720p'|'1080p'|'4k'；只开放预设档，按最长边等比缩放
  fps: number;                        // 0 = 不指定，沿用源帧率；否则 24/25/30/60
  bitrateMbps: number;                // 视频码率 Mbps（0 = 交给编码器默认）
  codec: 'h264' | 'vp8' | 'vp9' | 'av1' | 'auto'; // 编码器；auto=按容器默认
}

export interface ImageTargetOptions {
  format: ImageOutputFormat;          // 'jpeg'|'png'|'webp'（无 gif：浏览器不能编码）
  quality: number;                    // 0~1（jpeg/webp 生效；png 忽略）
  scaleMode: 'none' | 'percent' | 'fixedWidth' | 'fixedHeight';
  scaleValue: number;                 // percent: 1~200(%); fixedWidth/fixedHeight: 像素值
  keepAspect: boolean;                // fixedWidth/fixedHeight 时是否等比
  maxDimension: number;               // 限制最长边像素（0=不限）
}
```

### 4.3 引擎接口（统一签名）

```ts
// 所有引擎返回 Promise<EngineResult>，内部通过 onProgress 回调上报进度
export interface EngineResult {
  blob: Blob;
  ext: string;        // 目标扩展名
  mime: string;
  size: number;
}

export interface EngineContext {
  file: File;                         // 输入文件
  itemId: string;                     // FileItem.id（用于日志）
  targetOptions: TargetOptions;       // 冻结的参数快照
  onProgress: (ratio: number) => void; // 0~1，可被多次调用（ffmpeg progress 每 ~0.5s）
  signal: AbortSignal;                // 取消/中断信号
}

// audioEngine.convert(ctx)：
//   - 若输入为 ncm：decryptNcm → 得到内嵌 mp3/flac；同格式且不必补 FLAC 标签时直接输出，否则 ffmpeg 转码
//   - 其余：ffmpeg 直接转码（-vn 丢弃视频轨）
export declare function convert(ctx: EngineContext): Promise<EngineResult>;

// videoEngine.convert(ctx)：
//   - extractAudio=true：ffmpeg -vn 抽音轨 → 音频目标格式
//   - 否则：ffmpeg 视频转码（含滤镜 scale/fps/码率/编码器参数）
export declare function convert(ctx: EngineContext): Promise<EngineResult>;

// imageEngine.convert(ctx)：
//   - heic/heif 输入：libheif decode → ImageBitmap → canvas（含缩放）→ toBlob
//   - 其他：ImageBitmap(from Blob) → canvas（含缩放）→ toBlob
export declare function convert(ctx: EngineContext): Promise<EngineResult>;
```

> 三个引擎统一命名导出 `convert`，由 `src/engines/registry.ts` 按 `item.category` 分发：
> `engineFor(category): { convert }`。

### 4.4 队列接口 `TaskQueue`

```ts
export interface QueueStats {
  total: number;      // 队列总任务数
  running: number;    // 当前执行中（0 或 1，恒为串行）
  waiting: number;    // 等待中
  done: number;
  failed: number;
}

export class TaskQueue {
  enqueue(item: FileItem, ctx: EngineContext): void; // 入队即开始调度
  onUpdate(cb: (stats: QueueStats, item: FileItem) => void): void; // 状态/进度变化通知
  cancel(itemId: string): void;       // 取消单个（AbortController.abort）
  clearFinished(): void;              // 清空 done/error 项
  get size(): number;
}
```

**串行约束（硬性）**：@ffmpeg/ffmpeg 是**单实例**，同一时刻只能有一个转换在跑。任务队列用 Promise 链保证严格串行（后一个任务在前一个 resolve 后才启动），引擎加载（ffmpeg 首次 load）也作为队列的第一个「任务」处理。

---

## 5. 参数模型（参数 Schema）

`src/engines/formatRegistry.ts` 导出 `formatOptionsSchema: Record<string, OptionField[]>`，OptionsPanel 据此动态渲染。

```ts
export interface OptionField {
  key: keyof TargetOptions;      // 绑定字段名
  label: string;                 // 中文标签
  kind: 'select' | 'number' | 'range' | 'checkbox' | 'toggle';
  options?: { value: string | number; label: string }[];
  min?: number;                    // number/range 下限
  max?: number;                    // number/range 上限
  step?: number;                   // number/range 步进
  default: string | number | boolean; // 默认值
  hint?: string;                   // 辅助文案（如「wav 无损，比特率不生效」）
}
```

### 5.1 音频参数表（audio tab）

#### 音频通用字段（全部输出格式共有）

| 字段 key | 类型 | 取值范围 | 默认值 | 说明 |
|---|---|---|---|---|
| `bitrateKbps` | number | 见各格式 | 见各格式 | wav/flac 恒无损，忽略 |
| `sampleRateHz` | number | 8000/16000/22050/24000/32000/44100/48000 | 44100 | opus 内部强制 48000 |
| `channels` | 1 \| 2 | 1=单声道, 2=立体声 | 2 | 声道数 |
| `gainDb` | number | -12 ~ +12（步进 1） | 0 | 增益；0=不追加 `-af volume` 滤镜 |

#### 各目标格式明细表

**mp3**（编码器 `libmp3lame`，容器 mp3）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| bitrateKbps | 192 | 64~320（步进 32 可选手动输入） | `-b:a {k}k` |
| sampleRateHz | 44100 | 通用集 | `-ar {hz}` |
| channels | 2 | 1/2 | `-ac {n}` |
| gainDb | 0 | -12~+12 | `-af volume={db}dB` |

**wav**（编码器 `pcm_s16le`，容器 wav，无损恒量）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| bitrateKbps | — | 不生效（隐藏，恒 PCM 16bit） | — |
| sampleRateHz | 44100 | 通用集 | `-ar {hz}` |
| channels | 2 | 1/2 | `-ac {n}` |
| gainDb | 0 | -12~+12 | `-af volume={db}dB` |

**flac**（编码器 `flac`，容器 flac，无损恒量，压缩级固定 5）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| bitrateKbps | — | 不生效（隐藏） | — |
| sampleRateHz | 44100 | 通用集 | `-ar {hz}` |
| channels | 2 | 1/2 | `-ac {n}` |
| gainDb | 0 | -12~+12 | `-af volume={db}dB` |

**aac**（编码器 `aac`，容器 adts/mp4a）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| bitrateKbps | 192 | 32~320 | `-b:a {k}k` |
| sampleRateHz | 44100 | 通用集 | `-ar {hz}` |
| channels | 2 | 1/2 | `-ac {n}` |
| gainDb | 0 | -12~+12 | `-af volume={db}dB` |

**ogg**（容器 ogg，编码器 `libvorbis`）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| bitrateKbps | 192 | 32~320 | `-b:a {k}k` |
| sampleRateHz | 44100 | 通用集 | `-ar {hz}` |
| channels | 2 | 1/2 | `-ac {n}` |
| gainDb | 0 | -12~+12 | `-af volume={db}dB` |

**opus**（编码器 `libopus`，内部固定 48000Hz）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| bitrateKbps | 128 | 16~512 | `-b:a {k}k` |
| sampleRateHz | 48000 | 恒 48000（隐藏，采样率控件禁用） | `-ar 48000` |
| channels | 2 | 1/2 | `-ac {n}` |
| gainDb | 0 | -12~+12 | `-af volume={db}dB` |

> 采样率可选集：8000 / 16000 / 22050 / 24000 / 32000 / 44100 / 48000

### 5.2 视频参数表（video tab）

#### 视频通用字段

| 字段 key | 类型 | 取值范围 | 默认值 | 说明 |
|---|---|---|---|---|
| `extractAudio` | boolean | — | false | true 时忽略其余字段，输出音频文件 |
| `extractAudioFormat` | 'mp3'\|'wav'\|'aac' | — | 'mp3' | 仅 extractAudio=true 生效 |
| `resolution` | 'original'\|'720p'\|'1080p'\|'4k' | 最长边 1280/1920/3840 | 'original' | 下拉只有这四档，自定义宽高未开放；等比由 scale 滤镜 `force_original_aspect_ratio=decrease` 保证，`force_divisible_by=2` 兜住 yuv420p |
| `fps` | number | 0（原始）/24/25/30/60 | **0** | 0 = 不指定，交给 ffmpeg 沿用源帧率（select 里显示为「原始帧率」） |
| `bitrateMbps` | number | 0~8（步进 0.5） | **0** | 0 = 交给编码器默认（`-b:v` 省略）。range 右侧读数命中 0 时显示「交给编码器默认」而不是「0Mbps」（`OptionField.sentinel` + `rangeLabel`） |
| `codec` | 'auto'\|'h264'\|'vp8'\|'vp9'\|'av1' | 与容器兼容组合 | 'auto' | 见下方兼容矩阵 |

#### 各目标格式明细表

**mp4**（容器 mp4；视频编码器 libx264 或 libaom-av1，音频恒 aac）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| resolution | original | original/720p/1080p/4k | original 省略滤镜；其余见 `buildScaleFilter` |
| fps | 0 | 0/24/25/30/60 | `-r {n}`（0 省略，沿用源帧率） |
| bitrateMbps | 0 | 0~8 | `-b:v {m}M`（0 省略，交给编码器） |
| codec | auto → h264 | auto/h264/av1 | h264：`-c:v libx264 -preset veryfast -pix_fmt yuv420p`；av1：`-c:v libaom-av1 -cpu-used 4 -crf 32` |

**webm**（容器 webm；编码器 libvpx/libvpx-vp9/libaom-av1，音频恒 libopus）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| resolution | original | original/720p/1080p/4k | 同 mp4 |
| fps | 0 | 0/24/25/30/60 | `-r {n}`（0 省略） |
| bitrateMbps | 0 | 0~8 | vp9/av1 走 CRF，不追加 `-b:v` |
| codec | auto → vp9 | auto/vp8/vp9/av1 | vp9：`-c:v libvpx-vp9 -row-mt 1 -crf 32 -deadline good -cpu-used 4` |

**mkv**（容器 mkv；视频编码器 libx264 或 libaom-av1，音频恒 aac）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| resolution | original | original/720p/1080p/4k | 同 mp4 |
| fps | 0 | 0/24/25/30/60 | `-r {n}`（0 省略） |
| bitrateMbps | 0 | 0~8 | `-b:v {m}M`（0 省略；av1 走 CRF 时不追加） |
| codec | auto → h264 | auto/h264/av1 | 同 mp4 |

**mov**（容器 mov；编码器 libx264，音频恒 aac）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| resolution | original | original/720p/1080p/4k | 同 mp4 |
| fps | 0 | 0/24/25/30/60 | `-r {n}`（0 省略） |
| bitrateMbps | 0 | 0~8 | `-b:v {m}M`（0 省略） |
| codec | auto → h264 | auto/h264 | `-c:v libx264 -preset veryfast -pix_fmt yuv420p` |

**提取音频**（`extractAudio=true`，`-vn` 抽音轨）

| 字段 key | 默认值 | 范围 | ffmpeg 映射 |
|---|---|---|---|
| extractAudioFormat | mp3 | mp3/wav/aac | `-f {ext}` + 对应音频参数 |
| bitrateKbps | 192 | 见音频表 | `-b:a {k}k`（wav 忽略） |
| sampleRateHz | 44100 | 通用集 | `-ar {hz}` |
| channels | 2 | 1/2 | `-ac {n}` |

#### 编码器 × 容器兼容矩阵（Schema 据此禁用不兼容组合）

| 编码器 \ 容器 | mp4 | webm | mkv | mov |
|---|---|---|---|---|
| h264 (libx264) | ✅ | ❌ | ✅ | ✅ |
| vp8 (libvpx) | ❌ | ✅ | ✅ | ❌ |
| vp9 (libvpx-vp9) | ❌ | ✅ | ✅ | ❌ |
| av1 (libaom-av1) | ✅ | ✅ | ✅ | ❌ |
| auto | h264+aac | vp9+opus | h264+aac | h264+aac |

- 分辨率：原始 / 预设 720p / 1080p / 4K（按最长边等比，`force_divisible_by=2`）。没有自定义宽高。
- 帧率：原始(0) / 24 / 25 / 30 / 60
- 码率：0（默认交给编码器）~ 8 Mbps，步进 0.5
- 复用器必须写 `-f`。MEMFS 里的输出文件名是没有扩展名的 `output`，ffmpeg 不会从文件名猜容器。mp4 / webm / mov 的复用器同名，mkv 是 `matroska`。

### 5.3 图片参数表（image tab）

#### 图片通用字段

| 字段 key | 类型 | 取值范围 | 默认值 | 说明 |
|---|---|---|---|---|
| `quality` | number | 0.1~1（步进 0.1） | 0.9 | jpeg/webp 生效；png 忽略（隐藏） |
| `scaleMode` | 'none'\|'percent'\|'fixedWidth'\|'fixedHeight' | — | 'none' | 缩放方式 |
| `scaleValue` | number | percent: 1~200；fixedWidth/fixedHeight: 1~7680 | 100 | 与 scaleMode 联动 |
| `keepAspect` | boolean | — | true | fixedWidth/fixedHeight 时是否等比 |
| `maxDimension` | number | 0~7680（0=不限） | 0 | 最长边限制，>0 等比缩小 |

#### 各目标格式明细表

**jpeg**（MIME `image/jpeg`；无 alpha，背景填白）

| 字段 key | 默认值 | 范围 | 说明 |
|---|---|---|---|
| quality | 0.9 | 0.1~1 | `canvas.toBlob(cb, 'image/jpeg', q)` |
| scaleMode | none | 四选一 | 缩放方式 |
| scaleValue | 100 | 1~200（percent）/ 1~7680（fixed） | 缩放值 |
| keepAspect | true | — | 等比 |
| maxDimension | 0 | 0~7680 | 最长边限制 |

**png**（MIME `image/png`；保留 alpha，无损）

| 字段 key | 默认值 | 范围 | 说明 |
|---|---|---|---|
| quality | — | 隐藏（恒无损） | `canvas.toBlob(cb, 'image/png')` |
| scaleMode | none | 四选一 | 缩放方式 |
| scaleValue | 100 | 1~200 / 1~7680 | 缩放值 |
| keepAspect | true | — | 等比 |
| maxDimension | 0 | 0~7680 | 最长边限制 |

**webp**（MIME `image/webp`；保留 alpha）

| 字段 key | 默认值 | 范围 | 说明 |
|---|---|---|---|
| quality | 0.9 | 0.1~1 | `canvas.toBlob(cb, 'image/webp', q)` |
| scaleMode | none | 四选一 | 缩放方式 |
| scaleValue | 100 | 1~200 / 1~7680 | 缩放值 |
| keepAspect | true | — | 等比 |
| maxDimension | 0 | 0~7680 | 最长边限制 |

GIF 不在输出表里。输入 GIF 时 `createImageBitmap` 取第一帧，再按上面三种格式编码。

- 尺寸缩放：不缩放 / 百分比(1~200%) / 固定宽度 / 固定高度（等比开关，默认开）
- 最长边限制：0 = 不限，>0 时按最长边等比缩小

---

## 6. 转换流水线设计

### 6.1 NCM 解密 → ffmpeg（音频）

布局与密钥流以 `src/engines/ncmDecrypt.ts` 文件头注释和 `buildKeyStreamTable()` 为准。本节按那份实现改写。不要改回标准 RC4 PRGA，也不要把魔数写成 `NCME`。

**固定常量（与代码一致，勿改）**：

| 常量 | 值 | 用途 |
|---|---|---|
| 文件魔数 | `CTENFDAM`（8 字节） | 不符 → `ERR_NCM_NOT_NCM` |
| 音频主密钥 | `687A4852416D736F356B496E62617857` | AES-128-ECB 解密钥块 |
| 元数据主密钥 | `2331346C6A6B5F215C5D2630553C2728` | AES-128-ECB 解元数据 |
| 密钥块 XOR | `0x64` | 密钥块逐字节异或 |
| 密钥块前缀 | `neteasecloudmusic`（17B） | 有此前缀则剥掉，剩余整段做 RC4 种子；无前缀时整段做种子 |
| 元数据块 XOR | `0x63` | 元数据块逐字节异或 |
| 元数据前缀 | `163 key(Don't modify):`（22B） | 剥掉后是 base64 |
| JSON 前缀 | `music:`（6B） | AES 解出后剥掉得到 JSON |

**文件布局**（小端）：

| 位置 | 字段 | 处理 |
|---|---|---|
| `[0:8]` | 魔数 `CTENFDAM` | 校验 |
| `[8:10]` | 2 字节 | 跳过 |
| `[10:14]` | 4 字节 `keyLen` | 动态读取。真实样本是 144，不是固定 128 |
| `[14:14+keyLen]` | 密钥块 | XOR `0x64` → AES-128-ECB → 去填充 → 剥前缀 → RC4 种子 |
| 随后 | 4 字节 `metaLen` + 元数据 | XOR `0x63` → 剥前缀 → base64 → AES-128-ECB → 剥 `music:` → JSON。解析失败把 metadata 置空，不挡住音频 |
| 随后 | 封面区 | 跳 5 字节（CRC32 与 image version）→ `coverFrameLen` 4 字节 → `imgLen` 4 字节 → 图片 `imgLen` 字节 → 再跳过帧内剩余 |
| 剩余 | 加密音频流 | 用周期 256 的密钥表 XOR |

**密钥流（不是标准 RC4 PRGA）**：

KSA 与标准 RC4 相同，S 盒生成后不再 swap。解密按下标查表，周期固定 256，实现预计算 256 字节后循环复用：

```
j = (i + 1) & 0xff
plain[i] = cipher[i] ^ S[(S[j] + S[(S[j] + j) & 0xff]) & 0xff]
```

音频主体始终按 4MB 分块读，不把整个文件一次 `arrayBuffer()`。

**解密之后**：

- 头部是 `fLaC` → flac；`ID3` 或 `0xFFEx` 帧同步 → mp3；都不是 → `ERR_NCM_DECRYPT`
- `canPassthrough`：目标格式与探测格式相同，且（是 MP3，或没有可写的曲名/封面）时直接输出。MP3 用 `writeId3` 写标签和封面。FLAC 只要有元数据可写就走 ffmpeg，避免静默丢掉曲名和封面
- 其余走 `audioEngine` 的 ffmpeg 参数。封面只在目标是 FLAC 时用 `attached_pic` 附上

### 6.2 音频/视频通用 ffmpeg 流程

```
开始转换
  → ensureFFmpeg()：懒加载单实例（首次显示"加载转换引擎…"进度，队列第 1 位）
      ├─ new FFmpeg()（单例，模块级缓存，进程内仅此一个实例）
      ├─ on('log')：解析转码信息；on('progress') → onProgress(ratio)
      └─ load({ coreURL, wasmURL })：@ffmpeg/core 0.12.x + @ffmpeg/util（CDN 地址见 §9）
  → await ffmpeg.writeFile('input', await file.arrayBuffer())
  → 组装 args（参数映射见 §5；-y 覆盖、-hide_banner、-loglevel error）
  → await ffmpeg.exec(args)   // 失败抛错 → 映射 ERR_FFMPEG / ERR_FFMPEG_OOM
  → const data = await ffmpeg.readFile('output')
  → await ffmpeg.deleteFile('input'); await ffmpeg.deleteFile('output')   // 清理 wasm MEMFS
  → 组装 Blob → EngineResult
```

**单实例串行（硬性约束）**：@ffmpeg/ffmpeg 为**单实例**，同一时刻仅允许一个 `exec` 运行。

- 懒加载：`ffmpegLoader.ts` 模块级缓存实例与加载 Promise；首次转换触发 `load()`，此后复用
- 串行队列：`TaskQueue` 用 Promise 链实现互斥（`chain = chain.then(run)`），后一任务严格等前一任务 resolve 后再启动
- 引擎加载也作为队列的首个「任务」，保证加载期间无任务并发进入
- 选哪一份 core 由 `src/engines/coreSources.ts` 的 `pickCoreSources()` 决定：页面处于跨域隔离（`crossOriginIsolated` 且有 `SharedArrayBuffer`）时只用同源 `vendor/mt/`（多线程）；否则「同源单线程 → jsDelivr → unpkg」。隔离环境下没有 CDN 回退，因为 COEP 会拦住没有 CORP 头的跨域 wasm。
- H.264 默认 `-preset veryfast`。不写 preset 时 ffmpeg 用 medium，单线程 wasm 下慢一个数量级。
- 真取消靠 `resetFFmpeg()` 杀掉 worker。`exec` 的 AbortSignal 只拒绝 Promise，停不掉 wasm。

### 6.3 内存管理（大文件处理）

ffmpeg.wasm 运行在 WebAssembly 线性内存（MEMFS）上，**整个输入+输出文件都驻留内存**，这是本项目的最大内存风险点。约定如下：

| 策略 | 约定 |
|---|---|
| 输入写盘 | `writeFile('input', buf)` 一次写入（`buf` 为 `file.arrayBuffer()`）；超上限前端拦截（`ERR_TOO_LARGE`）。上限按类别分档：`MAX_FILE_SIZE_BY_CATEGORY` 桌面 音视频 300MB / 图片 100MB，窄屏 100MB / 50MB。**依据是内存模型不是好看数字**：MEMFS 同时驻留输入+输出，`arrayBuffer()`/`readFile()` 又各拷一份 → 峰值 ≈ 4× 输入，wasm32 实际可用堆约 1.5GB（审计 §5.3 推翻的正是过去那个统一的 500MB） |
| 输出读盘 | `readFile('output')` 返回 `Uint8Array` → `new Blob([buf])`；Blob 由浏览器管理内存，不在 wasm 堆 |
| 用完即清 | 每个任务结束后 `deleteFile('input')` + `deleteFile('output')`（放在 `finally` 中，失败也执行），防止 MEMFS 累积撑爆 wasm 堆 |
| 失败清理 | exec 抛错时同样走 finally 清理，再映射错误码 |
| NCM 中间流 | 解密出的中间 Blob 不落 wasm 堆，仅在其被 `writeFile` 写入前短暂持有；解密分块进行（§6.1） |
| 图片引擎 | 不经 ffmpeg，canvas 位图由浏览器 GC 管理；解码后立即 `close()` 掉 ImageBitmap 释放 GPU/CPU 内存 |
| 并行上限 | 无（串行天然限流）；队列等待中的项不持有文件内容引用（只持 File 对象句柄），不额外占内存 |

**OOM 判定**：异常 message 与本任务 ffmpeg 日志尾部一起匹配 `out of memory` / `ENOMEM` / `cannot enlarge memory` / `unreachable` 等 → `ERR_FFMPEG_OOM`，否则 `ERR_FFMPEG`。取消判定在 OOM 之前。

### 6.4 HEIC/HEIF → canvas → 编码（图片）

```
File(heic/heif)
  → libheif decode（主线程，libheif-js wasm-bundle 子路径：'libheif-js/wasm-bundle'，wasm 内嵌、零配置）
      ├─ HeifDecoder.decode(file) → 取第一帧 image
      ├─ 解析 8bit 或 16bit → 组装 RGBA Uint8ClampedArray
      └─ 失败 → ERR_HEIC_DECODE
  → 其他格式（jpeg/png/webp/gif）：createImageBitmap(blob)（gif 只取第一帧）
  → 缩放置 canvas（ImageTargetOptions.scaleMode/scaleValue/maxDimension 计算目标宽高）
  → canvas.toBlob(cb, mime, quality)   // quality 仅 jpeg/webp 生效；mime 只有 image/jpeg、image/png、image/webp
  → EngineResult
```

**要点**：
- HEIC 解码不经过 ffmpeg（ffmpeg wasm 无 heif 解码器），故图片 tab 不依赖 ffmpeg 加载
- 没有 GIF 输出。浏览器不能用 `canvas.toBlob('image/gif')` 编码
- HEIC 的方向由 libheif 在解码时应用，不要再按 EXIF 转一次。非 HEIC 路径的 `createImageBitmap` 使用 `imageOrientation: 'from-image'`

### 6.5 批量下载

- 单个成功项：`download.ts` 创建 `<a download>` 触发浏览器下载
- 勾选多个 / 全部：JSZip 打包为 `format-convertor-{timestamp}.zip`（文件名冲突自动加 `(1)` 后缀）
  - 压缩策略 `STORE` + `streamFiles: true`：产物已是 mp3/mp4/jpg 这类压缩媒体，DEFLATE 纯耗 CPU 且几乎无体积收益；`streamFiles` 让每个文件不再整块缓冲（审计 P2-10）
  - **JSZip 按需 `import()`**，不焊进首屏主包（审计 §2.5）
  - 已知边界：端到端流式（边生成边写盘）需要文件写入汇，只有 Chromium 系有 `showSaveFilePicker`，本产品主形态（WKWebView / iOS Safari）没有，且该分支无法在 e2e 里覆盖 → 有意不做，不是漏做

---

## 7. 目录结构约定

```
format-convertor/
├── index.html                # SPA 入口（挂 #app）
├── vite.config.ts            # base:'./'（静态托管子路径兼容）、publicDir、worker 相关配置
├── tsconfig.json
├── package.json
├── public/
│   ├── favicon.svg
│   └── vendor/               # 构建时拷贝，见 §9
│       ├── ffmpeg-core.js    # 单线程
│       ├── ffmpeg-core.wasm
│       └── mt/               # 多线程，需 COOP/COEP
├── docs/                     # 团队文档（site-spec / content-plan / design-spec）
└── src/
    ├── main.ts               # 入口：挂载 App
    ├── types.ts              # §4 全部类型定义（唯一类型来源）
    ├── App.ts                # 根组件 + 全局状态（activeTab、files、queue 引用）
    ├── components/
    │   ├── NavBar.ts
    │   ├── DropZone.ts        # 拖拽 + 隐藏 file input（没有单独的 FileInput.ts）
    │   ├── FileList.ts
    │   ├── OptionsPanel.ts
    │   ├── ProgressArea.ts
    │   ├── DownloadArea.ts
    │   ├── Toast.ts
    │   └── Footer.ts
    ├── engines/
    │   ├── formatRegistry.ts  # §3 矩阵 + §5 Schema（单一数据源）
    │   ├── registry.ts        # category → engine 分发（动态 import）
    │   ├── audioEngine.ts
    │   ├── videoEngine.ts
    │   ├── imageEngine.ts
    │   ├── ncmDecrypt.ts      # §6.1
    │   ├── ffmpegLoader.ts    # 单实例懒加载与真取消
    │   ├── ffmpegRunner.ts    # MEMFS、进度、OOM
    │   ├── coreSources.ts     # 单线程 / 多线程 core 选择
    │   └── taskQueue.ts       # §4.4 串行队列
    └── utils/
        ├── download.ts
        ├── errorCodes.ts      # §8
        ├── id3.ts             # NCM → MP3 的标签与封面
        ├── progress.ts
        └── result.ts
```

**依赖清单（package.json）**：

| 依赖 | 版本 | 用途 |
|---|---|---|
| @ffmpeg/ffmpeg | ^0.12.x | wasm 转码 API |
| @ffmpeg/util | ^0.12.x | 工具（fetchFile 等） |
| @ffmpeg/core | ^0.12.x | wasm 二进制（运行时经 vendor/CDN 加载，不打包） |
| libheif-js | 最新（用 `libheif-js/wasm-bundle` 子路径） | HEIC/HEIF 解码 |
| crypto-js | ^4.x | AES-128-ECB |
| jszip | ^3.x | 批量打包下载 |
| vite / typescript | 最新稳定 | 构建 |

命名约定：组件 PascalCase；模块 camelCase；类型统一放 `src/types.ts`；引擎接口签名**不得偏离 §4.3**。

---

## 8. 错误处理规范

错误码常量 + 用户文案统一在 `src/utils/errorCodes.ts`。

### 8.1 错误码枚举（主码 + 细分码）

`FileItem.errorCode` 存**细分码**（无细分码时即主码）；UI 文案映射表同时收录主码与细分码。

```ts
export const ErrorCodes = {
  // ── 主码（G1 评审定稿） ──────────────────────────
  ERR_UNSUPPORTED: 'ERR_UNSUPPORTED',   // 文件格式不在支持矩阵
  ERR_PARSE: 'ERR_PARSE',               // 文件结构解析失败（头/块结构不符）
  ERR_TOO_LARGE: 'ERR_TOO_LARGE',       // 超过大小上限（实际上限由 {detail} 传入）
  ERR_DECODE: 'ERR_DECODE',             // 解码失败（音频/视频流）
  ERR_ENGINE_LOAD: 'ERR_ENGINE_LOAD',   // 引擎加载失败（ffmpeg.wasm 网络/CDN 不可达）
  ERR_FFMPEG: 'ERR_FFMPEG',             // ffmpeg 转码失败（参数/编解码器不支持）
  ERR_HEIC_DECODE: 'ERR_HEIC_DECODE',   // HEIC/HEIF 解码失败
  ERR_CANCELED: 'ERR_CANCELED',         // 用户取消
  ERR_UNKNOWN: 'ERR_UNKNOWN',           // 兜底

  // ── 细分码（挂在对应主码下，文案覆盖主码） ──────────
  ERR_NCM_NOT_NCM: 'ERR_NCM_NOT_NCM',   // → ERR_PARSE 细分：扩展名 ncm 但魔数非 CTENFDAM
  ERR_NCM_DECRYPT: 'ERR_NCM_DECRYPT',   // → ERR_DECODE 细分：NCM 解密失败
  ERR_FFMPEG_OOM: 'ERR_FFMPEG_OOM',     // → ERR_FFMPEG 细分：wasm 内存不足
  ERR_IMAGE_ENCODE: 'ERR_IMAGE_ENCODE', // → ERR_HEIC_DECODE 细分：canvas 编码失败
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];
export function messageFor(code: string): string; // 返回用户可读中文文案
```

**细分码 → 主码映射**（只作为文档口径存在于 `errorCodes.ts` 的行注释里；**没有 `parentOf()` 函数**，因为目前没有任何消费点 —— 诊断报告直接给出细分码本身。将来要做日志归类再加，别先造空壳）：

| 细分码 | 主码 |
|---|---|
| ERR_NCM_NOT_NCM | ERR_PARSE |
| ERR_NCM_DECRYPT | ERR_DECODE |
| ERR_FFMPEG_OOM | ERR_FFMPEG |
| ERR_IMAGE_ENCODE | ERR_HEIC_DECODE |

### 8.2 错误码 → 用户文案映射表

| 错误码 | 用户提示文案（约定） |
|---|---|
| ERR_UNSUPPORTED | 不支持的文件格式：{name}（支持格式见各标签页说明） |
| ERR_PARSE | 文件结构异常，无法读取：{name} |
| ERR_TOO_LARGE | 文件超过 {detail} 上限，浏览器本地转换暂不支持：{name} |
| ERR_DECODE | 音频/视频解码失败，文件可能已损坏或编码不受支持：{name} |
| ERR_ENGINE_LOAD | 转换引擎加载失败，请检查网络后刷新重试 |
| ERR_FFMPEG | 转码失败（{detail}），可尝试更换目标格式或降低参数 |
| ERR_HEIC_DECODE | HEIC/HEIF 图片解码失败，文件可能已损坏或非标准编码 |
| ERR_CANCELED | 已取消：{name} |
| ERR_UNKNOWN | 发生未知错误，请重试（可联系支持反馈） |
| ERR_NCM_NOT_NCM | 文件不是有效的 NCM 音乐：{name} |
| ERR_NCM_DECRYPT | NCM 解密失败，文件可能已损坏或已被修改：{name} |
| ERR_FFMPEG_OOM | 内存不足，建议关闭其他标签页、降低分辨率/码率后重试 |
| ERR_IMAGE_ENCODE | 图片编码失败，请重试 |

### 8.3 规范

- 所有引擎抛错必须携带 `code`（Error 对象附加 `code` 属性），UI 层只认 code
- 失败项：`status='error'`、`errorCode=code`，列表内红字显示 `messageFor(code)`，保留原始文件，允许「重试/移除」
- 文件入队时即校验扩展名（`ERR_UNSUPPORTED`）与大小（`ERR_TOO_LARGE`），不做上传、不做服务器校验
- 大文件排队：队列等待时不报错，FileList 状态徽标显示「排队中」，ProgressArea 显示等待数
- OOM 判定：exec 抛错且 stderr 含 `memory`/`ENOMEM`/`Cannot enlarge memory` → `ERR_FFMPEG_OOM`，否则 `ERR_FFMPEG`
- NCM 魔数不符 → `ERR_NCM_NOT_NCM`；解密产物非 FLAC/MP3 魔数 → `ERR_NCM_DECRYPT`

---

## 9. 技术栈与托管选型结论

| 项 | 结论 | 理由 |
|---|---|---|
| 构建 | Vite + TypeScript，`build` 产物纯静态 | 零后端，静态托管即可 |
| UI | 原生 TS（无框架），直接 DOM 操作 | 需求锁定，避免框架开销 |
| 音频/视频引擎 | @ffmpeg/ffmpeg 0.12.x + @ffmpeg/util + @ffmpeg/core 0.12.x | 官方稳定组合，API：`new FFmpeg()` / `load` / `writeFile` / `exec` / `readFile` / `on('progress')` |
| HEIC 解码 | `libheif-js/wasm-bundle` 子路径 | wasm 内嵌 bundle，浏览器侧零配置（无需手动托管 wasm 文件） |
| NCM 解密 | 纯 JS（crypto-js 的 AES-128-ECB 子模块 + 自写周期 256 密钥流） | 固定 key，无需服务端。布局见 §6.1，以 `ncmDecrypt.ts` 为准 |
| 打包下载 | jszip | 批量下载体验 |
| 托管 | GitHub Pages（首选）/ Vercel / Netlify / Cloudflare Pages | 均为静态托管；本项目无任何服务端逻辑，任选 |

**wasm 资源加载策略**（实现：`src/engines/coreSources.ts`）：
- 两套 core 都由 `scripts/copy-ffmpeg-core.mjs` 拷进 `public/vendor/`：单线程在 `vendor/`，多线程在 `vendor/mt/`（含 `ffmpeg-core.worker.js`）。体积大约各 31MB。
- 页面已跨域隔离（响应头带 COOP `same-origin` + COEP `require-corp`，且有 `SharedArrayBuffer`）时，只加载同源多线程 core。这条路径没有 CDN 回退：COEP 会拦住 jsDelivr / unpkg 上没有 CORP 头的脚本。
- 未隔离时：同源单线程 → jsDelivr → unpkg。CDN 请求只在同源 core 加载失败时发生，不含用户文件。
- 传给 `ffmpeg.load()` 的 URL 必须是绝对地址。相对路径会按 worker 脚本的位置解析，打到错误路径后静默走 CDN。
- 本地 App 与 `start.command` 的隔离头加在 `scripts/server.py`。静态托管用 `public/_headers`。

**性能建议**：
- 串行队列天然限流，避免多任务并发导致 wasm 内存峰值叠加（硬性约束，见 §6.2）。图片不使用 ffmpeg，但仍排在同一条队列里。
- 视频 ≥50MB（`App.ts` 的 `SLOW_HINT_BYTES`）入队时弹一次提示：浏览器转码慢于实时，1 分钟 1080p 可能要数分钟。不另跑 ffprobe。
- NCM 音频主体按 4MB 分块读取。音视频转码仍会把整个输入 `arrayBuffer()` 后再写入 MEMFS。
- 图片引擎解码后立即 `ImageBitmap.close()`；单边超过 16384 像素直接报错。
- 移动端：`DropZone` 的隐藏 `input[type=file]` 用 label 触发（iOS Safari 拖拽不可用）。
- `on('progress')` 再节流到 ≥500ms，避免高频 DOM 更新。
- 静态托管启用 gzip/brotli；`vite.config.ts` 设 `base: './'` 兼容子路径部署。