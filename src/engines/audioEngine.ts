// ─────────────────────────────────────────────────────────────
// 音频引擎（site-spec §6.2）
//  - ffmpeg 直接转码（-vn 丢弃视频轨，-map 0:a:0? 只取首条音轨）
// ─────────────────────────────────────────────────────────────
import type { AudioTargetOptions, EngineContext, EngineResult } from '../types';
import { resultFrom } from '../utils/result';
import { runFfmpeg } from './ffmpegRunner';

export async function convert(ctx: EngineContext): Promise<EngineResult> {
  const opts = ctx.targetOptions as AudioTargetOptions;
  const { file, onProgress, signal } = ctx;

  const inputData = new Uint8Array(await file.arrayBuffer());
  const data = await runFfmpeg({
    inputData,
    args: buildAudioArgs(opts),
    onProgress,
    loadProgress: onProgress,
    signal,
  });
  return resultFrom(data, opts.format);
}

/** 音频参数 → ffmpeg args（site-spec §5.1 映射表） */
function buildAudioArgs(opts: AudioTargetOptions): string[] {
  const args: string[] = [];
  const { format, gainDb } = opts;

  // 丢弃视频轨：mp4/m4a 等容器常带封面或视频流，不丢会导致输出流选择失败。
  args.push('-vn');

  // 只取第一条音轨（'?' = 无音轨时静默跳过），避免默认流选择挑中封面/字幕轨
  args.push('-map', '0:a:0?');

  // 编码器与容器
  switch (format) {
    case 'mp3':
      args.push('-c:a', 'libmp3lame', '-f', 'mp3');
      break;
    case 'wav':
      args.push('-c:a', 'pcm_s16le', '-f', 'wav'); // 无损恒量，忽略比特率
      break;
    case 'flac':
      args.push('-c:a', 'flac', '-compression_level', '5', '-f', 'flac'); // 无损忽略比特率
      break;
    case 'aac':
      args.push('-c:a', 'aac', '-f', 'adts'); // 原生 aac（@ffmpeg/core 0.12 无 libfdk_aac）
      break;
    case 'ogg':
      args.push('-c:a', 'libvorbis', '-f', 'ogg');
      break;
    case 'opus':
      args.push('-c:a', 'libopus', '-f', 'opus');
      break;
  }

  // 比特率（wav/flac 无损忽略）
  if (format === 'mp3' || format === 'aac' || format === 'ogg' || format === 'opus') {
    args.push('-b:a', `${opts.bitrateKbps}k`);
  }

  // 采样率（opus 内部固定 48000）
  if (format === 'opus') {
    args.push('-ar', '48000');
  } else {
    args.push('-ar', String(opts.sampleRateHz));
  }

  // 声道
  args.push('-ac', String(opts.channels));

  // 增益：0 = 不追加滤镜
  if (gainDb !== 0) {
    args.push('-af', `volume=${gainDb}dB`);
  }

  return args;
}
