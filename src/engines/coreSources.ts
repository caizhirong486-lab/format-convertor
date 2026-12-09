// ─────────────────────────────────────────────────────────────
// 选哪一份 ffmpeg core（审计 §2.3）
// 单独成模块是因为这条判定必须在「真实跨域隔离环境」之外被测到：
// 浏览器侧的 e2e 只能覆盖它实际运行的那一半。
// ─────────────────────────────────────────────────────────────

export interface CoreSource {
  coreURL: string;
  wasmURL: string;
  workerURL?: string;
  /** 多线程构建（需要 crossOriginIsolated + SharedArrayBuffer） */
  mt: boolean;
  /** 同源资源；COEP 下跨域来源没有 CORP 头就必然被拦 */
  local: boolean;
}

export interface CoreEnv {
  isolated: boolean;
  hasSharedArrayBuffer: boolean;
  baseURI: string;
}

/**
 * 与 node_modules/@ffmpeg/core{,-mt} 的已安装版本对齐（coreSources.test.ts 硬断言）。
 * 带版本号目录让 /vendor/* 可以安全使用 1 年 immutable 缓存，升级时自动失效。
 */
export const FFMPEG_ST_VERSION = '0.12.10';
export const FFMPEG_MT_VERSION = '0.12.6';

const CDN = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_ST_VERSION}/dist/esm`;
const CDN2 = `https://unpkg.com/@ffmpeg/core@${FFMPEG_ST_VERSION}/dist/esm`;

export function pickCoreSources(env: CoreEnv): CoreSource[] {
  // ⚠️ 不能用相对路径：这些 URL 最终由 worker 内的 importScripts() 消费，
  // 相对路径会按「worker 自身 URL」解析（dist/assets/worker-*.js → /assets/vendor/...）
  // 从而 404 并静默回退公网 CDN。必须解析成绝对 URL。
  const abs = (p: string): string => new URL(p, env.baseURI).href;
  const localSt: CoreSource = {
    coreURL: abs(`./vendor/st-${FFMPEG_ST_VERSION}/ffmpeg-core.js`),
    wasmURL: abs(`./vendor/st-${FFMPEG_ST_VERSION}/ffmpeg-core.wasm`),
    mt: false,
    local: true,
  };
  if (env.isolated && env.hasSharedArrayBuffer) {
    // 隔离环境下只走同源（COEP: require-corp 会拦掉无 CORP 头的公网 CDN）。
    // 同源 mt 优先；若浏览器嵌套 Worker 受限或加载超时，回退同源单线程 st（仍 100% 同源）。
    return [
      {
        coreURL: abs(`./vendor/mt-${FFMPEG_MT_VERSION}/ffmpeg-core.js`),
        wasmURL: abs(`./vendor/mt-${FFMPEG_MT_VERSION}/ffmpeg-core.wasm`),
        workerURL: abs(`./vendor/mt-${FFMPEG_MT_VERSION}/ffmpeg-core.worker.js`),
        mt: true,
        local: true,
      },
      localSt,
    ];
  }
  return [
    localSt,
    {
      coreURL: `${CDN}/ffmpeg-core.js`,
      wasmURL: `${CDN}/ffmpeg-core.wasm`,
      mt: false,
      local: false,
    },
    {
      coreURL: `${CDN2}/ffmpeg-core.js`,
      wasmURL: `${CDN2}/ffmpeg-core.wasm`,
      mt: false,
      local: false,
    },
  ];
}

/** 运行期环境（浏览器） */
export function currentCoreEnv(): CoreEnv {
  return {
    isolated: self.crossOriginIsolated === true,
    hasSharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    baseURI: document.baseURI,
  };
}
