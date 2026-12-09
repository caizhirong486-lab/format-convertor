// ─────────────────────────────────────────────────────────────
// 格式支持矩阵 + 参数 Schema（site-spec §3、§5 单一数据源）
// OptionsPanel 据此动态渲染；引擎据此做输入校验。
// ─────────────────────────────────────────────────────────────
import type { Category } from '../types';

// ── 输入扩展名矩阵 ──────────────────────────────────────────
// ⚠️ 不要再加 webm：webm 同时存在于 VIDEO_INPUT_EXTS，而 categoryOf() 先查音频，
// 会把 webm 视频误判成音频（P2-1）。webm 一律按视频处理。
export const AUDIO_INPUT_EXTS = ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus'] as const;
export const VIDEO_INPUT_EXTS = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'] as const;
export const IMAGE_INPUT_EXTS = ['heic', 'heif', 'jpeg', 'jpg', 'png', 'webp', 'gif'] as const;

export const AUDIO_OUTPUT_FORMATS = ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus'] as const;
export const VIDEO_OUTPUT_FORMATS = ['mp4', 'webm', 'mkv', 'mov'] as const;
export const IMAGE_OUTPUT_FORMATS = ['jpeg', 'png', 'webp'] as const;

// ── 文件大小上限（P2-28 单一来源，按类别分档见审计 §5.3）──
// 依据：MEMFS 同时驻留输入与输出，`file.arrayBuffer()` 与 `readFile()` 又各拷一份
// → 峰值约 4× 输入；wasm32 实际可用堆约 1.5GB，移动端 Safari 更低。
// 图片另有一层字节数看不出来的约束：解码后 RGBA = 宽×高×4（48MP ≈ 430MB），所以档最低。
// 此前四方口径矛盾（DropZone 恒 500MB、FAQ 说移动 100MB、content-plan 说 300/100、
// site-spec 说 500）；500MB 是「写下来好看」的数字，按上面的模型根本达不到。
const MB = 1024 * 1024;
export const MAX_FILE_SIZE_BY_CATEGORY: Record<Category, { desktop: number; mobile: number }> = {
  audio: { desktop: 300 * MB, mobile: 100 * MB },
  video: { desktop: 300 * MB, mobile: 100 * MB },
  image: { desktop: 100 * MB, mobile: 50 * MB },
};

/** 639px 断点，与 styles.css 的移动端档保持一致；需要跟随窗口尺寸变化时用它注册监听 */
export const NARROW_QUERY = '(max-width: 639px)';

/** 窄屏（手机）判定 */
export function isNarrowDevice(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(NARROW_QUERY).matches
  );
}

/** 纯函数版，便于把「窄屏 × 类别」六种组合全部单测覆盖（同 coreSources 的拆法） */
export function maxFileSizeFor(category: Category, narrow: boolean): number {
  const t = MAX_FILE_SIZE_BY_CATEGORY[category];
  return narrow ? t.mobile : t.desktop;
}

/** 当前设备 + 当前类别适用的单文件上限 */
export function maxFileSize(category: Category): number {
  return maxFileSizeFor(category, isNarrowDevice());
}

export const MIME_MAP: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  m4v: 'video/x-m4v',
  heic: 'image/heic',
  heif: 'image/heif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** 每种类别可接受的输入扩展名集合 */
export const CATEGORY_EXTS: Record<Category, readonly string[]> = {
  audio: AUDIO_INPUT_EXTS,
  video: VIDEO_INPUT_EXTS,
  image: IMAGE_INPUT_EXTS,
};

/**
 * 全站支持的格式总数（输入 ∪ 输出，jpg/jpeg 归一）。
 * 对外文案一律取这里——手写「30+ 种格式」与实际不符（实际 20 种），
 * 且改动格式矩阵时数字不会跟着走。
 */
export function totalFormatCount(): number {
  const set = new Set<string>();
  for (const e of [...AUDIO_INPUT_EXTS, ...VIDEO_INPUT_EXTS, ...IMAGE_INPUT_EXTS]) {
    set.add(e === 'jpg' ? 'jpeg' : e);
  }
  for (const f of [...AUDIO_OUTPUT_FORMATS, ...VIDEO_OUTPUT_FORMATS, ...IMAGE_OUTPUT_FORMATS]) {
    set.add(f);
  }
  return set.size;
}

export const CATEGORY_LABEL: Record<Category, string> = {
  audio: '音频',
  video: '视频',
  image: '图片',
};

