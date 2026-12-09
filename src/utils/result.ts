// ─────────────────────────────────────────────────────────────
// 引擎输出统一封装（原 audioEngine / videoEngine 各有一份逐字重复实现）
//  ⚠️ 必须直接把 Uint8Array 交给 Blob 构造器：Blob 会按视图的
//     byteOffset/byteLength 取数据；自行取 .buffer 会丢掉 byteOffset，
//     ffmpeg 返回大 buffer 上的视图时会多带前置字节。
// ─────────────────────────────────────────────────────────────
import type { EngineResult } from '../types';
import { MIME_MAP } from '../engines/formatRegistry';

export function resultFrom(data: Uint8Array, ext: string): EngineResult {
  const mime = MIME_MAP[ext] ?? 'application/octet-stream';
  // 断言原因：@ffmpeg/ffmpeg 的 readFile 声明为 Uint8Array<ArrayBufferLike>，
  // 而 DOM lib 的 BlobPart 只收 ArrayBuffer（排除 SharedArrayBuffer）；
  // 运行时二者行为一致，Blob 都会按 byteOffset/byteLength 取视图切片。
  const blob = new Blob([data as BlobPart], { type: mime });
  return { blob, ext, mime, size: blob.size };
}
