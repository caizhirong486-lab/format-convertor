// ─────────────────────────────────────────────────────────────
// 进度语义（审计 §2.2）
// wasm 单线程转码通常慢于实时数十倍，只有一个百分比数字时用户会认定页面卡死。
// 这里不依赖 ffprobe（多一套 wasm 依赖不划算）：进度比例本身就能反推剩余时间。
// ─────────────────────────────────────────────────────────────

/** 引擎加载占 0~0.2（见 ffmpegRunner 的进度映射），之后才是真正转码 */
export const LOAD_PHASE_END = 0.2;

/** 毫秒 → m:ss（超过 1 小时走 h:mm:ss） */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '--:--';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * 用「已用时间 / 已完成比例」反推剩余时间。
 * 比例太小时估计会离谱（前 1% 抖动能算出几十分钟），所以给一个下限。
 */
export function estimateRemainingMs(
  startedAt: number | null,
  progress: number,
  now: number
): number | null {
  if (!startedAt || progress < 0.05 || progress >= 1) return null;
  const elapsed = now - startedAt;
  if (elapsed <= 0) return null;
  return (elapsed / progress) * (1 - progress);
}

/** 转换进行中的可读状态文案（加载阶段与转码阶段分开，否则用户看着 5% 以为死了） */
export function runningLabel(
  item: {
    progress: number;
    startedAt: number | null;
  },
  now: number = Date.now()
): string {
  if (item.progress < LOAD_PHASE_END) return '加载转换引擎…';
  const pct = Math.round(item.progress * 100);
  const remaining = estimateRemainingMs(item.startedAt, item.progress, now);
  if (remaining === null) return `转换中 ${pct}%`;
  const elapsed = item.startedAt ? now - item.startedAt : 0;
  return `转换中 ${pct}% · 已用 ${formatDuration(elapsed)} · 剩余约 ${formatDuration(remaining)}`;
}
