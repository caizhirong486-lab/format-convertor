// ─────────────────────────────────────────────────────────────
// Toast 轻提示（design-spec §5.8）
//  - 固定右下角（移动端顶部居中），z-index 200
//  - 4 语义色；自动消失 3.5s；悬停暂停
//  - 去重 + 上限：批量添加文件时 reject 循环会连着弹一串同样的提示
// ─────────────────────────────────────────────────────────────
import { h } from '../utils/dom';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

/** 同时可见上限：再多就顶掉最旧的，避免遮住整个页面 */
const MAX_VISIBLE = 3;
const DURATION = 3500;

export class Toast {
  private polite: HTMLElement;
  private assertive: HTMLElement;
  /** key = `${type}|${message}` → 该提示的当前实例，用于去重 */
  private live = new Map<string, { el: HTMLElement; timer: number }>();

  constructor() {
    this.polite = this.createContainer('polite');
    this.assertive = this.createContainer('assertive');
    document.body.append(this.polite, this.assertive);
  }

  private createContainer(live: 'polite' | 'assertive'): HTMLElement {
    return h('div', {
      class: 'toast-container',
      // live region 只挂在容器上。每条 toast 再挂一份会形成嵌套 live region，
      // 读屏会把同一句话播两遍。
      role: live === 'assertive' ? 'alert' : 'status',
      'aria-live': live,
    });
  }

  show(message: string, type: ToastType = 'info'): void {
    const container = type === 'error' ? this.assertive : this.polite;
    const key = `${type}|${message}`;

    // 去重：同样内容的提示还在，就只把它的倒计时重置，不叠第二条
    const existing = this.live.get(key);
    if (existing && existing.el.isConnected) {
      window.clearTimeout(existing.timer);
      existing.timer = window.setTimeout(() => this.dismiss(key), DURATION);
      return;
    }

    const el = h('div', { class: `toast toast--${type}` }, [
      h('div', { class: 'toast-body' }, [h('div', { class: 'toast-msg', text: message })]),
    ]);
    container.appendChild(el);

    const entry = { el, timer: window.setTimeout(() => this.dismiss(key), DURATION) };
    this.live.set(key, entry);

    el.addEventListener('click', () => this.dismiss(key));
    // 悬停暂停：鼠标停在上面时不该在眼前消失
    el.addEventListener('mouseenter', () => window.clearTimeout(entry.timer));
    el.addEventListener('mouseleave', () => {
      entry.timer = window.setTimeout(() => this.dismiss(key), DURATION);
    });

    // 超出上限：顶掉最旧的
    while (container.children.length > MAX_VISIBLE) {
      const oldest = container.firstElementChild;
      if (!oldest) break;
      const oldestKey = [...this.live.entries()].find(([, v]) => v.el === oldest)?.[0];
      if (oldestKey) this.dismiss(oldestKey);
      else oldest.remove();
    }
  }

  private dismiss(key: string): void {
    const entry = this.live.get(key);
    if (!entry) return;
    this.live.delete(key);
    window.clearTimeout(entry.timer);
    entry.el.classList.add('is-leaving');
    window.setTimeout(() => entry.el.remove(), 160);
  }
}
