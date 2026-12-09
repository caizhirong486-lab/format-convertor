// ─────────────────────────────────────────────────────────────
// 全站数据类型定义（site-spec §4 唯一契约，字段名/类型不得偏离）
// ─────────────────────────────────────────────────────────────

export type FileStatus =
  | 'pending' // 已入队，等待转换
  | 'running' // 转换中
  | 'done' // 转换成功，可下载
  | 'error' // 转换失败，见 errorCode
  | 'canceled'; // 用户移除（保留用于日志，实际从列表移除）

export type Category = 'audio' | 'video' | 'image';

// ── 输出格式联合 ────────────────────────────────────────────
export type AudioOutputFormat = 'mp3' | 'wav' | 'flac' | 'aac' | 'ogg' | 'opus';
export type VideoOutputFormat = 'mp4' | 'webm' | 'mkv' | 'mov';
export type ImageOutputFormat = 'jpeg' | 'png' | 'webp';
export type ExtractAudioFormat = 'mp3' | 'wav' | 'aac';

export interface FileItem {
  id: string; // 唯一 id（crypto.randomUUID()）
  name: string; // 原始文件名（含扩展名）
  size: number; // 字节数
  type: string; // MIME，如 'audio/mpeg'；未知用 'application/octet-stream'
  ext: string; // 小写扩展名，如 'mp3'
  category: Category; // 按扩展名归类
  status: FileStatus;
  progress: number; // 0~1
  errorCode: string | null;
  /** 失败细节（引擎给出的原文，如 ffmpeg 日志尾部）；供「复制诊断信息」使用 */
  errorDetail: string | null;
  input: File; // 原始 File 对象（本地引用，不上传）
  output: {
    blob: Blob | null;
    name: string; // {原名去扩展名}.{targetExt}
    ext: string;
    mime: string;
    size: number;
  } | null;
  targetOptions: TargetOptions; // 转换参数快照，开始转换时冻结
  queuedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

// ── 目标参数（联合类型，按 category 区分） ──────────────────
/**
 * 三类目标参数。刻意写成 **type 而不是 interface**：schema 驱动的表单需要按字符串 key
 * 动态读写它们，只有 type 别名才带隐式索引签名，才能直接当 Record<string, unknown> 用
 * —— 否则 OptionsPanel 每处取值都要 `as unknown as`（审计 §4.5）。
 */
export type TargetOptions = AudioTargetOptions | VideoTargetOptions | ImageTargetOptions;

export type AudioTargetOptions = {
  format: AudioOutputFormat;
  bitrateKbps: number;
  sampleRateHz: number; // 8000|16000|22050|24000|32000|44100|48000
  channels: 1 | 2;
  gainDb: number; // -12 ~ +12，0=不变
};

/** 分辨率只开放预设档（OptionsPanel 的 select），不支持自定义宽高 */
export type VideoResolution = 'original' | '720p' | '1080p' | '4k';

export type VideoTargetOptions = {
  format: VideoOutputFormat;
  extractAudio: boolean; // true 时输出音频文件，忽略其余字段
  extractAudioFormat: ExtractAudioFormat;
  resolution: VideoResolution;
  fps: number; // 0 = 不指定
  bitrateMbps: number; // 0 = 交给编码器默认
  codec: 'h264' | 'vp8' | 'auto';
  // 提取音频时生效（site-spec §5.2「提取音频」参数表）
  bitrateKbps?: number;
  sampleRateHz?: number;
  channels?: 1 | 2;
};

export type ImageTargetOptions = {
  format: ImageOutputFormat;
  quality: number; // 0~1（jpeg/webp 生效）
  scaleMode: 'none' | 'percent' | 'fixedWidth' | 'fixedHeight';
  scaleValue: number;
  keepAspect: boolean;
  maxDimension: number; // 最长边限制（0=不限）
};

// ── 引擎接口（统一签名，见 site-spec §4.3） ────────────────
export interface EngineResult {
  blob: Blob;
  ext: string;
  mime: string;
  size: number;
}

export interface EngineContext {
  file: File;
  itemId: string;
  targetOptions: TargetOptions;
  onProgress: (ratio: number) => void;
  signal: AbortSignal;
}

export interface Engine {
  convert(ctx: EngineContext): Promise<EngineResult>;
}

// ── 队列统计 ───────────────────────────────────────────────
export interface QueueStats {
  total: number;
  running: number; // 0 或 1，恒为串行
  waiting: number;
  done: number;
  failed: number;
}
