// ─────────────────────────────────────────────────────────────
// 汇总进度区 ProgressArea（design-spec §5.6）
//  - 4 个计数徽标 + 整体进度条 + 成功/失败提示条
//  - 队列为空时隐藏整块
// ─────────────────────────────────────────────────────────────
import type { QueueStats } from '../types';
import { h } from '../utils/dom';

export class ProgressArea {
  private card: HTMLElement;
  private counts: Record<'running' | 'waiting' | 'done' | 'failed', HTMLElement>;
  private bar: HTMLElement;
  private note: HTMLElement;

  constructor(container: HTMLElement) {
    this.counts = {
      running: h('span', { class: 'count-badge count-running' }),
      waiting: h('span', { class: 'count-badge count-waiting' }),
      done: h('span', { class: 'count-badge count-done' }),
      failed: h('span', { class: 'count-badge count-failed' }),
    };
    this.bar = h(
      'div',
      {
        class: 'progress',
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': '0',
        'aria-label': '整体转换进度',
      },
      [h('div', { class: 'progress-bar', style: '--pct: 0%' })]
    );
    this.note = h('div', { class: 'progress-note' });

    this.card = h('div', { class: 'card card-pad progress-area', 'aria-live': 'polite' }, [
      h('div', { class: 'progress-head' }, [
        h('span', { class: 'section-title', text: '队列状态' }),
        h('div', { class: 'progress-counts' }, [
          this.counts.running,
          this.counts.waiting,
          this.counts.done,
          this.counts.failed,
        ]),
      ]),
      this.bar,
      this.note,
    ]);
    this.card.classList.add('hidden');
    container.appendChild(this.card);
  }

  update(stats: QueueStats, allDone: boolean, hasFailed: boolean): void {
    this.counts.running.textContent = `转换中 ${stats.running}`;
    this.counts.waiting.textContent = `排队中 ${stats.waiting}`;
    this.counts.done.textContent = `已完成 ${stats.done}`;
    this.counts.failed.textContent = `失败 ${stats.failed}`;

    const total = stats.done + stats.failed + stats.running + stats.waiting;
    if (total === 0) {
      this.card.classList.add('hidden');
      return;
    }
    this.card.classList.remove('hidden');
    const pct = Math.round(((stats.done + stats.failed) / total) * 100);
    const barInner = this.bar.firstChild as HTMLElement;
    barInner.style.setProperty('--pct', `${pct}%`);
    this.bar.setAttribute('aria-valuenow', String(pct));

    if (allDone && stats.done > 0 && !hasFailed) {
      this.note.className = 'progress-note';
      this.note.style.color = 'var(--success)';
      this.note.textContent = `✅ ${stats.done} 个文件全部转换完成，可单个下载或打包下载`;
    } else if (hasFailed) {
      this.note.className = 'progress-note';
      this.note.style.color = 'var(--warning)';
      this.note.textContent = '部分文件转换失败，可点击重试';
    } else {
      this.note.className = 'progress-note';
      this.note.style.color = '';
      this.note.textContent =
        stats.waiting > 0
          ? `正在处理… 还有 ${stats.waiting} 个文件排队等待`
          : stats.running > 0
            ? '正在转换，请稍候…'
            : '';
    }
  }
}
