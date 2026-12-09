// ─────────────────────────────────────────────────────────────
// 错误码 → 用户文案映射（site-spec §8）
// 所有引擎抛错必须携带 code 属性，UI 层只认 code。
// ─────────────────────────────────────────────────────────────

export const ErrorCodes = {
  // ── 主码 ──────────────────────────────────────────────
  // ERR_UNSUPPORTED / ERR_TOO_LARGE 的展示点在「加入列表」阶段的拒绝路径
  // （App.onRejected → messageFor）。损坏类失败由细分码给出更精确的文案。
  ERR_UNSUPPORTED: 'ERR_UNSUPPORTED', // 文件格式不在支持矩阵
  ERR_PARSE: 'ERR_PARSE', // 文件结构解析失败（头/块结构不符）
  ERR_TOO_LARGE: 'ERR_TOO_LARGE', // 超过大小上限（实际上限由 {detail} 传入）
  ERR_DECODE: 'ERR_DECODE', // 解码失败（音频/视频流）
  ERR_ENGINE_LOAD: 'ERR_ENGINE_LOAD', // 引擎加载失败（ffmpeg.wasm 网络/CDN 不可达）
  ERR_FFMPEG: 'ERR_FFMPEG', // ffmpeg 转码失败
  ERR_HEIC_DECODE: 'ERR_HEIC_DECODE', // HEIC/HEIF 解码失败
  ERR_CANCELED: 'ERR_CANCELED', // 用户取消
  ERR_UNKNOWN: 'ERR_UNKNOWN', // 兜底

  // ── 细分码 ────────────────────────────────────────────
  ERR_FFMPEG_OOM: 'ERR_FFMPEG_OOM', // → ERR_FFMPEG 细分：wasm 内存不足
  ERR_IMAGE_ENCODE: 'ERR_IMAGE_ENCODE', // → ERR_HEIC_DECODE 细分：canvas 编码失败
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/** 错误码 → 用户可读中文文案（site-spec §8.2 约定，含 {name}/{detail} 占位符） */
const MESSAGES: Record<string, string> = {
  ERR_UNSUPPORTED: '不支持的文件格式：{name}（支持格式见各标签页说明）',
  ERR_PARSE: '文件结构异常，无法读取：{name}',
  ERR_TOO_LARGE: '文件超过 {detail} 上限，浏览器本地转换暂不支持：{name}',
  ERR_DECODE: '音频/视频解码失败，文件可能已损坏或编码不受支持：{name}',
  ERR_ENGINE_LOAD: '转换引擎加载失败，请检查网络后刷新重试',
  ERR_FFMPEG: '转码失败（{detail}），可尝试更换目标格式或降低参数',
  ERR_HEIC_DECODE: 'HEIC/HEIF 图片解码失败，文件可能已损坏或非标准编码',
  ERR_CANCELED: '已取消：{name}',
  ERR_UNKNOWN: '发生未知错误，请重试（可联系支持反馈）',
  ERR_FFMPEG_OOM: '内存不足，建议关闭其他标签页、降低分辨率/码率后重试',
  ERR_IMAGE_ENCODE: '图片编码失败，请重试',
};

export function messageFor(code: string, vars?: { name?: string; detail?: string }): string {
  const tpl = MESSAGES[code] ?? MESSAGES[ErrorCodes.ERR_UNKNOWN];
  const detail = vars?.detail?.trim();
  return (
    tpl
      // 没有 detail 时连括号一起去掉，否则界面上会出现「转码失败（）」这种噪声
      .replace('（{detail}）', detail ? `（${detail.slice(0, 160)}）` : '')
      .replace('{detail}', detail ?? '')
      .replace('{name}', vars?.name ?? '')
  );
}

/** 是否为本系统定义的错误码（防止 DOMException 的 numeric .code 击穿 string 契约） */
export function isErrorCode(v: unknown): v is ErrorCode {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(MESSAGES, v);
}

/** 从任意异常安全提取错误码；非本系统错误（含 DOMException）一律归为 ERR_UNKNOWN */
export function errorCodeOf(e: unknown): ErrorCode {
  if (typeof e === 'object' && e !== null) {
    const code = (e as { code?: unknown }).code;
    if (isErrorCode(code)) return code;
  }
  return ErrorCodes.ERR_UNKNOWN;
}

/** 构造带 code 的引擎错误 */
export function engineError(code: ErrorCode, detail?: string): Error & { code: string } {
  const e = new Error(detail ?? code) as Error & { code: string };
  e.code = code;
  return e;
}

/** 是否取消类错误（AbortError） */
export function isAbortError(e: unknown): boolean {
  return (
    (e instanceof DOMException && e.name === 'AbortError') ||
    (typeof e === 'object' &&
      e !== null &&
      (e as { code?: string }).code === ErrorCodes.ERR_CANCELED)
  );
}
