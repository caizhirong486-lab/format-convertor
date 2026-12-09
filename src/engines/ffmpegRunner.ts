// ─────────────────────────────────────────────────────────────
// ffmpeg 通用执行器（site-spec §6.2 / §6.3）
//  - MEMFS 输入/输出 + 用完即清（finally）
//  - progress 节流（≥500ms）
//  - OOM 判定：异常 message + ffmpeg 累积日志一起匹配内存/崩溃关键字
//    → ERR_FFMPEG_OOM，否则 ERR_FFMPEG（detail 附最后几行日志便于诊断）
// ─────────────────────────────────────────────────────────────
import type { FFmpeg } from '@ffmpeg/ffmpeg';
import { engineError, ErrorCodes } from '../utils/errorCodes';
import { ensureFFmpeg, isUsingMtCore, resetFFmpeg, takeFfmpegLogs } from './ffmpegLoader';

/**
 * 多线程 core（@ffmpeg/core-mt@0.12.6）内嵌固定 32 线程池（PTHREAD_POOL_SIZE=32）。
 * 高核 CPU（如 Apple Silicon / 多核桌面）上不限制线程时，H.264 解码器 + libx264 编码器
 * 叠加开的线程会超过 32 个，触发 Emscripten 嵌套 worker 初始化死锁（永久挂死）。
 * 解码与编码两侧都封顶 ≤ 4 线程（+ filter_threads 2），总线程数稳控在 ~12 以内，
 * 既完全避开死锁又保留 1.8x~3.4x 多核提速。
 */
function mtThreadLimit(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  return Math.min(4, Math.max(2, Math.floor(cores / 2)));
}

/**
 * OOM / wasm 崩溃关键字。
 * 注意：wasm 侧内存耗尽往往不体现在异常 message 里（message 通常是
 * "ffmpeg exited with code 1" 之类），而是表现为 worker abort/unreachable，
 * 只有 ffmpeg 自己的日志里才有 out of memory / cannot enlarge memory 等字样。
 */
const OOM_RE =
  /out of memory|memory access out of bounds|cannot enlarge memory|ENOMEM|abort\(|unreachable|RuntimeError/i;

/** 取日志最后若干行拼成单行，供错误 detail 展示 */
function lastLines(logs: string, n: number, maxChars: number): string {
  const lines = logs
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.slice(-n).join(' | ').slice(0, maxChars);
}

export interface FfmpegRunOptions {
  inputName?: string; // 默认 'input'
  outputName?: string; // 默认 'output'
  inputData: Uint8Array;
  args: string[];
  onProgress?: (ratio: number) => void;
  loadProgress?: (ratio: number) => void; // 引擎加载阶段 0~0.2
  signal?: AbortSignal;
}

/** 进度节流：ffmpeg progress 回调约每 0.5s 一次，UI 侧再做节流防高频 DOM 更新 */
function throttle(fn: (r: number) => void, ms: number): (r: number) => void {
  let last = 0;
  return (r: number) => {
    const now = Date.now();
    if (now - last >= ms) {
      last = now;
      fn(r);
    }
  };
}

export async function runFfmpeg(opts: FfmpegRunOptions): Promise<Uint8Array> {
  const { signal } = opts;
  if (signal?.aborted) throw engineError(ErrorCodes.ERR_CANCELED);

  // 真取消（P2-9）：ffmpeg.exec 一旦开始就停不下来，signal 只能让 Promise 立刻 reject
  // 而 wasm 仍在后台跑满 CPU。这里在 abort 时直接 terminate worker——正在排队的
  // writeFile / exec / readFile 会以 ERROR_TERMINATED / ERROR_NOT_LOADED 被拒，
  // 下面的 catch 统一翻译成 ERR_CANCELED。代价见 resetFFmpeg 的注释。
  // 必须在 ensureFFmpeg 之前挂上：32MB core 加载那 1~3 秒同样要能被取消。
  const onAbort = (): void => resetFFmpeg();
  signal?.addEventListener('abort', onAbort, { once: true });

  // 懒加载单实例（加载进度 0~0.2）
  // 注意：绝不能在 ensureFFmpeg 成功后的 finally 里 removeEventListener——
  // 否则进入 exec() 时监听已被摘掉，执行期取消根本不会 terminate worker。
  let ffmpeg: FFmpeg;
  try {
    ffmpeg = await ensureFFmpeg(opts.loadProgress);
  } catch (e) {
    signal?.removeEventListener('abort', onAbort);
    throw e;
  }
  if (signal?.aborted) {
    signal.removeEventListener('abort', onAbort);
    throw engineError(ErrorCodes.ERR_CANCELED);
  }

  const inputName = opts.inputName ?? 'input';
  const outputName = opts.outputName ?? 'output';

  let progressHandler: ((e: { progress: number }) => void) | null = null;
  const throttled = throttle((r: number) => opts.onProgress?.(0.2 + r * 0.8), 500);

  try {
    await ffmpeg.writeFile(inputName, opts.inputData);
    progressHandler = ({ progress }) => throttled(progress);
    ffmpeg.on('progress', progressHandler);

    // 参数映射见各引擎；-y 覆盖、-hide_banner、-loglevel error 减少日志开销
    const mt = isUsingMtCore();
    const threads = mt ? String(mtThreadLimit()) : null;
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      ...(threads ? ['-threads', threads] : []),
      '-i',
      inputName,
      ...(threads ? ['-filter_threads', '2', '-threads', threads] : []),
      ...opts.args,
      outputName,
    ];
    // 清空上一轮残留日志，保证本次判定只基于本任务的日志
    takeFfmpegLogs();
    const exitCode = await ffmpeg.exec(args);
    // @ffmpeg/ffmpeg 的 exec() 失败时不会抛异常，而是 resolve 非零退出码；
    // 不检查的话会把半成品/损坏头部当成功文件交给用户（实测曾产出 888B 坏 WebM）。
    if (exitCode !== 0) {
      throw new Error(`ffmpeg exited with code ${exitCode}`);
    }

    const data = await ffmpeg.readFile(outputName);
    return data as Uint8Array;
  } catch (e) {
    // 取消优先于一切判定：terminate() 抛的是 ERROR_TERMINATED，
    // 形状既不像 OOM 也不带 code，晚一步就会被误判成 ERR_FFMPEG。
    if (signal?.aborted) throw engineError(ErrorCodes.ERR_CANCELED);

    // OOM 判定：异常 message + 本任务累积的 ffmpeg 日志一起匹配
    const msg = String((e as Error)?.message ?? e).slice(0, 200);
    const tail = lastLines(takeFfmpegLogs(), 5, 300);
    const detail = tail ? `${msg} | ffmpeg: ${tail}` : msg;
    if (OOM_RE.test(`${msg}\n${tail}`)) {
      // wasm OOM / RuntimeError 会让 Emscripten 运行时处于损坏态，必须重建 worker
      // 否则队列里下一个文件会连锁崩溃
      resetFFmpeg();
      throw engineError(ErrorCodes.ERR_FFMPEG_OOM, detail);
    }
    if ((e as { code?: string })?.code) throw e as Error;
    throw engineError(ErrorCodes.ERR_FFMPEG, detail);
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (progressHandler) ffmpeg.off('progress', progressHandler);
    // 用完即清 MEMFS，防止 wasm 堆累积（失败也执行）
    try {
      await ffmpeg.deleteFile(inputName);
    } catch {
      /* 文件不存在忽略 */
    }
    try {
      await ffmpeg.deleteFile(outputName);
    } catch {
      /* 文件不存在忽略 */
    }
  }
}