export interface FormatInfo {
  label: string;
  hint: string; // content-plan §5 格式一句话说明（tooltip 用）
}

export const FORMAT_INFO: Record<string, FormatInfo> = {
  mp3: { label: 'MP3', hint: '最通用的有损音频格式，体积小、兼容性最好' },
  wav: { label: 'WAV', hint: '未压缩的无损音频，音质与原文件完全一致，但体积较大' },
  flac: { label: 'FLAC', hint: '无损压缩音频，音质无损且体积比 WAV 小' },
  m4a: { label: 'M4A', hint: 'AAC 编码的有损格式，苹果设备生态通用、体积小' },
  aac: { label: 'AAC', hint: '高级音频编码，常见于视频音轨，体积小、音质较好' },
  ogg: { label: 'OGG', hint: '开源有损音频格式，Vorbis 编码，体积小' },
  opus: { label: 'OPUS', hint: '现代开源有损音频格式，同码率下音质最佳' },
  mp4: { label: 'MP4', hint: '最通用的视频格式，几乎支持所有平台与设备' },
  mov: { label: 'MOV', hint: '苹果 QuickTime 原生视频格式，常用在 Mac / iPhone' },
  mkv: { label: 'MKV', hint: '多轨道容器格式，适合高码率与字幕，兼容性略弱' },
  avi: { label: 'AVI', hint: '老牌视频格式，兼容旧设备，压缩率较低' },
  webm: { label: 'WebM', hint: '面向网页的开放视频格式，适合在线播放' },
  m4v: { label: 'M4V', hint: '苹果 iTunes 视频格式，基于 MP4 容器' },
  heic: { label: 'HEIC', hint: '苹果高效图片格式，画质高、体积小，但部分设备无法直接打开' },
  heif: { label: 'HEIF', hint: '高效图片格式容器，HEIC 为其苹果实现' },
  jpeg: { label: 'JPG / JPEG', hint: '最通用的有损图片格式，适合分享与网页使用' },
  jpg: { label: 'JPG', hint: '最通用的有损图片格式，适合分享与网页使用' },
  png: { label: 'PNG', hint: '支持透明背景的无损图片格式，适合截图与设计素材' },
  webp: { label: 'WebP', hint: '谷歌推出的现代图片格式，同等画质下体积比 JPG/PNG 更小' },
  gif: { label: 'GIF', hint: '动图格式；本站只支持把 GIF 作为输入（取首帧），浏览器无法编码 GIF' },
};

/** 各类别的「输入格式 → 可输出格式」白名单（site-spec §3 矩阵） */
export const INPUT_TO_OUTPUT: Record<Category, Record<string, readonly string[]>> = {
  audio: {
    mp3: ['wav', 'flac', 'aac', 'ogg', 'opus'],
    wav: ['mp3', 'flac', 'aac', 'ogg', 'opus'],
    flac: ['mp3', 'wav', 'aac', 'ogg', 'opus'],
    aac: ['mp3', 'wav', 'flac', 'ogg', 'opus'],
    m4a: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus'],
    ogg: ['mp3', 'wav', 'flac', 'aac', 'opus'],
    opus: ['mp3', 'wav', 'flac', 'aac', 'ogg'],
  },
  video: {
    mp4: ['webm', 'mkv', 'mov'],
    mov: ['mp4', 'webm', 'mkv'],
    mkv: ['mp4', 'webm', 'mov'],
    webm: ['mp4', 'mkv', 'mov'],
    avi: ['mp4', 'webm', 'mkv', 'mov'],
    m4v: ['mp4', 'webm', 'mkv', 'mov'],
  },
  image: {
    heic: ['jpeg', 'png', 'webp'],
    heif: ['jpeg', 'png', 'webp'],
    jpeg: ['png', 'webp'],
    jpg: ['png', 'webp'],
    png: ['jpeg', 'webp'],
    webp: ['jpeg', 'png'],
    gif: ['jpeg', 'png', 'webp'],
  },
};

/** 输入扩展名 → 输出格式名（同一格式的两种写法） */
const FORMAT_ALIAS: Record<string, string> = { jpg: 'jpeg' };

const OUTPUT_BY_CATEGORY: Record<Category, readonly string[]> = {
  audio: AUDIO_OUTPUT_FORMATS,
  video: VIDEO_OUTPUT_FORMATS,
  image: IMAGE_OUTPUT_FORMATS,
};

