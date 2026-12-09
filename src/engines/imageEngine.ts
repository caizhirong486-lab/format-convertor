// ─────────────────────────────────────────────────────────────
// 图片引擎（site-spec §6.4）
//  - heic/heif：按需动态加载 libheif-js（~2MB wasm-bundle，仅真正转 HEIC 时才下载）→ ImageData → canvas
//  - 其他：createImageBitmap(blob) → canvas（首屏与普通图片转换零 wasm 下载）
//  - 统一：缩放（scaleMode/scaleValue/keepAspect/maxDimension）→ toBlob 编码
//  - 进度两段式：解码 0~0.9 + 编码 0.9~1
//  - 注意：gif 输入取首帧（createImageBitmap 默认）；浏览器不能编码 GIF，故无 gif 输出
// ─────────────────────────────────────────────────────────────
import type { EngineContext, EngineResult, ImageTargetOptions } from '../types';
import { engineError, ErrorCodes } from '../utils/errorCodes';

type LibheifModule = typeof import('libheif-js/wasm-bundle');
let heifLoader: Promise<LibheifModule['default']> | null = null;

/** 仅在处理 HEIC/HEIF 时才下载 2MB 的 libheif wasm-bundle；失败不缓存以允许重试 */
function loadLibheif(): Promise<LibheifModule['default']> {
  if (!heifLoader) {
    heifLoader = import('libheif-js/wasm-bundle')
      .then((m) => m.default)
      .catch((err) => {
        heifLoader = null;
        throw err;
      });
  }
  return heifLoader;
}

const MIME: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export async function convert(ctx: EngineContext): Promise<EngineResult> {
  const opts = ctx.targetOptions as ImageTargetOptions;
  const { file, onProgress, signal } = ctx;
  const format = opts.format;

  // ── 解码阶段 ──────────────────────────────────────────
  onProgress(0.05);
  if (signal?.aborted) throw engineError(ErrorCodes.ERR_CANCELED);

  const isHeic = /\.(heic|heif)$/i.test(file.name);
  let source: ImageBitmap | ImageData;
  let srcW: number;
  let srcH: number;

  if (isHeic) {
    // HEIC/HEIF：libheif 解码（不经过 ffmpeg）→ RGBA ImageData
    const d = await decodeHeic(file, onProgress);
    source = d.data;
    srcW = d.width;
    srcH = d.height;
    onProgress(0.5);
  } else {
    // 其他格式：createImageBitmap（gif 默认取首帧）
    // imageOrientation:'from-image' 必需：不指定时浏览器不套用 EXIF 方向，
    // iPhone/相机拍的 JPEG 会横躺输出
    try {
      source = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw engineError(ErrorCodes.ERR_DECODE);
    }
    srcW = source.width;
    srcH = source.height;
    onProgress(0.6);
  }

  // ── 缩放阶段（P2-30）：优先在位图层完成 ─────────────────
  // 老做法是「全尺寸 canvas + drawImage 缩小」，4K 图要额外开一张
  // 3024×4032×4B ≈ 48MB 的画布。createImageBitmap 的 resize 选项让浏览器
  // 一步产出目标尺寸，省掉那张全尺寸画布与一次全尺寸绘制。
  const { w, h } = computeTargetSize(opts, srcW, srcH);
  let canvas: HTMLCanvasElement;
  if (w === srcW && h === srcH) {
    canvas = drawToCanvas(source, srcW, srcH);
  } else {
    const small = await tryResizeBitmap(source, w, h);
    if (small) {
      closeIfBitmap(source);
      canvas = drawToCanvas(small, w, h);
      small.close();
    } else {
      // 浏览器不支持 resize 选项（如 Safari 16-）→ 退回原来的全尺寸画布缩放
      const full = drawToCanvas(source, srcW, srcH);
      closeIfBitmap(source);
      canvas = scaleCanvas(full, w, h, format);
    }
  }
  onProgress(0.7);

  return await encodeCanvas(canvas, opts, format, onProgress, signal);
}

/** libheif 解码 HEIC/HEIF → RGBA ImageData */
async function decodeHeic(
  file: File,
  onProgress: (r: number) => void
): Promise<{ width: number; height: number; data: ImageData }> {
  let libheif: LibheifModule['default'];
  try {
    libheif = await loadLibheif();
  } catch (e) {
    throw engineError(ErrorCodes.ERR_ENGINE_LOAD, String(e).slice(0, 200));
  }
  const buf = await file.arrayBuffer();
  let images;
  try {
    const decoder = new libheif.HeifDecoder();
    images = decoder.decode(buf);
  } catch {
    throw engineError(ErrorCodes.ERR_HEIC_DECODE);
  }
  if (!images || images.length === 0) {
    throw engineError(ErrorCodes.ERR_HEIC_DECODE);
  }
  const image = images[0]; // 取第一帧
  // 注意：libheif-js 无 get_orientation API，但实测其 get_width/get_height
  // 已返回「应用变换后」的尺寸（iPhone HEIC，EXIF orientation=6，解出
  // 3024×4032 竖图正确），因此这里不要再按 EXIF 二次旋转，否则会转错方向。
  const w = image.get_width();
  const h = image.get_height();
  if (!w || !h || w > 16384 || h > 16384) {
    throw engineError(ErrorCodes.ERR_HEIC_DECODE);
  }
  onProgress(0.3);

  // 官方契约：data 缓冲必须由调用方预分配。只传 {width,height} 时 wasm 内部
  // 执行 A.data.set(...) 抛 TypeError（未捕获、回调永不触发）→ 任务永久卡死。
  const data = await new Promise<ImageData>((resolve, reject) => {
    const out = new ImageData(w, h);
    // 兜底：wasm 内部异常会逃逸成未捕获错误、回调不触发，必须靠超时收敛成可显示的错误
    const timer = window.setTimeout(() => reject(engineError(ErrorCodes.ERR_HEIC_DECODE)), 30_000);
    try {
      image.display(out, (d) => {
        window.clearTimeout(timer);
        if (d) resolve(d);
        else reject(engineError(ErrorCodes.ERR_HEIC_DECODE));
      });
    } catch (e) {
      window.clearTimeout(timer);
      reject(e);
    }
  });
  onProgress(0.45);
  return { width: w, height: h, data };
}

