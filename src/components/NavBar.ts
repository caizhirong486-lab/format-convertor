// ─────────────────────────────────────────────────────────────
// 顶栏 NavBar：品牌 + 信任徽章 + tab 切换 + 主题切换（design-spec §5.1）
// ─────────────────────────────────────────────────────────────
import type { Category } from '../types';
import { h, icon } from '../utils/dom';
import { CATEGORY_LABEL } from '../engines/formatRegistry';

const TABS: Category[] = ['audio', 'video', 'image'];

/** 三个 tab 共用的工作区面板 id（App.ts 里给 .main-grid 加上） */
export const WORKSPACE_PANEL_ID = 'fc-workspace';

export interface NavBarHandlers {
  onTabChange: (tab: Category) => void;
  onThemeToggle: () => void;
}

export interface NavBarController {
  setActiveTab(tab: Category): void;
  setThemeIcon(light: boolean): void;
}

export function renderNavBar(container: HTMLElement, handlers: NavBarHandlers): NavBarController {
  const brand = h('div', { class: 'brand' }, [
    icon('logo', 22),
    h('span', { class: 'brand-name', text: '全能格式转换' }),
    h('span', { class: 'brand-badge', text: '🔒 本地处理 · 免上传' }),
  ]);

  const tablist = h('div', { class: 'tabs', role: 'tablist', 'aria-label': '转换类别' });
  const tabBtns: HTMLButtonElement[] = [];

  for (const t of TABS) {
    const btn = h('button', {
      class: 'tab',
      role: 'tab',
      id: `tab-${t}`,
      // P2-31：此前指向 panel-audio/video/image，全页无这些 id（实测
      // ctrlExists:false）。三个 tab 共用同一个工作区面板，指向它即可。
      'aria-controls': WORKSPACE_PANEL_ID,
      'aria-selected': t === 'audio',
      text: CATEGORY_LABEL[t],
    }) as HTMLButtonElement;
    btn.addEventListener('click', () => handlers.onTabChange(t));
    tabBtns.push(btn);
    tablist.appendChild(btn);
  }

  // 键盘：←/→ 切换、Home/End（design-spec §7.2）
  tablist.addEventListener('keydown', (e) => {
    const idx = tabBtns.findIndex((b) => b.getAttribute('aria-selected') === 'true');
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      let next = idx;
      if (e.key === 'ArrowRight') next = (idx + 1) % TABS.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + TABS.length) % TABS.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = TABS.length - 1;
      handlers.onTabChange(TABS[next]);
      tabBtns[next].focus();
    }
  });

  const isLight = document.documentElement.dataset.theme === 'light';
  const themeBtn = h(
    'button',
    {
      class: 'theme-btn',
      'aria-label': '切换浅色/深色模式',
      'aria-pressed': isLight ? 'true' : 'false',
      title: isLight ? '切换到深色模式' : '切换到浅色模式',
    },
    [icon(isLight ? 'sun' : 'moon', 18)]
  ) as HTMLButtonElement;
  themeBtn.addEventListener('click', () => handlers.onThemeToggle());

  const navRight = h('div', { class: 'nav-right' }, [tablist, themeBtn]);

  const nav = h('nav', { class: 'navbar', role: 'navigation' }, [brand, navRight]);
  container.appendChild(nav);

  // 控制器直接返回，不再挂在 DOM expando 上：后者要靠 `host.firstChild as
  // unknown as {...}` 强转逃逸类型系统，且一旦子节点顺序变动就碎。
  return {
    setActiveTab(tab: Category): void {
      tabBtns.forEach((b, i) => {
        const selected = TABS[i] === tab;
        b.setAttribute('aria-selected', selected ? 'true' : 'false');
        // roving tabindex：只有选中项可 Tab 到，其余靠 ←/→ 切换
        b.tabIndex = selected ? 0 : -1;
      });
    },
    setThemeIcon(light: boolean): void {
      themeBtn.setAttribute('aria-pressed', light ? 'true' : 'false');
      themeBtn.title = light ? '切换到深色模式' : '切换到浅色模式';
      themeBtn.replaceChildren(icon(light ? 'sun' : 'moon', 18));
    },
  };
}