// ── 参数 Schema（site-spec §5） ─────────────────────────────
export interface OptionField {
  key: string; // 绑定字段名（在 TargetOptions 上）
  label: string;
  kind: 'select' | 'number' | 'range' | 'checkbox' | 'toggle';
  options?: { value: string | number; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string; // number/range 右侧单位后缀
  /** range 取到该值时右侧显示文字而非「0Mbps」这种读起来像坏掉的数字 */
  sentinel?: { at: number; label: string };
  default: string | number | boolean;
  hint?: string;
  tooltip?: string; // content-plan §2.6 tooltip 说明
  disabled?: boolean; // 恒禁用（如 opus 采样率）
  hidden?: boolean; // 恒隐藏（如 wav/flac 比特率）
}

const SAMPLE_RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000];

/** range 右侧读数：命中哨兵值给文字（0 Mbps 读起来像坏了），否则「数值 + 单位」 */
export function rangeLabel(f: OptionField, v: number): string {
  return f.sentinel && v === f.sentinel.at ? f.sentinel.label : `${v}${f.unit ?? ''}`;
}

const SAMPLE_RATE_OPTIONS = SAMPLE_RATES.map((v) => ({ value: v, label: `${v} Hz` }));

const COMMON_AUDIO_FIELDS = (bitrate?: {
  default: number;
  min: number;
  max: number;
  step: number;
}): OptionField[] => {
  const fields: OptionField[] = [];
  if (bitrate) {
    fields.push({
      key: 'bitrateKbps',
      label: '比特率',
      kind: 'range',
      min: bitrate.min,
      max: bitrate.max,
      step: bitrate.step,
      unit: 'kbps',
      default: bitrate.default,
      tooltip: '每秒钟音频数据量，越高音质越好、文件越大',
    });
  }
  fields.push(
    {
      key: 'sampleRateHz',
      label: '采样率',
      kind: 'select',
      options: SAMPLE_RATE_OPTIONS,
      default: 44100,
      tooltip: '每秒采样次数，越高还原越细腻、文件越大',
    },
    {
      key: 'channels',
      label: '声道',
      kind: 'select',
      options: [
        { value: 1, label: '单声道' },
        { value: 2, label: '立体声' },
      ],
      default: 2,
      tooltip: '单声道 / 立体声选择',
    },
    {
      key: 'gainDb',
      label: '增益',
      kind: 'range',
      min: -12,
      max: 12,
      step: 1,
      unit: 'dB',
      default: 0,
      tooltip: '统一调整音量大小，单位 dB',
    }
  );
  return fields;
};

/** 各音频输出格式的字段集（wav/flac 无损无比特率；opus 采样率恒 48k） */
export const AUDIO_FORMAT_FIELDS: Record<string, OptionField[]> = {
  mp3: COMMON_AUDIO_FIELDS({ default: 192, min: 64, max: 320, step: 32 }),
  wav: [
    ...COMMON_AUDIO_FIELDS(),
    {
      key: 'bitrateKbps',
      label: '比特率',
      kind: 'number',
      default: 0,
      hidden: true,
      hint: 'wav 为无损 PCM，比特率不生效',
    },
  ],
  flac: [
    ...COMMON_AUDIO_FIELDS(),
    {
      key: 'bitrateKbps',
      label: '比特率',
      kind: 'number',
      default: 0,
      hidden: true,
      hint: 'flac 为无损压缩，比特率不生效',
    },
  ],
  aac: COMMON_AUDIO_FIELDS({ default: 192, min: 32, max: 320, step: 32 }),
  ogg: COMMON_AUDIO_FIELDS({ default: 192, min: 32, max: 320, step: 32 }),
  opus: COMMON_AUDIO_FIELDS({ default: 128, min: 16, max: 512, step: 16 }).map((f) =>
    f.key === 'sampleRateHz' ? { ...f, disabled: true, hint: 'opus 编码器内部固定 48000Hz' } : f
  ),
};

