// ─────────────────────────────────────────────────────────────
// ffmpeg 单实例懒加载（site-spec §6.2）
//  - 模块级缓存实例与加载 Promise，进程内仅一个实例
//  - 首次 load() 用流式 fetch 读取 31MB wasm 下载字节进度，平滑驱动 0.02~0.19，就绪置 0.2
//  - 跨域隔离环境下优先 @ffmpeg/core-mt（多线程），单源超时/失败自动降级同源单线程
//  - 非隔离环境：同源单线程 → jsDelivr → unpkg → 全失败 ERR_ENGINE_LOAD
//  - 同源自托管：public/vendor/{st,mt}-<ver>/ffmpeg-core.{js,wasm[,worker.js]}
// ─────────────────────────────────────────────────────────────
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { engineError, ErrorCodes } from '../utils/errorCodes';
import { currentCoreEnv, pickCoreSources } from './coreSources';

let instance: FFmpeg | null = null;
/** 正在 load() 中的实例：取消发生在加载期间时，instance 还是 null，拿它就漏了 worker */
let pending: FFmpeg | null = null;
/** 正在进行的 wasm HTTP 下载控制器：取消时立刻中断下载，不再白耗 31MB 流量 */
let loadAbort: AbortController | null = null;
let loadingPromise: Promise<FFmpeg> | null = null;
/** 当前就绪实例是否为多线程 core（ffmpegRunner 据此限制 -threads 防 32 线程池死锁） */
let activeMt = false;
/** 每次 resetFFmpeg() 自增，用于作废「取消时正在进行的那次 load」 */
let generation = 0;

/** 单个候选源的加载超时（下载 + 实例化）：防止弱网或嵌套 Worker 异常时无限挂起 */
const LOAD_TIMEOUT_MS = 60_000;
/** 若服务端未返回 Content-Length（如分块压缩），按 ~31.5MB 估算下载比例 */
const FALLBACK_WASM_BYTES = 32_500_000;

// ── ffmpeg 日志环形缓冲（OOM 判定用）───────────────────────
// wasm OOM 通常表现为 worker 崩溃，异常 message 里并没有 memory/ENOMEM 字样，
// 真正的线索只在 ffmpeg 自己吐出的最后几行日志里。因此这里全程累积日志。
const LOG_MAX_LINES = 200;
const LOG_MAX_CHARS = 32 * 1024;
let logLines: string[] = [];
let logChars = 0;

function pushLog(message: string): void {
  logLines.push(message);
  logChars += message.length + 1;
  // 超上限就从头部丢弃（环形），只保留最近的一批
  while (logLines.length > LOG_MAX_LINES || logChars > LOG_MAX_CHARS) {
    const dropped = logLines.shift();
    if (dropped === undefined) break;
    logChars -= dropped.length + 1;
  }
}

/**
 * 取出并清空累积的 ffmpeg 日志。
 * 每次 exec 开始前调用一次清空，避免上一个任务的日志串到下一个任务的判定里。
 */
export function takeFfmpegLogs(): string {
  const out = logLines.join('\n');
  logLines = [];
  logChars = 0;
  return out;
}

/** 当前已加载的 ffmpeg 实例是否为多线程 core */
export function isUsingMtCore(): boolean {
  return activeMt;
}

/**
 * 流式下载 .wasm 并转为同源 Blob URL，使公网下载 31MB 时进度条平滑推进（0.02~0.18）。
 * Blob URL 同源且天然满足 COEP: require-corp，用完由调用方立即 revoke。
 */
async function fetchWasmBlobURL(
  url: string,
  signal: AbortSignal,
  onProgress?: (ratio: number) => void
): Promise<string> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
  const total = Number(res.headers.get('content-length') || 0) || FALLBACK_WASM_BYTES;
  if (!res.body) {
    const buf = await res.arrayBuffer();
    onProgress?.(0.18);
    return URL.createObjectURL(new Blob([buf], { type: 'application/wasm' }));
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  let lastEmit = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      // 拷贝到标准 ArrayBuffer 视图，避免严格 lib.dom 下 SharedArrayBuffer 联合类型报错
      chunks.push(new Uint8Array(value));
      loaded += value.byteLength;
      const now = Date.now();
      if (onProgress && now - lastEmit >= 120) {
        lastEmit = now;
        const frac = Math.min(0.98, loaded / total);
        onProgress(0.02 + frac * 0.16);
      }
    }
  }
  onProgress?.(0.18);
  return URL.createObjectURL(new Blob(chunks, { type: 'application/wasm' }));
}

function safeTerminate(f: FFmpeg | null): void {
  if (!f) return;
  try {
    f.terminate();
  } catch {
    /* worker 已终止，忽略 */
  }
}

