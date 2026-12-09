// ─────────────────────────────────────────────────────────────
// 文件列表 FileList（design-spec §5.3）
//  - 状态徽标 5 态、行内进度条（渐变 + 加载 stripes）、错误行红字 + 错误码
//  - 移除（=取消 AbortController）、下载、重新转换、勾选批量下载
//  - 行缓存：进度/状态变化原地更新，不整表重建（避免闪烁）
// ─────────────────────────────────────────────────────────────
import type { FileItem } from '../types';
import { h, icon } from '../utils/dom';
import { formatSize } from '../utils/download';
import { messageFor } from '../utils/errorCodes';
import { runningLabel } from '../utils/progress';
import { FORMAT_INFO } from '../engines/formatRegistry';

export interface FileListHandlers {
  onRemove: (id: string) => void;
  onDownload: (id: string) => void;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
  onCopyDiagnostics: (id: string) => void;
  onSelect: (id: string, selected: boolean) => void;
  onSelectAll: (selected: boolean) => void;
  onConvertAll: () => void;
  onDownloadAll: () => void;
}

interface RowRefs {
  row: HTMLElement;
  icon: HTMLElement;
  metaSlot: HTMLElement;
  badge: HTMLElement;
  badgeText: HTMLElement | null;
  actions: HTMLElement;
  checkbox: HTMLInputElement | null;
  progressWrap: HTMLElement | null;
  progressBar: HTMLElement | null;
}

export class FileListView {
  private handlers: FileListHandlers;
  private list: HTMLElement;
  private rows = new Map<string, RowRefs>();
  private batchBar: HTMLElement | null = null;
  private selectAll: HTMLInputElement | null = null;
  private currentFiles: FileItem[] = [];
  private selected: Set<string>;

  constructor(container: HTMLElement, handlers: FileListHandlers, selected: Set<string>) {
    this.handlers = handlers;
    this.selected = selected;
    this.list = h('div', { class: 'file-list', 'aria-label': '文件列表' });
    container.appendChild(this.list);
  }

  /** 全量重建（新增/删除文件时调用） */
  rebuild(files: FileItem[]): void {
    this.rows.clear();
    this.currentFiles = files;
    this.list.replaceChildren();
    for (const f of files) {
      this.list.appendChild(this.buildRow(f));
    }
    this.buildBatchBar(files);
  }

  /** 原地更新某行的状态/进度 */
  updateRow(item: FileItem): void {
    const ref = this.rows.get(item.id);
    if (!ref) return;
    ref.row.className = `file-row status-${item.status}`;
    this.updateMeta(ref, item);
    this.updateBadge(ref, item);
    this.updateActions(ref, item);
    this.updateCheckbox(ref, item);
  }

  private buildRow(item: FileItem): HTMLElement {
    const ref: RowRefs = {
      row: h('div', { class: `file-row status-${item.status}`, 'data-id': item.id }) as HTMLElement,
      icon: h('span', { class: 'file-icon' }, [icon(this.iconName(item), 24)]),
      metaSlot: h('div', { class: 'file-info' }, [
        h('div', { class: 'file-name', text: item.name }),
        h('div', { class: 'file-meta' }),
      ]),
      badge: h('span', { class: `badge status-${item.status}` }),
      badgeText: null,
      actions: h('div', { class: 'row-actions' }),
      checkbox: null,
      progressWrap: null,
      progressBar: null,
    };
    ref.row.append(ref.icon, ref.metaSlot, ref.badge, ref.actions);
    this.updateMeta(ref, item);
    this.updateBadge(ref, item);
    this.updateActions(ref, item);
    this.updateCheckbox(ref, item);
    this.rows.set(item.id, ref);
    return ref.row;
  }

  private iconName(item: FileItem): string {
    if (item.status === 'done') return 'check';
    if (item.category === 'audio') return 'audio';
    if (item.category === 'video') return 'video';
    return 'image';
  }

