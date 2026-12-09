// IMG_0127.heic 卡 30% 复现脚本（只读诊断，不改产品代码）
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const HEIC = process.argv[2] ?? process.env.HEIC_SAMPLE;
if (!HEIC) {
  console.error('用法：node scripts/heic-repro.mjs <heic文件路径>  或设置 HEIC_SAMPLE 环境变量');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};
const server = createServer(async (req, res) => {
  const p = join(DIST, req.url.split('?')[0] === '/' ? 'index.html' : req.url.split('?')[0]);
  try {
    const data = await readFile(p);
    res.writeHead(200, { 'content-type': MIME[extname(p)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('nf');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const page = await browser.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning')
    console.log('[console]', m.type(), m.text().slice(0, 300));
});
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
page.on('requestfailed', (r) =>
  console.log('[reqfail]', r.url().slice(0, 120), r.failure()?.errorText)
);

await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
await page.click('#tab-image');

const heicBuf = await readFile(HEIC);
await page
  .locator('input[type=file]')
  .first()
  .setInputFiles({ name: 'IMG_0127.heic', mimeType: 'image/heic', buffer: heicBuf });
await page.waitForSelector('.file-row', { timeout: 10000 });
console.log('file added');

await page.getByRole('button', { name: '全部转换' }).first().click();

// 轮询 90s，记录进度轨迹
const t0 = Date.now();
let last = '';
for (let i = 0; i < 180; i++) {
  await page.waitForTimeout(500);
  const st = await page.evaluate(() => {
    const row = document.querySelector('.file-row');
    const badge = row?.querySelector('.badge')?.textContent?.trim() ?? '';
    const bar = row?.querySelector('.progress-bar')?.style?.getPropertyValue('--pct') ?? '';
    return { cls: row?.className ?? '', badge, bar };
  });
  const sig = `${st.cls}|${st.badge}|${st.bar}`;
  if (sig !== last) {
    console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, sig);
    last = sig;
  }
  if (/status-done|status-error|status-canceled/.test(st.cls)) {
    console.log('TERMINAL reached');
    break;
  }
}
await browser.close();
server.close();
console.log('done');
