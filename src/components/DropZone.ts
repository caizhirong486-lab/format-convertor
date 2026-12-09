// ─────────────────────────────────────────────────────────────
// 拖拽区 DropZone（design-spec §5.2）
//  - 拖拽 + 点击选择；过滤不支持扩展名；跨类别文件 Toast 提示
//  - 键盘可达：Enter/Space 打开选择器
// ─────────────────────────────────────────────────────────────
import type { Category } from '../types';
import { h, icon } from '../utils/dom';
import {
  CATEGORY_EXTS,
  NARROW_QUERY,
  extOf,
  isSupportedExt,
  maxFileSize,
} from '../engines/formatRegistry';
import { formatSize } from '../utils/download';

export interface DropZoneHandlers {
  onFiles: (files: File[]) => void;
  onRejected: (files: File[], reason: 'unsupported' | 'wrong-category' | 'too-large') => void;
  /** 递归展开文件夹这类"既不是接受也不是拒绝"的告知 */
  onNotice?: (message: string) => void;
}

/** 类别 → input[accept] 字符串（元组直接 map，不需要断言成 readonly string[]） */
function acceptAttr(exts: readonly string[]): string {
  return exts.map((e) => `.${e}`).join(',');
}

/** 一次从文件夹里最多收多少个文件：相册目录动辄上千，收满会拖死页面 */
const MAX_FOLDER_FILES = 300;

/**
 * 递归展开拖入的文件夹。
 * 必须用 DataTransferItem.webkitGetAsEntry —— `dataTransfer.files` 对文件夹
 * 只会给出一个 size=0 的占位项（HEIC 用户通常整批相册导出，审计 §2.9）。
 */
async function collectFrom(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (out.length >= MAX_FOLDER_FILES) return;
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const f = await new Promise<File | null>((res) =>
      fileEntry.file(
        (file) => res(file),
        () => res(null)
      )
    );
    if (f) out.push(f);
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // readEntries 每批最多 100 条，必须循环读到空数组才算读完
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res) =>
      reader.readEntries(
        (entries) => res(entries),
        () => res([])
      )
    );
    if (batch.length === 0) return;
    for (const child of batch) {
      await collectFrom(child, out);
      if (out.length >= MAX_FOLDER_FILES) return;
    }
  }
}

export interface DropZoneHandle {
  /** 切换类别：更新过滤白名单与 accept，避免整块重渲染 */
  setCategory: (category: Category) => void;
}

export function renderDropZone(
  container: HTMLElement,
  category: Category,
  handlers: DropZoneHandlers
): DropZoneHandle {
  // 可变类别：setTab 时更新，闭包不再锁死初始类别
  let currentCategory: Category = category;

  const inputId = `fc-file-input-${Math.random().toString(36).slice(2, 8)}`;
  const input = h('input', {
    type: 'file',
    multiple: true,
    // tabindex -1：Tab 停靠点是 label（role=button + Enter/Space 转发）。
    // input 若也可 Tab 聚焦，焦点会停在一个 1px 视觉隐藏元素上——没有可见焦点环。
    tabindex: '-1',
    class: 'sr-only',
    id: inputId,
    accept: acceptAttr(CATEGORY_EXTS[currentCategory]),
  }) as HTMLInputElement;

  const main = h('div', { class: 'dropzone-main' }, [
    '拖入文件到此处，或 ',
    h('span', { class: 'link', text: '点击选择文件' }),
  ]);

  // 上限同时取决于「当前类别」和「是否窄屏」，所以文案必须是实时算的：
  // 写一次就固定会出现「显示 300MB、实际按 100MB 拒收」
  const hintText = () =>
    '支持 .MP3 .WAV .FLAC .M4A .AAC .OGG .OPUS .HEIC .JPG .PNG .WEBP .MP4 .MOV .MKV .AVI 等格式；' +
    `单个文件最大 ${formatSize(maxFileSize(currentCategory))}；可同时处理多个文件`;

  const hint = h('div', { class: 'dropzone-hint', text: hintText() });
  window.matchMedia(NARROW_QUERY).addEventListener('change', () => {
    hint.textContent = hintText();
  });

  // 用 <label for> 关联：点击由浏览器原生转发到 input，不需要 JS 监听，
  // 「父容器 click → input.click() → 冒泡回父容器」的递归从结构上不可能发生。
  // input 放在 label 外部，因此它的 click 也不会冒泡进 label。
  const dz = h(
    'label',
    {
      class: 'dropzone',
      for: inputId,
      role: 'button',
      tabindex: '0',
      'aria-label': '选择或拖入文件',
    },
    [icon('upload', 40), main, hint]
  ) as HTMLElement;

  // 键盘触发（label 不是原生可聚焦控件，需手动转发）
  dz.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });

  // 拖拽三态
  let dragDepth = 0;
  dz.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dz.classList.add('is-dragover');
  });
  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  dz.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dz.classList.remove('is-dragover');
  });
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dz.classList.remove('is-dragover');
    const dt = e.dataTransfer;
    if (!dt) return;
    const plain = Array.from(dt.files);
    // webkitGetAsEntry 必须在 drop 事件里同步取，事件结束后 entry 就失效了
    const entries: FileSystemEntry[] = [];
    for (const item of Array.from(dt.items)) {
      const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
      if (entry) entries.push(entry);
    }
    if (entries.length === 0) {
      if (plain.length > 0) dispatch(plain);
      return;
    }
    void (async () => {
      const out: File[] = [];
      for (const entry of entries) await collectFrom(entry, out);
      if (out.length >= MAX_FOLDER_FILES) {
        handlers.onNotice?.(
          `文件夹内文件过多，本次只取前 ${MAX_FOLDER_FILES} 个；如需更多请分批拖入。`
        );
      }
      const files = out.length > 0 ? out : plain;
      if (files.length > 0) dispatch(files);
    })();
  });

  input.addEventListener('change', () => {
    if (input.files && input.files.length > 0) {
      dispatch(Array.from(input.files));
      input.value = '';
    }
  });

  function dispatch(files: File[]) {
    const limit = maxFileSize(currentCategory);
    const accepted: File[] = [];
    const tooLarge: File[] = [];
    const wrongCategory: File[] = [];
    const unsupported: File[] = [];
    for (const f of files) {
      const ext = extOf(f.name);
      const inCategory = isSupportedExt(currentCategory, ext);
      // 「本站支持但属于别的类别」必须和「完全不支持」分开报，否则文案自相矛盾
      // （「暂不支持 .mp4……当前支持 MP4……等格式」）
      const knownSomewhere = Object.values(CATEGORY_EXTS).some((list) => list.includes(ext));
      if (!inCategory) {
        if (knownSomewhere) wrongCategory.push(f);
        else unsupported.push(f);
      } else if (f.size > limit) {
        tooLarge.push(f);
      } else {
        accepted.push(f);
      }
    }
    if (accepted.length > 0) handlers.onFiles(accepted);
    if (tooLarge.length > 0) handlers.onRejected(tooLarge, 'too-large');
    if (wrongCategory.length > 0) handlers.onRejected(wrongCategory, 'wrong-category');
    if (unsupported.length > 0) handlers.onRejected(unsupported, 'unsupported');
  }

  // input 置于 label 之外：既被 label 的 for 关联，又不在 label 的冒泡路径上
  container.appendChild(dz);
  container.appendChild(input);

  return {
    setCategory(next: Category) {
      currentCategory = next;
      input.setAttribute('accept', acceptAttr(CATEGORY_EXTS[next]));
      hint.textContent = hintText(); // 每个类别的上限不同，文案跟着换
    },
  };
}
