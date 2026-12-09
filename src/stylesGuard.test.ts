// styles.css 里的每个 class 选择器都必须在产品代码里被用到。
// 审计 P2-33 的根因是「design-spec 写了 CSS，TS 里从没实现」，靠人眼盯不住 —— 做成硬门禁。
// 必须用 fs 读：vitest 默认把 CSS 依赖 stub 掉，?raw 导入进来是空的。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const css = readFileSync(join(ROOT, 'src/styles.css'), 'utf8');
// 逐层剥掉声明块（先内层，@media 外壳随后也变空并被剥掉），只剩选择器与 at-rule 前导
let selectors = css.replace(/\/\*[\s\S]*?\*\//g, '');
while (/\{[^{}]*\}/.test(selectors)) selectors = selectors.replace(/\{[^{}]*\}/g, ' ');
const cssClasses = [...new Set([...selectors.matchAll(/\.([a-z][a-z0-9_-]*)/gi)].map((m) => m[1]))];

const sources = [
  ...walk(join(ROOT, 'src'))
    .filter((p) => p.endsWith('.ts') && !p.endsWith('.test.ts'))
    .map((p) => readFileSync(p, 'utf8')),
  readFileSync(join(ROOT, 'index.html'), 'utf8'),
].join('\n');

// 模板拼接出来的类名静态匹配不到（`badge status-${item.status}`、`toast toast--${type}`）；
// 只要代码里存在对应的拼接前缀就算已使用。
const COMPOSED_PREFIXES = ['status-', 'toast--'];

const isUsed = (cls: string) =>
  // 前面不允许出现 "."：否则 console.warn 会把死类 .text-btn.warn 洗白
  new RegExp(`(?:^|[^.\\w-])${cls}(?:[^\\w-]|$)`).test(sources) ||
  COMPOSED_PREFIXES.some((p) => cls.startsWith(p) && sources.includes(`${p}\${`));

const unused = cssClasses.filter((cls) => !isUsed(cls));

describe('styles.css 无死类（P2-33）', () => {
  it('每个 class 选择器都能在 src/ 或 index.html 中找到引用', () => {
    expect(unused, `未被任何代码引用的类：${unused.join(', ')}`).toEqual([]);
  });
});
