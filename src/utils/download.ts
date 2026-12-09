// ─────────────────────────────────────────────────────────────
// 下载工具：Blob → 下载；JSZip 批量打包（site-spec §6.5）
// ─────────────────────────────────────────────────────────────

/** 触发单个 Blob 下载 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // P3-32：固定 4s 在大文件上不够（下载还没真正开始就被回收）。
  // 留足窗口 + 页面卸载兜底释放，避免「点了下载没反应」这类玄学失败。
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  window.addEventListener('pagehide', () => URL.revokeObjectURL(url), { once: true });
}

/** 文件大小人类可读 */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

/** 去掉扩展名的文件名 */
export function basenameWithoutExt(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

/** 输出文件名：{原名去扩展名}.{targetExt} */
export function outputFilename(name: string, ext: string): string {
  return `${basenameWithoutExt(name)}.${ext}`;
}

/**
 * 避免 zip 内重名：加 (1)/(2) 后缀。
 * ⚠️ 有副作用：会把最终名字写进传入的 names 集合（登记占用）。
 * 名字改为 reserveNameInZip 以免被当成纯查询函数误用。
 */
export function reserveNameInZip(names: Set<string>, name: string): string {
  if (!names.has(name)) {
    names.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let i = 1;
  let candidate = `${base}(${i})${ext}`;
  while (names.has(candidate)) {
    i++;
    candidate = `${base}(${i})${ext}`;
  }
  names.add(candidate);
  return candidate;
}

/**
 * 批量打包 zip 下载。
 * @param files {name, blob}[] 已转换完成的文件
 */
export async function downloadZip(files: { name: string; blob: Blob }[]): Promise<void> {
  // 按需拉取 JSZip：静态 import 会把它焊进首屏主包，让「只想转一个 MP3」的用户
  // 也下载用不到的代码（审计 §2.5）
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const used = new Set<string>();
  for (const f of files) {
    zip.file(reserveNameInZip(used, f.name), f.blob);
  }
  // P2-10：产物本身已是 mp3/mp4/jpg 这类压缩媒体，DEFLATE level 6 纯耗 CPU
  // 且几乎无体积收益 → 直接用 STORE。streamFiles 让每个文件不再整块缓冲，
  // 峰值从「全部产物 ×2」降到「最大产物 + 累计包」。
  //
  // 真正的端到端流式（边生成边写盘）需要一个文件写入汇：只有 Chromium 系有
  // `showSaveFilePicker`，而本产品的主形态（macOS App 的 WKWebView、iOS Safari）都没有，
  // 且该分支在 e2e 里无法覆盖（headless 下需要真实用户手势与文件句柄）。
  // 与其上线一条一半用户走得到、另一半从未执行过的代码，不如把边界写在这里。
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE',
    streamFiles: true,
  });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  downloadBlob(blob, `format-convertor-${ts}.zip`);
}
