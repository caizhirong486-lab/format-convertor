// ─────────────────────────────────────────────────────────────
// 诊断信息（审计 §2.12）
// 纯前端、零上传的产品没有后端，用户要向支持方报障时唯一能交出去的
// 就是剪贴板里的一段文本。所以失败必须可复制，而不是只有一行红字。
// ─────────────────────────────────────────────────────────────
import type { FileItem } from '../types';
import { formatSize } from './download';
import { messageFor } from './errorCodes';

/** 引擎日志尾部进报告时保留的长度（足够看清失败原因，又不至于塞进几十 KB） */
const DETAIL_LIMIT = 2000;

/** 报告只读这些字段，因此不必依赖完整的 FileItem（也才可被单测覆盖） */
export type DiagnosticsInput = Pick<
  FileItem,
  | 'name'
  | 'size'
  | 'category'
  | 'errorCode'
  | 'errorDetail'
  | 'targetOptions'
  | 'startedAt'
  | 'finishedAt'
>;

/** 组装可复制的诊断报告。字段顺序按「支持方最先要看的」排 */
export function buildDiagnostics(item: DiagnosticsInput): string {
  const code = item.errorCode ?? 'ERR_UNKNOWN';
  const lines = [
    '格式转换 · 诊断信息',
    `时间：${new Date().toISOString()}`,
    `文件：${item.name}（${formatSize(item.size)}，类别 ${item.category}）`,
    `错误码：${code}`,
    `提示：${messageFor(code, { name: item.name })}`,
  ];
  if (item.errorDetail) lines.push(`引擎输出：${item.errorDetail.slice(0, DETAIL_LIMIT)}`);
  lines.push(`目标参数：${JSON.stringify(item.targetOptions)}`);
  if (item.startedAt && item.finishedAt) {
    lines.push(`耗时：${item.finishedAt - item.startedAt} ms`);
  }
  lines.push(`UA：${navigator.userAgent}`);
  return lines.join('\n');
}

/**
 * 复制到剪贴板。navigator.clipboard 需要安全上下文（http://localhost 与
 * https 可用；App 壳里加载的 127.0.0.1 视浏览器策略而定），
 * 拿不到时退回 execCommand，两条路都失败才报失败。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 权限被拒或非安全上下文，继续走兜底 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('aria-hidden', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