/**
 * 丢弃当前 ffmpeg 实例（terminate worker）并清空缓存。
 *
 * 用于「真取消」和 wasm 崩溃自愈：ffmpeg 的 exec() 一旦开始就无法从外部中断——
 * @ffmpeg/ffmpeg 的 exec(args, timeout, { signal }) 只是让 Promise 立刻 reject，
 * wasm 仍在后台跑满 CPU。唯一能真正停下来的办法是 terminate() 杀掉 worker。
 * 代价：当前任务丢失，且下一个任务要重新 load（命中磁盘缓存时 < 1s）。
 */
export function resetFFmpeg(): void {
  generation++;
  loadAbort?.abort();
  loadAbort = null;
  // instance（已就绪）与 pending（正在加载）都要杀：漏掉 pending 会让
  // 那个 worker 继续把 32MB core 下载完，并留在内存里。
  safeTerminate(instance);
  safeTerminate(pending);
  instance = null;
  pending = null;
  loadingPromise = null;
  activeMt = false;
}

/**
 * 确保 ffmpeg 已加载。返回单实例。
 * @param onLoadProgress 0~0.2 加载进度回调（0.2 之后为任务进度）
 */
export async function ensureFFmpeg(onLoadProgress?: (ratio: number) => void): Promise<FFmpeg> {
  if (instance) {
    onLoadProgress?.(0.2);
    return instance;
  }
  if (loadingPromise) return loadingPromise;

  const gen = generation;
  loadingPromise = (async () => {
    let lastErr: unknown = null;
    const sources = pickCoreSources(currentCoreEnv());

    for (let i = 0; i < sources.length; i++) {
      const { coreURL, wasmURL, workerURL, mt } = sources[i];
      const ffmpeg = new FFmpeg();
      const attemptAbort = new AbortController();
      pending = ffmpeg;
      loadAbort = attemptAbort;

      ffmpeg.on('log', ({ message }) => {
        // 始终累积（不限 DEV）：ERR_FFMPEG_OOM 判定依赖这些日志，见 takeFfmpegLogs()
        pushLog(message);
        if (import.meta.env.DEV) console.debug('[ffmpeg]', message);
      });

      let wasmBlobURL: string | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;

      try {
        onLoadProgress?.(0.02);
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            attemptAbort.abort();
            safeTerminate(ffmpeg);
            reject(new Error(`加载超时（>${LOAD_TIMEOUT_MS / 1000}s）`));
          }, LOAD_TIMEOUT_MS);
        });

        await Promise.race([
          (async () => {
            wasmBlobURL = await fetchWasmBlobURL(wasmURL, attemptAbort.signal, onLoadProgress);
            if (gen !== generation) throw engineError(ErrorCodes.ERR_CANCELED);
            await ffmpeg.load(
              workerURL
                ? { coreURL, wasmURL: wasmBlobURL, workerURL }
                : { coreURL, wasmURL: wasmBlobURL }
            );
          })(),
          timeoutPromise,
        ]);

        // 加载期间被取消：实例已被 terminate，绝不能再交给调用方，
        // 否则后续所有任务都会拿到一个死 worker。
        if (gen !== generation) {
          safeTerminate(ffmpeg);
          throw engineError(ErrorCodes.ERR_CANCELED);
        }
        onLoadProgress?.(0.2);
        pending = null;
        loadAbort = null;
        activeMt = mt;
        instance = ffmpeg;
        return ffmpeg;
      } catch (e) {
        safeTerminate(ffmpeg);
        // terminate() 会让 load 以 ERROR_TERMINATED 被拒。若不在这里拦住，
        // 它会掉进「换下一个源继续试」的正常重试逻辑，白跑一轮回退。
        if (gen !== generation) {
          pending = null;
          loadAbort = null;
          loadingPromise = null; // 不缓存被作废的 Promise，否则后续任务永久失败
          throw engineError(ErrorCodes.ERR_CANCELED);
        }
        lastErr = e;
        console.warn(`[ffmpeg] 加载失败（源 ${i + 1}${mt ? ' MT' : ' ST'}）：`, e);
      } finally {
        if (timer !== null) clearTimeout(timer);
        if (wasmBlobURL) URL.revokeObjectURL(wasmBlobURL);
      }
    }

    pending = null;
    loadAbort = null;
    loadingPromise = null;
    const hint = sources.every((s) => s.local) ? '同源转换引擎加载失败（检查 vendor/）：' : '';
    throw engineError(ErrorCodes.ERR_ENGINE_LOAD, `${hint}${String(lastErr)}`.slice(0, 300));
  })();

  return loadingPromise;
}
