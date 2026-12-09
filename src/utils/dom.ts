// ─────────────────────────────────────────────────────────────
// 轻量 DOM 工具（原生 TS 渲染辅助）
// ─────────────────────────────────────────────────────────────
export function h<T extends HTMLElement>(
  tag: string,
  /** 只接受属性；事件一律调用方自己 `addEventListener`（全站 32 处都是这么写的，
   *  这里再开一个 `on*` 分支只会多一条走不到的代码和一个类型断言） */
  attrs?: Record<string, string | number | boolean | null | undefined>,
  children?: (string | Node | null | undefined)[]
): T {
  const el = document.createElement(tag) as T;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (v === true) {
        // aria-* 不是 HTML 布尔属性：空串会让 [aria-selected="true"] 之类的
        // CSS/ARIA 选择器永远匹配不到，必须显式写 "true"
        el.setAttribute(k, k.startsWith('aria-') ? 'true' : '');
      } else el.setAttribute(k, String(v));
    }
  }
  if (children) {
    for (const c of children) {
      if (c === null || c === undefined) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
  }
  return el;
}

/** SVG 图标工厂（stroke 风格，currentColor） */
export function icon(name: string, size = 24): SVGElement {
  const paths: Record<string, string[]> = {
    logo: [
      'M21 8l3.5 3.5L21 15',
      'M24.5 11.5H13.5a5.5 5.5 0 0 0-5.5 5.5',
      'M11 24l-3.5-3.5L11 17',
      'M7.5 20.5h11a5.5 5.5 0 0 0 5.5-5.5',
    ],
    upload: ['M12 16V4', 'M7 9l5-5 5 5', 'M5 20h14'],
    audio: ['M9 18V6l10-2v12', 'M7 18a2 2 0 1 0 4 0V6a2 2 0 1 0-4 0'],
    video: ['M6 5l12 7-12 7V5z'],
    image: ['M4 5h16v14H4z', 'M4 15l5-5 4 4 3-3 4 4'],
    check: ['M5 13l4 4L19 7'],
    close: ['M6 6l12 12', 'M18 6L6 18'],
    sun: [
      'M12 3v2',
      'M12 19v2',
      'M3 12h2',
      'M19 12h2',
      'M5.6 5.6l1.4 1.4',
      'M17 17l1.4 1.4',
      'M18.4 5.6L17 7',
      'M7 17l-1.4 1.4',
      'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    ],
    moon: ['M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z'],
    info: ['M12 8h.01', 'M11 12h1v4h1'],
  };
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths[name] ?? []) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}