  private updateMeta(ref: RowRefs, item: FileItem): void {
    const slot = ref.metaSlot.lastChild as HTMLElement;
    if (item.status === 'running') {
      const pct = Math.round(item.progress * 100);
      const label = runningLabel(item);
      if (ref.progressBar) {
        // 已有进度条：更新宽度与 role="progressbar" 外壳的 ARIA 值
        ref.progressBar.style.setProperty('--pct', `${pct}%`);
        ref.progressWrap?.setAttribute('aria-valuenow', String(pct));
        ref.progressWrap?.setAttribute('aria-valuetext', label);
        if (ref.badgeText) ref.badgeText.textContent = label;
        return;
      }
      const bar = h(
        'div',
        {
          class: 'progress',
          role: 'progressbar',
          'aria-valuemin': '0',
          'aria-valuemax': '100',
          'aria-valuenow': String(pct),
          'aria-label': `${item.name} 转换进度`,
          'aria-valuetext': label,
        },
        [h('div', { class: 'progress-bar', style: `--pct: ${pct}%` })]
      );
      // replaceWith 已把 bar 放进 slot 的位置（slot 同时被摘出），
      // 不能再对已游离的 slot 做 replaceChild —— 会抛 NotFoundError
      slot.replaceWith(bar);
      ref.progressWrap = bar;
      ref.progressBar = bar.querySelector('.progress-bar');
    } else {
      ref.progressWrap = null;
      ref.progressBar = null;
      const el = h('div', { class: 'file-meta' });
      if (item.status === 'done' && item.output) {
        const src = FORMAT_INFO[item.ext]?.label ?? item.ext.toUpperCase();
        const dst = FORMAT_INFO[item.output.ext]?.label ?? item.output.ext.toUpperCase();
        el.textContent = `${formatSize(item.size)} · ${src} → ${dst} · 输出 ${formatSize(item.output.size)}`;
      } else if (item.status === 'error') {
        const line = h('div', { class: 'file-error-line', role: 'alert' });
        const msg = h('span', {
          text: item.errorCode ? messageFor(item.errorCode, { name: item.name }) : '转换失败',
        });
        line.appendChild(msg);
        if (item.errorCode)
          line.appendChild(h('span', { class: 'file-error-code', text: ` #${item.errorCode}` }));
        // 纯前端产品没有后端日志，可复制的诊断文本是唯一报障通道（审计 §2.12）
        const copy = h('button', { class: 'text-btn', text: '复制诊断信息' });
        copy.addEventListener('click', () => this.handlers.onCopyDiagnostics(item.id));
        line.appendChild(copy);
        const wrap = h('div', { class: 'file-error-wrap' }, [line]);
        slot.replaceWith(wrap);
        return;
      } else {
        el.textContent = `${formatSize(item.size)} · ${item.status === 'pending' ? '排队中' : item.category === 'audio' ? '音频' : item.category === 'video' ? '视频' : '图片'}`;
      }
      // slot 就是 lastChild，不必再取一次
      if (slot && slot.parentNode) {
        slot.replaceWith(el);
      } else {
        ref.metaSlot.appendChild(el);
      }
    }
  }

  private updateBadge(ref: RowRefs, item: FileItem): void {
    ref.badge.className = `badge status-${item.status}`;
    ref.badge.replaceChildren();
    if (item.status === 'running') {
      ref.badge.appendChild(h('span', { class: 'spinner' }));
      ref.badgeText = h('span', {
        class: 'badge-text',
        text: runningLabel(item),
      });
      ref.badge.appendChild(ref.badgeText);
    } else if (item.status === 'pending') {
      ref.badge.textContent = '排队中';
    } else if (item.status === 'done') {
      ref.badge.textContent = '已转换 · 点击下载';
    } else if (item.status === 'error') {
      ref.badge.textContent = '失败';
      ref.badge.title = item.errorCode ? messageFor(item.errorCode, { name: item.name }) : '';
    } else if (item.status === 'canceled') {
      ref.badge.textContent = '已取消';
    } else {
      ref.badge.textContent = '待转换';
    }
  }

