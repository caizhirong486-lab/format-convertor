// ─────────────────────────────────────────────────────────────
// 下载区 DownloadArea（design-spec §5.7）
//  - 勾选统计 + 下载全部(ZIP) / 单文件下载 / 清空列表
// ─────────────────────────────────────────────────────────────
import { h } from '../utils/dom';

export interface DownloadAreaHandlers {
  onDownloadZip: () => void;
  onDownloadSelected: () => void;
  onClear: () => void;
}

export class DownloadArea {
  private countEl: HTMLElement;
  private zipBtn: HTMLButtonElement;
  private selBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;

  constructor(container: HTMLElement, handlers: DownloadAreaHandlers) {
    this.countEl = h('span', { class: 'download-count' });

    this.zipBtn = h('button', {
      class: 'btn btn-primary',
      text: '下载全部（ZIP）',
    }) as HTMLButtonElement;
    this.selBtn = h('button', {
      class: 'btn btn-secondary',
      text: '下载选中',
    }) as HTMLButtonElement;
    this.clearBtn = h('button', { class: 'btn btn-danger', text: '清空列表' }) as HTMLButtonElement;

    this.zipBtn.addEventListener('click', () => handlers.onDownloadZip());
    this.selBtn.addEventListener('click', () => handlers.onDownloadSelected());
    this.clearBtn.addEventListener('click', () => handlers.onClear());

    const card = h('div', { class: 'card card-pad download-area' }, [
      h('div', { class: 'download-head' }, [
        h('span', { class: 'section-title', text: '下载' }),
        this.countEl,
      ]),
      h('div', { class: 'download-btns' }, [this.zipBtn, this.selBtn, this.clearBtn]),
    ]);
    container.appendChild(card);
  }

  update(selectedCount: number, doneCount: number, totalFiles: number): void {
    this.countEl.textContent = `已选 ${selectedCount} 个文件`;
    this.zipBtn.disabled = doneCount === 0;
    // 勾选框只在 done 行出现，因此「至少勾选 1 个」即可用（多个会打包成 ZIP）
    this.selBtn.disabled = selectedCount === 0;
    this.clearBtn.disabled = totalFiles === 0;
  }
}
