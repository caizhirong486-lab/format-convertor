// ─────────────────────────────────────────────────────────────
// 视频引擎（site-spec §6.2）
//  - extractAudio=true：-vn 抽音轨 → 音频目标格式（mp3/wav/aac）
//  - 否则：视频转码（scale/fps/码率/编码器，编码器×容器兼容见 site-spec §5.2）
// ─────────────────────────────────────────────────────────────
import type { EngineContext, EngineResult, VideoResolution, VideoTargetOptions } from '../types';
import { resultFrom } from '../utils/result';
import { runFfmpeg } from './ffmpegRunner';

// 编码器 → ffmpeg 编解码器名
// 仅保留 @ffmpeg/core 0.12.x wasm 内已编译且实测稳定的编码器：
//  - libaom-av1 未编入核心（Unknown encoder 'libaom-av1'）
//  - libvpx-vp9 在 32-bit wasm 下 720p 即 OOM / memory access out of bounds
const CODEC_MAP: Record<string, string> = {
  h264: 'libx264',
  vp8: 'libvpx',
};

// 容器 → 默认音频编解码器
const AUDIO_CODEC: Record<string, string> = {
  mp4: 'aac',
  webm: 'libopus',
  mkv: 'aac',
  mov: 'aac',
};

// 分辨率预设（按最长边限定）；类型保证每个可选档位都有值
const RESOLUTION_PRESETS: Record<Exclude<VideoResolution, 'original'>, number> = {
  '720p': 1280,
  '1080p': 1920,
  '4k': 3840,
};

/** MEMFS 文件名没有扩展名，ffmpeg 不能从 "output" 猜容器。mkv 的复用器名是 matroska。 */
const OUTPUT_MUXER: Record<string, string> = {
  mp4: 'mp4',
  webm: 'webm',
  mkv: 'matroska',
  mov: 'mov',
};

export async function convert(ctx: EngineContext): Promise<EngineResult> {
  const opts = ctx.targetOptions as VideoTargetOptions;
  const { file, onProgress, signal } = ctx;

  const inputData = new Uint8Array(await file.arrayBuffer());
  const loadProgress = onProgress;

  // ── 提取音频 ───────────────────────────────────────────
  if (opts.extractAudio) {
    const fmt = opts.extractAudioFormat;
    const args = [
      '-vn',
      // 只取第一条音轨：MKV/MP4 常带多音轨与字幕轨，不显式 -map 时 ffmpeg 的
      // 默认流选择可能挑中字幕轨，导致容器无法承载。'?' = 该流不存在则跳过
      '-map',
      '0:a:0?',
      '-c:a',
      fmt === 'mp3' ? 'libmp3lame' : fmt === 'wav' ? 'pcm_s16le' : 'aac',
      // aac 统一走 adts muxer（与 audioEngine 一致）；'aac' muxer 名在不同
      // ffmpeg 构建下不保证存在，adts 才是稳定可用的裸 AAC 封装
      '-f',
      fmt === 'aac' ? 'adts' : fmt,
    ];
    if (fmt !== 'wav') args.push('-b:a', `${opts.bitrateKbps}k`);
    args.push('-ar', String(opts.sampleRateHz), '-ac', String(opts.channels));

    const data = await runFfmpeg({ inputData, args, onProgress, loadProgress, signal });
    return resultFrom(data, fmt);
  }

  // ── 视频转码 ───────────────────────────────────────────
  const args = buildVideoArgs(opts);
  const data = await runFfmpeg({ inputData, args, onProgress, loadProgress, signal });
  return resultFrom(data, opts.format);
}

/**
 * 视频参数 → ffmpeg args（site-spec §5.2 映射表）。
 * 导出只为锁住 `-f`：输出文件名是无扩展名的 `output`，缺复用器时
 * ffmpeg 立刻报 Unable to find a suitable output format for 'output'。
 */
export function buildVideoArgs(opts: VideoTargetOptions): string[] {
  const args: string[] = [];
  const container = opts.format;
  const codec = opts.codec === 'auto' ? defaultCodec(container) : opts.codec;

  // 显式流选择（必须在 -i 之后、输出之前；runFfmpeg 正是把 args 拼在这个位置）：
  // 多音轨/带字幕的 MKV 转 MP4 时，默认流选择会挑中字幕轨导致容器承载失败。
  // '?' 后缀表示对应流不存在时静默跳过，纯音频/纯视频输入也不会报错。
  args.push('-map', '0:v:0?', '-map', '0:a:0?');

  // 编码器
  if (codec === 'h264') {
    // 不指定 -preset 时 ffmpeg 用 medium；wasm 下 veryfast 与 medium 的
    // 画质差距远小于耗时差距（审计 §2.7），默认路径应当是"轻转码"而非"慢转码"。
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p'); // mp4/mov 播放器兼容
  } else {
    args.push('-c:v', CODEC_MAP[codec] ?? 'libx264');
    if (codec === 'vp8') {
      // libvpx 默认 deadline=good 且默认码率极低（200kbps）；realtime + cpu-used 5
      // 在多线程 wasm 下实测提速 3.4 倍，未指定码率时给 2M 合理默认。
      args.push('-deadline', 'realtime', '-cpu-used', '5');
      if (opts.bitrateMbps <= 0) args.push('-b:v', '2M');
    }
  }

  // 分辨率滤镜（等比，保持偶数宽高）
  const scaleFilter = buildScaleFilter(opts);
  if (scaleFilter) args.push('-vf', scaleFilter);

  // 帧率（0 = 不指定）
  if (opts.fps > 0) args.push('-r', String(opts.fps));

  // 码率（0 = 交给编码器默认）
  if (opts.bitrateMbps > 0) {
    args.push('-b:v', `${opts.bitrateMbps}M`);
  }

  // 音频恒走容器默认编码；libopus 仅支持 8/12/16/24/48 kHz，常见 44.1 kHz 视频源必须重采样
  const audioCodec = AUDIO_CODEC[container] ?? 'aac';
  args.push('-c:a', audioCodec);
  if (audioCodec === 'libopus') args.push('-ar', '48000');

  // mp4/mov 默认把 moov 写在文件尾，网页播放要整段下载完才能起播；
  // faststart 把 moov 前移到文件头，支持边下边播
  if (container === 'mp4' || container === 'mov') {
    args.push('-movflags', '+faststart');
  }

  args.push('-f', OUTPUT_MUXER[container] ?? container);
  return args;
}

function defaultCodec(container: string): string {
  switch (container) {
    case 'webm':
      return 'vp8';
    default:
      return 'h264';
  }
}

/** 分辨率 → scale 滤镜（等比；保证偶数避免编码器报错） */
function buildScaleFilter(opts: VideoTargetOptions): string | null {
  const res = opts.resolution;
  if (res === 'original') return null;
  const max = RESOLUTION_PRESETS[res];
  // force_divisible_by=2：yuv420p 要求宽高为偶数，否则 libx264 直接报
  // "width not divisible by 2"
  return (
    `scale='min(${max},iw)':'min(${max},ih)':force_original_aspect_ratio=decrease` +
    ':force_divisible_by=2'
  );
}