/** 提取音频（视频 tab）用：mp3/wav/aac 音频参数 */
export const EXTRACT_AUDIO_FIELDS: OptionField[] = [
  {
    key: 'extractAudioFormat',
    label: '输出音频格式',
    kind: 'select',
    options: [
      { value: 'mp3', label: 'MP3' },
      { value: 'wav', label: 'WAV' },
      { value: 'aac', label: 'AAC' },
    ],
    default: 'mp3',
  },
  {
    key: 'bitrateKbps',
    label: '比特率',
    kind: 'number',
    min: 32,
    max: 320,
    step: 32,
    unit: 'kbps',
    default: 192,
    hint: 'wav 输出为无损 PCM，比特率不生效',
  },
  {
    key: 'sampleRateHz',
    label: '采样率',
    kind: 'select',
    options: SAMPLE_RATE_OPTIONS,
    default: 44100,
  },
  {
    key: 'channels',
    label: '声道',
    kind: 'select',
    options: [
      { value: 1, label: '单声道' },
      { value: 2, label: '立体声' },
    ],
    default: 2,
  },
];

/**
 * 编码器 × 容器兼容矩阵（site-spec §5.2）
 * 仅开放 @ffmpeg/core 0.12.x wasm 内实测可用的编码器（移除了未编入的 av1 与 wasm 必 OOM 的 vp9）。
 */
export const CODEC_CONTAINER: Record<string, readonly string[]> = {
  h264: ['mp4', 'mkv', 'mov'],
  vp8: ['webm', 'mkv'],
  auto: ['mp4', 'webm', 'mkv', 'mov'],
};

export const VIDEO_CODEC_OPTIONS = (container: string): { value: string; label: string }[] => {
  const list: { value: string; label: string }[] = [];
  if (CODEC_CONTAINER.auto.includes(container))
    list.push({ value: 'auto', label: '自动（按容器默认）' });
  if (CODEC_CONTAINER.h264.includes(container)) list.push({ value: 'h264', label: 'H.264 (x264)' });
  if (CODEC_CONTAINER.vp8.includes(container)) list.push({ value: 'vp8', label: 'VP8' });
  return list;
};

/** 默认编码器 */
export const CODEC_DEFAULT: Record<string, string> = {
  mp4: 'h264',
  webm: 'vp8',
  mkv: 'auto',
  mov: 'h264',
};

/** 视频通用字段（不含 extractAudio 专属格式选择，渲染时按 extractAudio 切换） */
export const VIDEO_FIELDS: OptionField[] = [
  {
    key: 'extractAudio',
    label: '提取音频',
    kind: 'toggle',
    default: false,
    tooltip: '仅抽取视频中的音轨，输出音频文件，不保留画面',
  },
  {
    key: 'resolution',
    label: '分辨率',
    kind: 'select',
    options: [
      { value: 'original', label: '原始分辨率' },
      { value: '720p', label: '720p（最长边 1280）' },
      { value: '1080p', label: '1080p（最长边 1920）' },
      { value: '4k', label: '4K（最长边 3840）' },
    ],
    default: 'original',
    tooltip: '视频画面尺寸，如 1080P、720P',
  },
  {
    key: 'fps',
    label: '帧率',
    kind: 'select',
    options: [
      { value: 0, label: '原始帧率' },
      { value: 24, label: '24 fps' },
      { value: 25, label: '25 fps' },
      { value: 30, label: '30 fps' },
      { value: 60, label: '60 fps' },
    ],
    default: 0,
    tooltip: '每秒画面帧数，越高越流畅、文件越大',
  },
  {
    key: 'bitrateMbps',
    label: '视频码率',
    kind: 'range',
    min: 0,
    max: 8,
    step: 0.5,
    unit: 'Mbps',
    default: 0,
    sentinel: { at: 0, label: '交给编码器默认' },
    tooltip: '每秒视频数据量，越高画质越好、文件越大；0 表示交给编码器默认',
  },
];

// ── 图片参数（site-spec §5.3） ─────────────────────────────
export const IMAGE_COMMON_FIELDS: OptionField[] = [
  {
    key: 'quality',
    label: '质量',
    kind: 'range',
    min: 0.1,
    max: 1,
    step: 0.1,
    default: 0.9,
    tooltip: '输出画质/音质档位，与文件大小取舍',
  },
  {
    key: 'scaleMode',
    label: '尺寸缩放',
    kind: 'select',
    options: [
      { value: 'none', label: '不缩放' },
      { value: 'percent', label: '按百分比' },
      { value: 'fixedWidth', label: '固定宽度' },
      { value: 'fixedHeight', label: '固定高度' },
    ],
    default: 'none',
    tooltip: '按比例缩放图片尺寸，如 50%、1920px 宽',
  },
  {
    key: 'scaleValue',
    label: '缩放数值',
    kind: 'number',
    min: 1,
    max: 7680,
    step: 1,
    unit: '% / px',
    default: 100,
    hint: '百分比模式 1~200；固定宽/高模式 1~7680 像素',
  },
  {
    key: 'keepAspect',
    label: '保持宽高比',
    kind: 'checkbox',
    default: true,
  },
  {
    key: 'maxDimension',
    label: '最长边限制',
    kind: 'number',
    min: 0,
    max: 7680,
    step: 1,
    unit: 'px',
    default: 0,
    hint: '0 表示不限；大于 0 时按最长边等比缩小',
  },
];

