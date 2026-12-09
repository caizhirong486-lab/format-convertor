// ─────────────────────────────────────────────────────────────
// 引擎分发（site-spec §4.3）：category → engine 统一 convert
// 动态 import：首屏不下载 ffmpeg.wasm 与 libheif（合计 ~700KB gzip），
// 只在用户真的用到某类别时才拉对应引擎。
// ─────────────────────────────────────────────────────────────
import type { Category, Engine } from '../types';

// 每个引擎模块只导出 convert，模块命名空间对象结构上就满足 Engine —— 不需要断言。
// 将来谁给引擎模块加了别的导出，这里也照样只要求 convert，不会静默放宽契约。
const LOADERS: Record<Category, () => Promise<Engine>> = {
  audio: () => import('./audioEngine'),
  video: () => import('./videoEngine'),
  image: () => import('./imageEngine'),
};

const cache = new Map<Category, Promise<Engine>>();

/** 加载（并缓存）某类别的引擎；失败时不缓存被拒 Promise，允许公网抖动后重试 */
export function loadEngine(category: Category): Promise<Engine> {
  let p = cache.get(category);
  if (!p) {
    p = LOADERS[category]().catch((err) => {
      cache.delete(category);
      throw err;
    });
    cache.set(category, p);
  }
  return p;
}

/** 预热：提前拉取某类别引擎（可在用户选 tab 时调用） */
export function preloadEngine(category: Category): void {
  void loadEngine(category).catch(() => {
    /* 预热失败不影响后续真正加载时的重试 */
  });
}
