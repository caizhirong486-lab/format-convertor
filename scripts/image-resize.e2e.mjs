#!/usr/bin/env node
/**
 * P2-30 验证：缩放改在位图层完成后，输出尺寸是否仍然正确。
 *
 * 这个改法最大的风险是「缩了两次」或「根本没缩」：
 *  - 缩两次：解码时缩到目标尺寸，编码阶段又按同一份 opts 再算一次
 *  - 没缩：浏览器静默忽略 resize 选项（Safari 16-），却没被校验出来
 * 两条都会让输出尺寸与用户填的数值不符，而尺寸是图片转换最直观的结果。
 *
 * 用法：npm run build && node scripts/image-resize.e2e.mjs [heic路径]
 * 无头运行，不弹出任何窗口。
 */
import { createServer } from 'node:http';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, extname, dirname, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const SHOT_DIR = join(tmpdir(), 'format-convertor-resize');

const HEIC = process.argv[2] ?? process.env.HEIC_SAMPLE ?? '';

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('[image-resize] dist 不存在，请先 npm run build');
  process.exit(1);
}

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

// ── 合成 PNG ────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function synthPng(w, h) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const off = y * (1 + w * 3);
    for (let x = 0; x < w; x++) {
      raw[off + 1 + x * 3] = (x * 255) / w;
      raw[off + 2 + x * 3] = (y * 255) / h;
      raw[off + 3 + x * 3] = 128;
    }
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 从输出字节里读出宽高（PNG IHDR / JPEG SOF） */
function readSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const m = buf[i + 1];
      // SOF0~SOF15（排除 DHT= C4、JPG=C8、DAC=CC）
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      const seg = buf.readUInt16BE(i + 2);
      i += 2 + seg;
    }
  }
  return null;
}

const ok = [];
const fail = [];
const check = (name, pass, detail = '') => {
  (pass ? ok : fail).push(`${name}${detail ? `  → ${detail}` : ''}`);
  console.log(`  ${pass ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`);
};

const { server, port } = await startServer(DIST);
await mkdir(SHOT_DIR, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

/** 跑一次转换，返回输出文件的宽高 */
async function runCase({ label, file, name, mimeType, scale }) {
  console.log(`\n[${label}]`);
  await page.click('#tab-image');
  // 清空上一轮
  const clear = page.getByRole('button', { name: '清空列表' });
  if (await clear.count())
    await clear
      .first()
      .click()
      .catch(() => {});

  await page.locator('input[type=file]').first().setInputFiles({ name, mimeType, buffer: file });
  await page.waitForSelector('.file-row', { timeout: 30000 });

  // 必须在加文件「之后」设参数：addFiles 会调 setContext 把面板重置为默认值，
  // 而 queueConvert 是转换时才从 currentOptions 取快照——先设再加会被清掉。
  await page.selectOption('#opt-scaleMode', scale.mode);
  if (scale.value !== undefined) await page.fill('#opt-scaleValue', String(scale.value));
  if (scale.max !== undefined) await page.fill('#opt-maxDimension', String(scale.max));
  await page.locator('.file-row').first().waitFor({ state: 'attached' });

  await page.getByRole('button', { name: '全部转换' }).first().click();

  const done = await page
    .waitForSelector('.file-row.status-done', { timeout: 180000 })
    .then(() => true)
    .catch(() => false);
  if (!done) {
    const cls = (await page.locator('.file-row').first().getAttribute('class')) ?? '';
    check(`${label}：转换成功`, false, cls);
    return null;
  }
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    page
      .locator('.file-row')
      .first()
      .locator('.text-btn', { hasText: /^下载$/ })
      .first()
      .click(),
  ]);
  const outPath = join(SHOT_DIR, download.suggestedFilename() || 'out');
  await download.saveAs(outPath);
  const size = readSize(await readFile(outPath));
  const meta = ((await page.locator('.file-row .file-meta').first().textContent()) ?? '').trim();
  console.log(`  输出：${outPath}（${meta}）`);
  return size;
}

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.dropzone', { timeout: 30000 });

  const bigPng = synthPng(2400, 1800);

  // 1) 不缩放：必须原尺寸（防「多缩一次」回归）
  const a = await runCase({
    label: 'A 不缩放',
    file: bigPng,
    name: 'big.png',
    mimeType: 'image/png',
    scale: { mode: 'none' },
  });
  check(
    'A：不缩放时输出仍是 2400×1800',
    !!a && a.w === 2400 && a.h === 1800,
    a ? `${a.w}×${a.h}` : '解析失败'
  );

  // 2) 百分比 25%：2400×1800 → 600×450
  const b = await runCase({
    label: 'B 百分比 25%',
    file: bigPng,
    name: 'big2.png',
    mimeType: 'image/png',
    scale: { mode: 'percent', value: 25 },
  });
  check(
    'B：25% 输出为 600×450（既没缩两次也没漏缩）',
    !!b && b.w === 600 && b.h === 450,
    b ? `${b.w}×${b.h}` : '解析失败'
  );

  // 3) 真实 HEIC 不缩放：确认 libheif 取到的是主图而不是增益图/缩略图
  //    （样本实际是 4032×3024，若这里解出更小的尺寸说明 images[0] 选错了）
  if (existsSync(HEIC)) {
    const d0 = await runCase({
      label: 'D 真实 HEIC 不缩放',
      file: await readFile(HEIC),
      name: 'raw.HEIC',
      mimeType: 'image/heic',
      scale: { mode: 'none', max: 0 },
    });
    check(
      'D：HEIC 不缩放时解出原始尺寸 4032×3024（取到主图而非增益图）',
      !!d0 && d0.w === 4032 && d0.h === 3024,
      d0 ? `${d0.w}×${d0.h}` : '解析失败'
    );
  }

  // 4) 真实 HEIC + 最长边限制：libheif 路径（ImageData → 位图缩放）
  if (existsSync(HEIC)) {
    const c = await runCase({
      label: 'C 真实 HEIC 最长边 800',
      file: await readFile(HEIC),
      name: 'sample.HEIC',
      mimeType: 'image/heic',
      scale: { mode: 'none', max: 800 },
    });
    check(
      'C：HEIC 输出最长边恰为 800（ImageData 位图缩放生效）',
      !!c && Math.max(c.w, c.h) === 800,
      c ? `${c.w}×${c.h}` : '解析失败'
    );
  } else {
    console.log(`\n[C] 跳过：找不到 HEIC 样本 ${HEIC}`);
  }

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
