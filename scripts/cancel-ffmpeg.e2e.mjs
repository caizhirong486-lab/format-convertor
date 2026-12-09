#!/usr/bin/env node
/**
 * P2-9 验证：真取消。
 *
 * 要证明两件事：
 *  1. 取消能立刻生效（不等 ffmpeg 跑完）——以前 abort 只是让 Promise 提前 reject，
 *     wasm 仍在后台跑满 CPU，UI 却已经当它结束了。
 *  2. 取消之后 ffmpeg 能自愈——terminate() 杀掉 worker 后，下一次转换必须重新
 *     load 并成功；若把「已终止的实例」或「被拒的 load Promise」缓存下来，
 *     后续所有任务都会永久失败。这是本次改动最大的回归风险点。
 *
 * 用法：npm run build && node scripts/cancel-ffmpeg.e2e.mjs
 * 无头运行，不弹出任何窗口。
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve, extname, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

async function startServer(rootDir) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      let p = decodeURIComponent(url.pathname);
      if (p.endsWith('/')) p += 'index.html';
      const filePath = resolve(join(rootDir, '.' + sep + p.replace(/^[/\\]+/, '')));
      if (filePath !== rootDir && !filePath.startsWith(rootDir + sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      if ((await stat(filePath)).isDirectory()) {
        res.writeHead(404).end('not found');
        return;
      }
      const body = await readFile(filePath);
      res.writeHead(200, {
        'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, port: server.address().port };
}

/** 合法 16-bit PCM WAV */
function synthWav({ seconds = 120, rate = 44100, channels = 2, freq = 440 } = {}) {
  const frames = Math.floor(seconds * rate);
  const dataBytes = frames * channels * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const v = Math.sin((2 * Math.PI * freq * i) / rate) * 0.6;
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2 * channels);
    buf.writeInt16LE(Math.round(v * 32767) >> 1, 44 + i * 2 * channels + 2);
  }
  return buf;
}

const ok = [];
const fail = [];
const check = (name, pass, detail = '') => {
  (pass ? ok : fail).push(`${name}${detail ? `  → ${detail}` : ''}`);
  console.log(`  ${pass ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`);
};

const wav = synthWav({ seconds: 120 });
const { server, port } = await startServer(DIST);
const BASE = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.dropzone', { timeout: 30000 });
  await page.click('#tab-audio');

  const add = async (name) => {
    await page.locator('input[type=file]').first().setInputFiles({
      name,
      mimeType: 'audio/wav',
      buffer: wav,
    });
    await page.waitForSelector(`.file-row:has(.file-name:text-is("${name}"))`, { timeout: 20000 });
  };
  const removeFirst = () => page.locator('.file-row').first().locator('.text-btn.danger').click();

  // ── 用例 A：加载阶段取消（core 还在下载时按移除）──────────
  console.log('\n[A] 加载阶段取消');
  await add('cancel-load.wav');
  await page.getByRole('button', { name: '全部转换' }).first().click();
  await page.waitForTimeout(150);
  await removeFirst();
  const goneA = await page
    .waitForSelector('.file-row', { state: 'detached', timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  check('A：加载阶段取消后行立刻消失（未等 core 加载完）', goneA);

  // ── 用例 B：执行阶段取消（ffmpeg 正在转码）────────────────
  console.log('\n[B] 执行阶段取消');
  await add('cancel-exec.wav');
  await page.getByRole('button', { name: '全部转换' }).first().click();
  await page.waitForSelector('.file-row.status-running', { timeout: 120000 });
  // 等到进度真的动起来，确保 exec 已经开始（而不是还停在 writeFile）
  await page.waitForTimeout(1200);
  const t0 = Date.now();
  await removeFirst();
  const goneB = await page
    .waitForSelector('.file-row', { state: 'detached', timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  const dtB = Date.now() - t0;
  check('B：执行阶段取消后行立刻消失', goneB, `${dtB}ms`);
  check('B：取消在 3 秒内生效（不是等转码跑完）', goneB && dtB < 3000, `${dtB}ms`);

  // ── 用例 C：取消后 ffmpeg 必须自愈 ─────────────────────────
  // 这是 terminate() 最大的后遗症：若缓存了死实例或被拒的 load Promise，
  // 后续所有转换都会永久失败。
  console.log('\n[C] 取消后能否继续转换（自愈）');
  await add('after-cancel.wav');
  await page.getByRole('button', { name: '全部转换' }).first().click();
  const doneC = await page
    .waitForSelector('.file-row.status-done', { timeout: 180000 })
    .then(() => true)
    .catch(() => false);
  const metaC = doneC
    ? ((await page.locator('.file-row .file-meta').first().textContent()) ?? '').trim()
    : ((await page.locator('.file-row').first().getAttribute('class')) ?? '');
  check('C：取消之后的转换仍能成功（实例已重建）', doneC, metaC);

  check('无未捕获页面异常', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (e) {
  check('流程未抛异常', false, String(e));
} finally {
  await browser.close();
  server.close();
}

console.log('\n--- 结果 ---');
for (const o of ok) console.log('✅', o);
for (const f of fail) console.log('❌', f);
console.log(`\n通过 ${ok.length}，失败 ${fail.length}`);
process.exit(fail.length > 0 ? 1 : 0);