/** 缩放计算（site-spec §5.3）：返回目标宽高 */
function computeTargetSize(
  opts: ImageTargetOptions,
  srcW: number,
  srcH: number
): { w: number; h: number } {
  let w = srcW;
  let h = srcH;
  const { scaleMode, scaleValue, keepAspect, maxDimension } = opts;

  if (scaleMode === 'percent') {
    const pct = Math.max(1, Math.min(200, scaleValue || 100)) / 100;
    w = Math.max(1, Math.round(srcW * pct));
    h = Math.max(1, Math.round(srcH * pct));
  } else if (scaleMode === 'fixedWidth') {
    const tw = Math.max(1, Math.round(scaleValue || srcW));
    if (keepAspect) {
      h = Math.max(1, Math.round((srcH / srcW) * tw));
    } else {
      h = srcH;
    }
    w = tw;
  } else if (scaleMode === 'fixedHeight') {
    const th = Math.max(1, Math.round(scaleValue || srcH));
    if (keepAspect) {
      w = Math.max(1, Math.round((srcW / srcH) * th));
    } else {
      w = srcW;
    }
    h = th;
  }

  // 最长边限制（等比缩小）
  if (maxDimension > 0) {
    const longest = Math.max(w, h);
    if (longest > maxDimension) {
      const ratio = maxDimension / longest;
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }
  }

  return { w, h };
}

/** canvas → Blob（quality 仅 jpeg/webp 生效；png 恒默认） */
function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number | undefined
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(engineError(ErrorCodes.ERR_IMAGE_ENCODE))),
      mime,
      quality
    );
  });
}

/**
 * 在位图层缩放。返回 null = 浏览器忽略/不支持 resize 选项，调用方需退回 canvas 缩放。
 * 校验返回位图的实际尺寸：Safari 16- 及更早的实现会静默忽略这些选项，
 * 只看「没抛异常」会静默输出一张没缩小的图。
 */
async function tryResizeBitmap(
  src: ImageBitmap | ImageData,
  w: number,
  h: number
): Promise<ImageBitmap | null> {
  try {
    const b = await createImageBitmap(src as ImageBitmapSource, {
      resizeWidth: w,
      resizeHeight: h,
      resizeQuality: 'high',
    });
    if (b.width === w && b.height === h) return b;
    b.close();
    return null;
  } catch {
    return null;
  }
}

/** 把解码结果画进一张等尺寸画布 */
function drawToCanvas(src: ImageBitmap | ImageData, w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw engineError(ErrorCodes.ERR_IMAGE_ENCODE);
  if (src instanceof ImageData) g.putImageData(src, 0, 0);
  else g.drawImage(src, 0, 0);
  return canvas;
}

/** 退回路径：全尺寸画布 → 缩小画布 */
function scaleCanvas(
  full: HTMLCanvasElement,
  w: number,
  h: number,
  format: string
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw engineError(ErrorCodes.ERR_IMAGE_ENCODE);
  // jpeg 无 alpha：背景填白
  if (format === 'jpeg') {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(full, 0, 0, w, h);
  return canvas;
}

function closeIfBitmap(src: ImageBitmap | ImageData): void {
  if (!(src instanceof ImageData)) src.close();
}

/** 编码阶段（0.9 ~ 1）：画布已是最终尺寸，这里只负责白底与编码 */
async function encodeCanvas(
  canvas: HTMLCanvasElement,
  opts: ImageTargetOptions,
  format: string,
  onProgress: (r: number) => void,
  signal: AbortSignal
): Promise<EngineResult> {
  if (signal?.aborted) throw engineError(ErrorCodes.ERR_CANCELED);

  // jpeg 无 alpha：铺白底（png 透明图转 jpeg）。destination-over 只填透明区
  if (format === 'jpeg') {
    const g = canvas.getContext('2d');
    if (g) {
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.globalCompositeOperation = 'source-over';
    }
  }

  const mime = MIME[format] ?? 'image/jpeg';
  const quality = format === 'jpeg' || format === 'webp' ? opts.quality : undefined;
  onProgress(0.9);
  const blob = await canvasToBlob(canvas, mime, quality);
  onProgress(1);
  return { blob, ext: format, mime, size: blob.size };
}