  private updateActions(ref: RowRefs, item: FileItem): void {
    ref.actions.replaceChildren();
    if (item.status === 'done') {
      const d = h('button', { class: 'text-btn', text: '下载' });
      d.addEventListener('click', () => this.handlers.onDownload(item.id));
      ref.actions.appendChild(d);
    } else if (item.status === 'error' || item.status === 'canceled') {
      const r = h('button', { class: 'text-btn', text: '重新转换' });
      r.addEventListener('click', () => this.handlers.onRetry(item.id));
      ref.actions.appendChild(r);
    }
    // 「取消」与「移除」是两件事：取消只中止任务、行留在列表里给出诚实状态，
    // 移除才把条目请出列表（审计 §2.1）
    if (item.status === 'pending' || item.status === 'running') {
      const c = h('button', { class: 'text-btn', text: '取消' });
      c.addEventListener('click', () => this.handlers.onCancel(item.id));
      ref.actions.appendChild(c);
    }
    const rm = h('button', { class: 'text-btn danger', text: '移除' });
    rm.addEventListener('click', () => this.handlers.onRemove(item.id));
    ref.actions.appendChild(rm);
  }

  private updateCheckbox(ref: RowRefs, item: FileItem): void {
    const show = item.status === 'done';
    const existing = ref.row.querySelector('.file-check');
    if (show && !existing) {
      const cb = h('input', {
        class: 'file-check',
        type: 'checkbox',
        'aria-label': `选择 ${item.name}`,
        checked: this.selected.has(item.id),
      }) as HTMLInputElement;
      cb.addEventListener('change', () => this.handlers.onSelect(item.id, cb.checked));
      ref.row.insertBefore(cb, ref.row.firstChild);
      ref.checkbox = cb;
    } else if (!show && existing) {
      existing.remove();
      ref.checkbox = null;
    } else if (existing && ref.checkbox) {
      ref.checkbox.checked = this.selected.has(item.id);
    }
  }

  private buildBatchBar(files: FileItem[]): void {
    this.batchBar?.remove();
    this.selectAll = null;
    if (files.length === 0) return;
    const hint = h('div', {
      class: 'batch-hint',
      text: `已选择 ${this.selected.size} 个文件，可批量转换后打包下载。`,
    });
    const conv = h('button', { class: 'btn btn-primary btn-lg', text: '全部转换' });
    const dl = h('button', {
      class: 'btn btn-secondary btn-lg',
      text: '下载全部（ZIP）',
    }) as HTMLButtonElement;
    conv.addEventListener('click', () => this.handlers.onConvertAll());
    dl.addEventListener('click', () => this.handlers.onDownloadAll());
    dl.disabled = !files.some((f) => f.status === 'done');

    // 全选：批量场景下一个个勾选太慢
    const selectable = files.filter((f) => f.status === 'done');
    const all = h('input', {
      class: 'file-check',
      type: 'checkbox',
      id: 'fc-select-all',
    }) as HTMLInputElement;
    all.disabled = selectable.length === 0;
    all.addEventListener('change', () => this.handlers.onSelectAll(all.checked));
    this.selectAll = all;

    const bar = h('div', { class: 'batch-bar' }, [
      h('div', { class: 'batch-select' }, [
        all,
        h('label', { class: 'field-label', for: 'fc-select-all', text: '全选' }),
      ]),
      hint,
      h('div', { class: 'batch-actions' }, [conv, dl]),
    ]);
    this.batchBar = bar;
    this.list.appendChild(bar);
    this.syncSelectAll();
  }

  /** 全选框跟随：全勾 = checked，部分勾 = indeterminate */
  private syncSelectAll(): void {
    if (!this.selectAll) return;
    const selectable = this.currentFiles.filter((f) => f.status === 'done');
    const picked = selectable.filter((f) => this.selected.has(f.id)).length;
    this.selectAll.checked = selectable.length > 0 && picked === selectable.length;
    this.selectAll.indeterminate = picked > 0 && picked < selectable.length;
  }

  updateSelectedCount(count: number): void {
    const hint = this.batchBar?.querySelector('.batch-hint');
    if (hint) hint.textContent = `已选择 ${count} 个文件，可批量转换后打包下载。`;
    this.syncSelectAll();
  }
}