// ── 工具函数 ────────────────────────────────────────────────

/** 提取小写扩展名（去点） */
export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** 按扩展名归类到类别 */
/**
 * 元组字面量（`readonly ['mp3','wav',…]`）的 `includes` 参数是那个窄联合类型，
 * 直接拿 `string` 去查会被拒 —— 过去 8 处 `as readonly string[]` 就是这么来的，
 * 等于为了过编译放弃检查。收敛成一个入参已是 `readonly string[]` 的小函数，
 * 调用点不再需要任何断言（审计 §4.5）。
 */
function hasExt(list: readonly string[], ext: string): boolean {
  return list.includes(ext);
}

export function categoryOf(ext: string): Category | null {
  if (hasExt(AUDIO_INPUT_EXTS, ext)) return 'audio';
  if (hasExt(VIDEO_INPUT_EXTS, ext)) return 'video';
  if (hasExt(IMAGE_INPUT_EXTS, ext)) return 'image';
  return null;
}

/** 某类别下，输入扩展名是否支持 */
export function isSupportedExt(category: Category, ext: string): boolean {
  return hasExt(CATEGORY_EXTS[category], ext);
}

/**
 * 某输入在该类别下的全部可选目标格式 = 矩阵列 ∪ 「同格式重编码」（审计 §2.8）。
 *
 * 同格式不是无意义转换：MP3→MP3 改码率、MP4→MP4 压体积、JPEG→JPEG 降质量，
 * 这些恰恰是格式站流量最大的需求。规则而不是逐行改矩阵，是因为
 * 「能不能以该格式编码」已经由 OUTPUT_FORMATS 表达了：heic / gif 编不出来，
 * avi / m4v / m4a 只是输入容器，它们自然拿不到自环，不必在矩阵里手写 20 条。
 */
export function outputFormatsFor(category: Category, inputExt: string): string[] {
  const base = [...(INPUT_TO_OUTPUT[category][inputExt] ?? [])];
  if (base.length === 0) return base; // 未知输入：不给任何候选
  const canon = FORMAT_ALIAS[inputExt] ?? inputExt;
  if (!base.includes(canon) && OUTPUT_BY_CATEGORY[category].includes(canon)) base.push(canon);
  return base;
}

/** 某格式是否可以作为该输入的目标格式 */
export function canConvertTo(category: Category, inputExt: string, targetExt: string): boolean {
  return outputFormatsFor(category, inputExt).includes(targetExt);
}

/** 音频输出格式的参数字段集 */
export function audioFieldsFor(format: string): OptionField[] {
  return AUDIO_FORMAT_FIELDS[format] ?? [];
}

/** 视频参数字段集（按 extractAudio 切换；codec 按容器动态生成） */
export function videoFieldsFor(extractAudio: boolean, container?: string): OptionField[] {
  if (extractAudio) {
    return [
      {
        key: 'extractAudio',
        label: '提取音频',
        kind: 'toggle',
        default: true,
        tooltip: '仅抽取视频中的音轨，输出音频文件，不保留画面',
      },
      ...EXTRACT_AUDIO_FIELDS,
    ];
  }
  const fields = VIDEO_FIELDS.filter((f) => f.key !== 'extractAudioFormat');
  if (container) {
    const codecOptions = VIDEO_CODEC_OPTIONS(container);
    fields.push({
      key: 'codec',
      label: '编码器',
      kind: 'select',
      options: codecOptions,
      default: CODEC_DEFAULT[container] ?? 'auto',
      tooltip: '压缩算法，如 H.264、H.265、AAC',
    });
  }
  return fields;
}

/** 图片参数字段集（quality 仅 jpeg/webp 生效） */
export function imageFieldsFor(format: string): OptionField[] {
  const fields = IMAGE_COMMON_FIELDS.filter((f) => !(f.key === 'quality' && format === 'png'));
  return fields;
}
