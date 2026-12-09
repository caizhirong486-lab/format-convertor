#!/usr/bin/env node
/**
 * 端到端冒烟回归（P0 防线）
 * ─────────────────────────────────────────────────────────────
 * 设计原则（针对审计发现的 3 处脚本缺陷重写）：
 *  1. 选择器必须与 src/components/FileList.ts 的真实类名一致：
 *     错误行 = .file-error-line / .file-error-code / .file-error-wrap（不是 .row-error）
 *  2. 隐私检查监听「所有请求」而非只监听 requestfailed：
 *     成功发出的上传请求不会出现 requestfailed，只会被 page.on('request') 捕获。
 *     任何目标 host 不是 127.0.0.1/localhost 的请求一律判失败。
 *  3. 样本一律用代码合成（Node 端 Buffer），绝不因找不到样本而跳过；
 *     合成失败或页面异常 → 非零退出码。绝不允许静默 exit(0)。
 *
 * 覆盖的 P0 回归：
 *  - P0-1 切 tab 后 DropZone 的 accept + 白名单同步（图片/视频页能加文件）
 *  - P0-2 updateMeta 不再抛 NotFoundError（能进入终态，不出现未捕获异常）
 *  - P0-3 输出格式下拉框候选随输入刷新（选项数 > 1）
 *
 * 用法：npm run build && node scripts/e2e-smoke.mjs
 */
import { createServer } from 'node:http';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, extname, dirname, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// ─────────────────────────────────────────────────────────────
// 0. 常量与工具
// ─────────────────────────────────────────────────────────────
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
// 截图落在系统临时目录，避免污染仓库工作区
const SHOT_DIR = join(tmpdir(), 'format-convertor-e2e');

const log = (...a) => console.log(...a);

const results = [];
const consoleErrors = [];
const pageErrors = [];
const externalRequests = [];
const nonGetRequests = [];
const localNotFound = [];
/** --mt：给本地服务加 COOP/COEP，让页面真的跑在跨域隔离下（验证多线程 core 路径） */
const ISOLATED = process.argv.includes('--mt');
let mtCoreRequested = false;
let heifChunkRequested = false;

/** 记录一条断言结果 */
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass, detail });
  log(`  ${pass ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`);
  return !!pass;
}

/** 致命错误：直接中断并以非零码退出 */
class Fatal extends Error {}
const fatal = (msg) => {
  throw new Fatal(msg);
};

// ─────────────────────────────────────────────────────────────
// 1. 静态文件服务（dist/，127.0.0.1，随机空闲端口）
// ─────────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
};

async function startServer(rootDir) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      let p = decodeURIComponent(url.pathname);
      if (p.endsWith('/')) p += 'index.html';
      const filePath = resolve(join(rootDir, '.' + sep + p.replace(/^[/\\]+/, '')));
      // 目录穿越防护
      if (filePath !== rootDir && !filePath.startsWith(rootDir + sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const s = await stat(filePath);
      if (s.isDirectory()) {
        localNotFound.push(p + ' (目录)');
        res.writeHead(404).end('not found');
        return;
      }
      const body = await readFile(filePath);
      res.writeHead(200, {
        'Content-Type': MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        ...(ISOLATED
          ? {
              'Cross-Origin-Opener-Policy': 'same-origin',
              'Cross-Origin-Embedder-Policy': 'require-corp',
            }
          : {}),
      });
      res.end(body);
    } catch (e) {
      // 记录本地 404：是定位「自托管资源回退到 CDN」的根因证据
      if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR')
        localNotFound.push(
          decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname)
        );
      res.writeHead(404).end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { server, port };
}

// ─────────────────────────────────────────────────────────────
// 2. 样本合成（Node 端生成合法字节；不依赖任何外部文件）
// ─────────────────────────────────────────────────────────────

/** 合法 16-bit PCM WAV（完整 RIFF/fmt/data 头） */
function synthWav({ seconds = 0.4, rate = 44100, channels = 2, freq = 440 } = {}) {
  const frames = Math.floor(seconds * rate);
  const dataBytes = frames * channels * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * channels * 2, 28); // byte rate
  buf.writeUInt16LE(channels * 2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const v = Math.sin((2 * Math.PI * freq * i) / rate) * 0.6;
    const iv = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
    for (let c = 0; c < channels; c++) buf.writeInt16LE(iv, 44 + (i * channels + c) * 2);
  }
  return buf;
}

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

/** 合法 truecolor PNG（8bit, colorType 2, zlib 压缩, 逐行 filter 0） */
function synthPng(w, h, [r, g, b]) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const off = y * (1 + w * 3);
    raw[off] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      raw[off + 1 + x * 3] = r;
      raw[off + 2 + x * 3] = g;
      raw[off + 3 + x * 3] = b;
    }
  }
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 伪 MP4：ftyp + mdat box（结构合法但无真实码流，仅用于验证白名单/accept） */
function synthFakeMp4() {
  const box = (type, payload) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(8 + payload.length, 0);
    return Buffer.concat([size, Buffer.from(type, 'ascii'), payload]);
  };
  const ftypPayload = Buffer.concat([
    Buffer.from('isom', 'ascii'),
    Buffer.from([0, 0, 2, 0]),
    Buffer.from('isomiso2avc1mp41', 'ascii'),
  ]);
  return Buffer.concat([box('ftyp', ftypPayload), box('mdat', Buffer.alloc(128))]);
}

// ─────────────────────────────────────────────────────────────
// 3. 页面读取助手（类名与 FileList.ts 保持一致）
// ─────────────────────────────────────────────────────────────
async function readRows(page) {
  return page.$$eval('.file-row', (els) =>
    els.map((el) => ({
      name: el.querySelector('.file-name')?.textContent?.trim() ?? '',
      cls: el.className ?? '',
      badge: el.querySelector('.badge')?.textContent?.trim() ?? '',
      meta: el.querySelector('.file-meta')?.textContent?.trim() ?? '',
      // 真实类名（审计前脚本误用 .row-error）
      errLine: el.querySelector('.file-error-line')?.textContent?.trim() ?? '',
      errCode: el.querySelector('.file-error-code')?.textContent?.trim() ?? '',
      errWrap: !!el.querySelector('.file-error-wrap'),
    }))
  );
}

const TERMINAL = /status-(done|error|canceled)/;

async function waitTerminal(page, nameIncludes, timeoutMs = 240000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    const rows = await readRows(page);
    const row = rows.find((r) => r.name.includes(nameIncludes));
    if (row) {
      last = row;
      if (TERMINAL.test(row.cls)) return { row, timeout: false, waitedMs: Date.now() - t0 };
    }
    await page.waitForTimeout(400);
  }
  return { row: last, timeout: true, waitedMs: Date.now() - t0 };
}

async function waitRowCount(page, n, timeoutMs = 10000) {
  const t0 = Date.now();
  let count = 0;
  while (Date.now() - t0 < timeoutMs) {
    count = await page.locator('.file-row').count();
    if (count === n) return count;
    await page.waitForTimeout(200);
  }
  return count;
}

const isLocalUrl = (u) => {
  if (/^(data|blob|about|chrome|file|javascript|ws|wss):/i.test(u)) return true;
  try {
    const { hostname } = new URL(u);
    return (
      hostname === '127.0.0.1' ||
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]'
    );
  } catch {
    return false;
  }
};

// ─────────────────────────────────────────────────────────────
// 4. 主流程
// ─────────────────────────────────────────────────────────────
async function main() {
  if (!existsSync(join(DIST, 'index.html'))) {
    fatal(`dist/index.html 不存在，请先执行 npm run build（当前 DIST=${DIST}）`);
  }

  // ── 合成样本（缺失即合成，绝不静默跳过）──────────────────
  const wav = synthWav({ seconds: 0.4 });
  const png1 = synthPng(120, 80, [220, 80, 60]);
  const png2 = synthPng(96, 64, [40, 120, 200]);
  const mp4 = synthFakeMp4();
  if (!wav.length || !png1.length || !png2.length || !mp4.length) {
    fatal('样本合成失败（字节为空），无法继续测试');
  }
  log('样本已合成（不依赖外部文件）：');
  log(`  WAV  ${wav.length} B   44.1kHz/16bit/立体声 0.4s`);
  log(`  PNG1 ${png1.length} B   120x80 truecolor`);
  log(`  PNG2 ${png2.length} B   96x64 truecolor`);
  log(`  MP4  ${mp4.length} B   ftyp+mdat（伪码流，仅验证白名单）`);

  const { server, port } = await startServer(DIST);
  const BASE = `http://127.0.0.1:${port}/`;
  log(`\n静态服务已启动：${BASE}（dist/）`);

  // ── 浏览器：显式 bypass 系统代理，否则 127.0.0.1 会被代理拦掉 ──
  const env = { ...process.env };
  for (const k of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'http_proxy',
    'https_proxy',
    'ALL_PROXY',
    'all_proxy',
  ])
    delete env[k];

  const browser = await chromium.launch({
    env,
    args: ['--no-proxy-server', '--proxy-bypass-list=*', '--disable-dev-shm-usage'],
  });
  // 剪贴板读写要显式授权，否则「复制诊断信息」只能断言到 toast
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();

  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
  page.on('request', (r) => {
    const u = r.url();
    if (/\/vendor\/mt-[^/]+\/ffmpeg-core/.test(u)) mtCoreRequested = true;
    if (/libheif|wasm-bundle/i.test(u)) heifChunkRequested = true;
    if (!isLocalUrl(u)) {
      externalRequests.push(`${r.method()} ${u.slice(0, 160)}`);
      return;
    }
    if (!/^(GET|HEAD)$/i.test(r.method()) && !/^(data|blob):/i.test(u)) {
      nonGetRequests.push(`${r.method()} ${u.slice(0, 160)}`);
    }
  });

  try {
    // ── 步骤 0：页面加载 ────────────────────────────────────
    log('\n[0] 页面加载');
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('.dropzone', { timeout: 20000 });
    await page.waitForSelector('#tab-audio', { timeout: 20000 });
    check('页面加载完成（.dropzone + #tab-audio 就位）', true, BASE);
    const audioSel = await page.getAttribute('#tab-audio', 'aria-selected');
    check(
      '默认 tab 为音频（#tab-audio aria-selected="true"）',
      audioSel === 'true',
      `实际 aria-selected=${JSON.stringify(audioSel)}`
    );
    // P2-34 回归：#boot 首屏骨架必须随挂载被换掉，否则那个 60vh 的转圈块会永久
    // 留在真实 UI 上方——这类「断言全绿但页面是坏的」问题只能靠这条发现
    check(
      '首屏骨架 #boot 已在挂载时移除',
      await page.evaluate(() => !document.getElementById('boot')),
      '仍存在于 DOM'
    );

    // ── 步骤 1：音频 tab 注入 WAV ───────────────────────────
    log('\n[1] 音频 tab：注入合成 WAV');
    const input = page.locator('input[type=file]').first();
    const audioAccept = await input.getAttribute('accept');
    check('音频 tab accept 含 .wav', (audioAccept ?? '').includes('.wav'), audioAccept ?? '');
    // 上限文案按「类别 + 窄屏」实时算：写死一次就会出现「显示 300MB、实际按别的值拒收」
    const audioHint = await page.locator('.dropzone-hint').innerText();
    check('音频 tab 文案含 300 MB 上限', audioHint.includes('300 MB'), audioHint.slice(0, 90));

    await input.setInputFiles({ name: 'e2e-tone.wav', mimeType: 'audio/wav', buffer: wav });
    let n = await waitRowCount(page, 1, 10000);
    check('WAV 已加入文件列表（.file-row = 1）', n === 1, `实际 ${n} 行`);
    let rows = await readRows(page);
    check(
      '文件行名称正确（.file-name）',
      rows[0]?.name === 'e2e-tone.wav',
      rows[0]?.name ?? '(无行)'
    );
    check(
      '文件行初始状态为 pending',
      /status-pending/.test(rows[0]?.cls ?? ''),
      rows[0]?.cls ?? ''
    );

    // ── 步骤 2：输出格式下拉框（P0-3 回归）─────────────────
    log('\n[2] 输出格式下拉框候选（P0-3 回归）');
    const fmtOptions = await page.$$eval('#opt-format option', (els) =>
      els.map((e) => ({ value: e.value, text: e.textContent?.trim() ?? '' }))
    );
    check(
      '音频输出格式选项数 > 1（下拉随输入刷新）',
      fmtOptions.length > 1,
      `${fmtOptions.length} 项：${fmtOptions.map((o) => o.value).join(',')}`
    );
    const audioTarget = fmtOptions[0]?.value ?? 'mp3';
    await page.selectOption('#opt-format', audioTarget).catch(() => {});

    // ── 步骤 3：全部转换 → 终态（P0-2 回归）────────────────
    log('\n[3] 音频：全部转换 → 等待终态（P0-2 回归）');
    await page.getByRole('button', { name: '全部转换' }).first().click();
    // §2.11：有活跃任务时刷新必须被拦。入队瞬间就该生效，所以紧跟点击。
    const unloadBlocked = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    check(
      '转换中刷新被 beforeunload 拦截',
      unloadBlocked === true,
      `defaultPrevented=${unloadBlocked}`
    );
    // 转换进行中的样子：加载阶段文案 / ETA 只能在这一瞬看到，留档供人工核对
    await mkdir(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: join(SHOT_DIR, 'running-row.png'), fullPage: false });
    const a1 = await waitTerminal(page, 'e2e-tone.wav');
    check(
      'WAV 行进入终态（done / error / canceled）',
      !!a1.row && TERMINAL.test(a1.row.cls),
      a1.row
        ? `${a1.row.cls} | ${a1.row.badge} | ${a1.row.meta || a1.row.errLine}`
        : `超时 ${a1.waitedMs}ms`
    );
    if (a1.row && /status-error/.test(a1.row.cls)) {
      check(
        '错误码为 ERR_xxx 字符串（非数字 code）',
        /^#?ERR_[A-Z0-9_]+$/.test(a1.row.errCode.trim()),
        a1.row.errCode || '(无 .file-error-code)'
      );
      check('错误行使用真实类名 .file-error-line', !!a1.row.errLine, a1.row.errLine);
    } else if (a1.row && /status-done/.test(a1.row.cls)) {
      check('音频转换成功（badge = 已转换）', /已转换/.test(a1.row.badge), a1.row.badge);
      check('done 行 meta 展示 源→目标 摘要', /→/.test(a1.row.meta), a1.row.meta);
    }
    check('转换期间无未捕获异常（pageerror）', pageErrors.length === 0, pageErrors[0] ?? '0 条');

    if (ISOLATED) {
      // 多线程 core 只有在跨域隔离下才会被选中，这两条是 §2.3 的实际生效证据
      check(
        '跨域隔离生效（crossOriginIsolated）',
        await page.evaluate(() => self.crossOriginIsolated === true),
        '页面未运行在隔离上下文'
      );
      check('加载的是多线程 core（vendor/mt/）', mtCoreRequested, `mtRequested=${mtCoreRequested}`);
    }

    // ── 步骤 4：切到图片 tab 注入 PNG（P0-1 回归）───────────
    log('\n[4] 图片 tab：切换后注入合成 PNG（P0-1 回归）');
    await page.click('#tab-image');
    await page.waitForTimeout(300);
    check(
      '图片 tab aria-selected = true',
      (await page.getAttribute('#tab-image', 'aria-selected')) === 'true'
    );
    const imgAccept = await page.locator('input[type=file]').first().getAttribute('accept');
    check(
      '切 tab 后 accept 已同步为图片扩展名',
      (imgAccept ?? '').includes('.png'),
      imgAccept ?? ''
    );
    check('切 tab 后音频文件不在图片列表内', (await page.locator('.file-row').count()) === 0);
    const imageHint = await page.locator('.dropzone-hint').innerText();
    check(
      '切到图片 tab 后上限文案跟着变成 100 MB（按类别分档）',
      imageHint.includes('100 MB'),
      imageHint.slice(0, 90)
    );

    // P0-1 残留回归：本站支持、只是类别不符的文件，应得到「切换标签页」指引，
    // 而不是过去那句自相矛盾的「暂不支持 .mp3……当前支持 MP3……等格式」
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'e2e-wrong-cat.mp3',
      mimeType: 'audio/mpeg',
      buffer: png1,
    });
    await page.waitForTimeout(400);
    // 读全部 toast：容器里可能还留着上一步未过期的提示，first() 会取到最旧那条
    const toasts = await page.$$eval('.toast-msg', (els) =>
      els.map((e) => e.textContent?.trim() ?? '')
    );
    check(
      '跨类别文件被拒时给出切换指引',
      toasts.some((t) => /切换到「音频」/.test(t)),
      toasts.join(' | ') || '(无 toast)'
    );
    check(
      '跨类别文件不进入列表',
      (await page.locator('.file-row').count()) === 0,
      `实际 ${await page.locator('.file-row').count()} 行`
    );

    await page.locator('input[type=file]').first().setInputFiles({
      name: 'e2e-shot.png',
      mimeType: 'image/png',
      buffer: png1,
    });
    n = await waitRowCount(page, 1, 10000);
    check('PNG 成功加入图片列表（.file-row = 1）', n === 1, `实际 ${n} 行`);
    rows = await readRows(page);
    check('图片行名称正确', rows[0]?.name === 'e2e-shot.png', rows[0]?.name ?? '(无行)');

    const imgOptions = await page.$$eval('#opt-format option', (els) => els.map((e) => e.value));
    check(
      '图片输出格式选项数 > 1',
      imgOptions.length > 1,
      `${imgOptions.length} 项：${imgOptions.join(',')}`
    );
    await page.selectOption('#opt-format', imgOptions.includes('jpeg') ? 'jpeg' : imgOptions[0]);

    // ── 步骤 5：图片转换 → 终态 ─────────────────────────────
    log('\n[5] 图片：全部转换 → 等待终态');
    await page.getByRole('button', { name: '全部转换' }).first().click();
    const i1 = await waitTerminal(page, 'e2e-shot.png', 120000);
    check(
      'PNG 行进入终态',
      !!i1.row && TERMINAL.test(i1.row.cls),
      i1.row
        ? `${i1.row.cls} | ${i1.row.badge} | ${i1.row.meta || i1.row.errLine}`
        : `超时 ${i1.waitedMs}ms`
    );
    check('图片转换成功（status-done）', /status-done/.test(i1.row?.cls ?? ''), i1.row?.cls ?? '');
    check(
      '普通 PNG 转换不加载 2MB 的 libheif-js（仅 HEIC 按需拉取）',
      !heifChunkRequested,
      `heifChunkRequested=${heifChunkRequested}`
    );
    if (i1.row && /status-error/.test(i1.row.cls)) {
      check(
        '错误码为 ERR_xxx 字符串',
        /^#?ERR_[A-Z0-9_]+$/.test(i1.row.errCode.trim()),
        i1.row.errCode || '(无 .file-error-code)'
      );
    }

    // ── 步骤 5b：真实 drop 事件（§2.9 改动波及普通拖入）──────
    // 普通文件现在也走 webkitGetAsEntry 收集，而 setInputFiles 绕开这条路径 ——
    // 不补这一步，drop 分支就等于整条没人测过
    log('\n[5b] 拖拽 drop：经 webkitGetAsEntry 收集多个文件');
    const pngB64 = Buffer.from(png1).toString('base64');
    await page.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'drop-1.png', { type: 'image/png' }));
      dt.items.add(new File([bytes], 'drop-2.png', { type: 'image/png' }));
      const dz = document.querySelector('.dropzone');
      if (!dz) throw new Error('no dropzone');
      dz.dispatchEvent(
        new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })
      );
    }, pngB64);
    n = await waitRowCount(page, 3, 10000);
    const droppedNames = (await readRows(page)).map((r) => r.name);
    check(
      'drop 的两个 PNG 都进入列表',
      n === 3 && droppedNames.includes('drop-1.png') && droppedNames.includes('drop-2.png'),
      droppedNames.join(', ')
    );
    // ── 步骤 6：视频 tab accept 同步（P0-1 补强）────────────
    log('\n[6] 视频 tab：accept 同步 + 伪 MP4 入列');
    await page.click('#tab-video');
    await page.waitForTimeout(300);
    const vidAccept = await page.locator('input[type=file]').first().getAttribute('accept');
    check('视频 tab accept 含 .mp4', (vidAccept ?? '').includes('.mp4'), vidAccept ?? '');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'e2e-clip.mp4',
      mimeType: 'video/mp4',
      buffer: mp4,
    });
    n = await waitRowCount(page, 1, 10000);
    check('伪 MP4 成功加入视频列表', n === 1, `实际 ${n} 行`);

    // ── 步骤 6b：失败必须可诊断（审计 §2.12）────────────────
    // 伪 MP4 会让 ffmpeg 失败 —— 正是「用户需要把原因交出去」的那条路径
    log('\n[6b] 转换失败 → 错误行提供可复制的诊断信息');
    await page.getByRole('button', { name: '全部转换' }).first().click();
    const v1 = await waitTerminal(page, 'e2e-clip.mp4');
    check(
      '伪 MP4 进入 error 终态',
      !!v1.row && /status-error/.test(v1.row.cls),
      v1.row ? `${v1.row.cls} | ${v1.row.errCode} ${v1.row.errLine}` : `超时 ${v1.waitedMs}ms`
    );
    const copyBtn = page.locator('.file-error-line button', { hasText: '复制诊断信息' });
    check(
      '错误行提供「复制诊断信息」按钮',
      (await copyBtn.count()) > 0,
      `count=${await copyBtn.count()}`
    );
    if ((await copyBtn.count()) > 0) {
      await copyBtn.first().click();
      await page.waitForTimeout(400);
      const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
      check(
        '剪贴板里是结构化诊断报告（错误码 + 参数 + 引擎输出）',
        /错误码：ERR_/.test(clip) && /目标参数：/.test(clip),
        clip.slice(0, 140).replace(/\n/g, ' ⏎ ') || '(剪贴板不可读)'
      );
      // 留一张错误行的图：新加的「复制诊断信息」按钮是否把布局挤坏，只有看图才知道
      await mkdir(SHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(SHOT_DIR, 'error-row.png'), fullPage: false });
    }

    // ── 步骤 6c：真实短 MP4 转码成功（MP4→MP4 与 MP4→WebM）──
    // 伪 MP4 只能验证失败文案；真实样本才能守住「-f 复用器」「MT 线程上限不死锁」
    // 「WebM VP8+Opus 48kHz 不 OOM 也不静默损坏」。
    log('\n[6c] 真实 MP4 转码成功路径（MP4 → MP4 & WebM）');
    const realMp4 = await readFile(join(ROOT, 'scripts', 'fixtures', 'tiny-sample.mp4'));
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'real-h264.mp4',
      mimeType: 'video/mp4',
      buffer: realMp4,
    });
    await waitRowCount(page, 2, 10000);
    await page.selectOption('#opt-format', 'mp4');
    await page.getByRole('button', { name: '全部转换' }).first().click();
    const vr1 = await waitTerminal(page, 'real-h264.mp4', 60000);
    check(
      '真实 MP4 → MP4 转码成功（含多线程防死锁）',
      !!vr1.row && /status-done/.test(vr1.row.cls),
      vr1.row ? `${vr1.row.cls} | ${vr1.row.meta || vr1.row.errLine}` : `超时 ${vr1.waitedMs}ms`
    );

    await page.locator('input[type=file]').first().setInputFiles({
      name: 'real-to-webm.mp4',
      mimeType: 'video/mp4',
      buffer: realMp4,
    });
    await waitRowCount(page, 3, 10000);
    await page.selectOption('#opt-format', 'webm');
    await page.getByRole('button', { name: '全部转换' }).first().click();
    const vr2 = await waitTerminal(page, 'real-to-webm.mp4', 60000);
    check(
      '真实 MP4 → WebM 转码成功（VP8 + Opus 48kHz）',
      !!vr2.row && /status-done/.test(vr2.row.cls),
      vr2.row ? `${vr2.row.cls} | ${vr2.row.meta || vr2.row.errLine}` : `超时 ${vr2.waitedMs}ms`
    );

    // ── 步骤 7：清空列表 → 再次添加 → 再转换 ────────────────
    log('\n[7] 清空列表 → 再次添加 → 再转换（队列统计累积路径）');
    await page.getByRole('button', { name: '清空列表' }).first().click();
    n = await waitRowCount(page, 0, 10000);
    check('清空列表后行数为 0', n === 0, `实际 ${n} 行`);

    await page.click('#tab-image');
    await page.waitForTimeout(300);
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'e2e-shot-2.png',
      mimeType: 'image/png',
      buffer: png2,
    });
    n = await waitRowCount(page, 1, 10000);
    check('第二轮 PNG 成功加入列表', n === 1, `实际 ${n} 行`);
    const imgOptions2 = await page.$$eval('#opt-format option', (els) => els.map((e) => e.value));
    check(
      '第二轮下拉候选仍 > 1',
      imgOptions2.length > 1,
      `${imgOptions2.length} 项：${imgOptions2.join(',')}`
    );

    await page.getByRole('button', { name: '全部转换' }).first().click();
    const i2 = await waitTerminal(page, 'e2e-shot-2.png', 120000);
    check(
      '第二轮 PNG 进入终态',
      !!i2.row && TERMINAL.test(i2.row.cls),
      i2.row ? `${i2.row.cls} | ${i2.row.badge}` : `超时 ${i2.waitedMs}ms`
    );
    check(
      '第二轮转换成功（status-done）',
      /status-done/.test(i2.row?.cls ?? ''),
      i2.row?.cls ?? ''
    );

    // 队列统计观察（不阻断：仅记录实际展示值，供人工判定）
    const counts = await page.$$eval('.progress-counts .count-badge', (els) =>
      els.map((e) => e.textContent?.trim() ?? '')
    );
    log(`  队列徽标实际展示：${counts.join(' | ')}`);
    const doneText = counts.find((c) => c.startsWith('已完成')) ?? '';
    const doneNum = Number((doneText.match(/\d+/) ?? ['0'])[0]);
    if (doneNum !== 1) {
      log(
        `  ⚠ 观察项：列表中仅 1 个文件，但队列徽标显示「${doneText || '(空)'}」——` +
          `clearList() 会调 TaskQueue.reset() 归零统计，若复现请检查 reset 的调用点是否丢失`
      );
    }

    // ── 步骤 7b：先设参数、再加文件（同类别不得重置已填值）─────
    // queueConvert 是「转换时」才取快照，若 setContext 无条件重置，用户在加第二个
    // 文件前填好的采样率会被静默清掉——这条是那个回归的哨兵。
    log('\n[7b] 参数保留：先设采样率，再追加同类别文件');
    await page.click('#tab-audio');
    await page.waitForTimeout(200);
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'e2e-keep-1.wav',
      mimeType: 'audio/wav',
      buffer: wav,
    });
    await waitRowCount(page, 1, 10000);
    const sr = page.locator('#opt-sampleRateHz');
    await sr.selectOption('48000');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'e2e-keep-2.wav',
      mimeType: 'audio/wav',
      buffer: wav,
    });
    await waitRowCount(page, 2, 10000);
    const srAfterAdd = await sr.inputValue();
    check('追加同类别文件后已填参数不被重置', srAfterAdd === '48000', `实际 ${srAfterAdd}`);

    // ── 步骤 7b2：行内独立「取消」（§2.1）──────────────────
    // 取消与移除是两件事：取消只中止任务并把诚实状态留在行上
    log('\n[7b2] 取消：pending 行有独立取消按钮，取消后行不消失');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'e2e-cancel.wav',
      mimeType: 'audio/wav',
      buffer: wav,
    });
    await waitRowCount(page, 3, 10000);
    const cancelRow = page.locator('.file-row', { hasText: 'e2e-cancel.wav' });
    const cancelBtn = cancelRow.locator('button', { hasText: '取消' });
    check(
      'pending 行提供「取消」按钮',
      (await cancelBtn.count()) > 0,
      `count=${await cancelBtn.count()}`
    );
    await cancelBtn.first().click();
    await page.waitForTimeout(400);
    const canceledRow = (await readRows(page)).find((r) => r.name === 'e2e-cancel.wav');
    check(
      '取消后行仍在列表且状态为已取消',
      !!canceledRow && /status-canceled/.test(canceledRow.cls) && /已取消/.test(canceledRow.badge),
      canceledRow ? `${canceledRow.cls} | ${canceledRow.badge}` : '(行消失)'
    );

    // ── 步骤 7c：同格式重编码（§2.8）───────────────────────
    // MP3→MP3 改码率 / MP4→MP4 压体积此前在矩阵里根本不存在，下拉里选不到。
    log('\n[7c] 同格式：WAV → WAV');
    const fmtOpts = await page
      .locator('#opt-format')
      .evaluate((el) => [...el.options].map((o) => o.value));
    check('WAV 输入的目标候选包含 WAV 自身', fmtOpts.includes('wav'), fmtOpts.join(','));
    await page.locator('#opt-format').selectOption('wav');
    await page.getByRole('button', { name: '全部转换' }).first().click();
    const same = await waitTerminal(page, 'e2e-keep-1.wav');
    check(
      'WAV → WAV 转换成功',
      !!same.row && /status-done/.test(same.row.cls),
      same.row
        ? `${same.row.cls} | ${same.row.meta || same.row.errLine}`
        : `超时 ${same.waitedMs}ms`
    );
    check(
      'done 行 meta 显示同格式摘要 WAV → WAV',
      /WAV\s*→\s*WAV/.test(same.row?.meta ?? ''),
      same.row?.meta ?? '(无 meta)'
    );

    // ── 步骤 8：隐私 + 控制台 ───────────────────────────────
    log('\n[8] 隐私与控制台检查');
    check(
      '无任何发往非 localhost 的请求',
      externalRequests.length === 0,
      externalRequests[0] ?? '0 条'
    );
    check('无 POST/PUT/PATCH 等写请求', nonGetRequests.length === 0, nonGetRequests[0] ?? '0 条');
    check('无 console error', consoleErrors.length === 0, consoleErrors[0] ?? '0 条');
    check(
      '无 NotFoundError / Maximum call stack',
      ![...consoleErrors, ...pageErrors].some((e) => /NotFoundError|Maximum call stack/i.test(e)),
      ''
    );
    check('无未捕获页面异常（全流程）', pageErrors.length === 0, pageErrors[0] ?? '0 条');

    await mkdir(SHOT_DIR, { recursive: true });
    const shot = join(SHOT_DIR, 'e2e-result.png');
    await page.screenshot({ path: shot, fullPage: false });
    log(`  截图：${shot}`);

    // ── 步骤 9：移动端 375px（P2-33 / 审计 §2.13）───────────────
    // 触摸目标 ≥44px 与横向溢出只有窄屏才能验证，桌面档测不出来
    log('\n[9] 移动端 375px：触摸目标 / 隐藏 input / 横向溢出');
    const mpage = await context.newPage();
    mpage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[mobile] ${m.text().slice(0, 200)}`);
    });
    mpage.on('pageerror', (e) => pageErrors.push(`[mobile] ${String(e).slice(0, 200)}`));
    await mpage.setViewportSize({ width: 375, height: 812 });
    await mpage.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await mpage.waitForSelector('.dropzone', { timeout: 20000 });
    await mpage.setInputFiles('input[type=file]', {
      name: 'mobile.wav',
      mimeType: 'audio/wav',
      buffer: wav,
    });
    await waitRowCount(mpage, 1, 10000);

    const hiddenInput = await mpage.evaluate(() => {
      const el = document.querySelector('input[type=file]');
      return { display: getComputedStyle(el).display, cls: el.className };
    });
    check(
      '文件 input 用 .sr-only 视觉隐藏（不再是 display:none，AT 能读到）',
      hiddenInput.display !== 'none' && hiddenInput.cls.includes('sr-only'),
      `display=${hiddenInput.display} class=${hiddenInput.cls}`
    );
    const chooser = mpage.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
    await mpage.click('.dropzone');
    check('点 label 仍能把点击转发给 input（filechooser 触发）', !!(await chooser), '');

    // 逐个 tab 量：range/checkbox 在图片 tab，toggle 在视频 tab
    const heights = {};
    for (const tab of ['audio', 'image', 'video', 'audio']) {
      await mpage.click(`#tab-${tab}`);
      await mpage.waitForTimeout(150);
      const m = await mpage.evaluate(() => {
        const vis = (sel) =>
          [...document.querySelectorAll(sel)]
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0);
        const min = (list) => (list.length ? Math.min(...list.map((r) => r.height)) : 0);
        return {
          tab: min(vis('.tab')),
          btn: min(vis('.btn')),
          textBtn: min(vis('.text-btn')),
          control: min(vis('.control:not(input[type=checkbox]):not(input[type=range])')),
          range: min(vis('input[type=range].control')),
          toggleRow: min(vis('.toggle-row, .checkbox-row')),
        };
      });
      for (const [k, v] of Object.entries(m)) {
        if (v > 0) heights[k] = Math.min(heights[k] ?? Infinity, v);
      }
    }
    const tooSmall = Object.entries(heights).filter(([, h]) => h < 43.5);
    check(
      '移动端可点区域 ≥44px（tab/btn/text-btn/control/range/行式控件）',
      tooSmall.length === 0,
      JSON.stringify(heights)
    );

    const tg = mpage.locator('.toggle').first();
    await mpage.click('#tab-video');
    // 居中后再取盒：bb.y-8 这个探测点必须远离吸顶导航栏，否则命中的是 navbar
    await tg.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const bb = await tg.boundingBox();
    const checkedBefore = await tg.getAttribute('aria-checked');
    if (bb) await mpage.mouse.click(bb.x + bb.width / 2, bb.y - 8);
    check(
      'toggle 上方 8px 也能点中（::after 扩点击区生效）',
      (await tg.getAttribute('aria-checked')) !== checkedBefore,
      `${checkedBefore} → ${await tg.getAttribute('aria-checked')}`
    );

    // 320 是最窄的真实设备档；溢出曾因页脚格式徽标之间没有断行点而发生
    const overflow = [];
    for (const width of [320, 375, 768]) {
      await mpage.setViewportSize({ width, height: 812 });
      await mpage.waitForTimeout(200);
      const o = await mpage.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      if (o.scrollW > o.clientW + 1) overflow.push(`${width}px → ${o.scrollW}`);
    }
    check('320 / 375 / 768 三档均无横向溢出', overflow.length === 0, overflow.join(', '));

    await mpage.setViewportSize({ width: 375, height: 812 });
    await mpage.waitForTimeout(200);
    const mshot = join(SHOT_DIR, 'e2e-mobile-375.png');
    await mpage.screenshot({ path: mshot, fullPage: false });
    log(`  截图：${mshot}`);
    // 验证 URL ?tab=image 直达落地
    const tpage = await context.newPage();
    await tpage.goto(`${BASE}?tab=image`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await tpage.waitForSelector('#tab-image', { timeout: 20000 });
    const imgUrlSel = await tpage.getAttribute('#tab-image', 'aria-selected');
    check(
      'URL ?tab=image 直达图片标签页',
      imgUrlSel === 'true',
      `aria-selected=${JSON.stringify(imgUrlSel)}`
    );
    await tpage.close();

    await mpage.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}

main()
  .then(() => {
    const failed = results.filter((r) => !r.pass);
    log('\n══════════ 断言汇总 ══════════');
    for (const r of results)
      log(`${r.pass ? '✅ PASS' : '❌ FAIL'}  ${r.name}${r.detail ? `  → ${r.detail}` : ''}`);
    log(
      `\n共 ${results.length} 条断言，通过 ${results.length - failed.length}，失败 ${failed.length}`
    );
    if (failed.length) {
      log('\n失败项：');
      failed.forEach((f) => log(`  - ${f.name}：${f.detail}`));
    }
    if (consoleErrors.length) {
      log('\nconsole error（前 10 条）：');
      consoleErrors.slice(0, 10).forEach((e) => log('  - ' + e));
    }
    if (pageErrors.length) {
      log('\npageerror（前 10 条）：');
      pageErrors.slice(0, 10).forEach((e) => log('  - ' + e));
    }
    if (externalRequests.length) {
      log('\n外部请求（前 10 条）：');
      externalRequests.slice(0, 10).forEach((e) => log('  - ' + e));
    }
    if (localNotFound.length) {
      log('\n本地 404（前 10 条，自托管资源缺失的直接证据）：');
      [...new Set(localNotFound)].slice(0, 10).forEach((e) => log('  - ' + e));
    }
    log(failed.length === 0 ? '\n🎉 E2E 冒烟回归全部通过' : '\n💥 E2E 冒烟回归存在失败项');
    process.exit(failed.length === 0 ? 0 : 1);
  })
  .catch((e) => {
    console.error('\n💥 测试脚本异常终止：', e instanceof Fatal ? e.message : e);
    if (!(e instanceof Fatal) && e?.stack)
      console.error(e.stack.split('\n').slice(1, 4).join('\n'));
    console.error(
      `\n已记录断言 ${results.length} 条，失败 ${results.filter((r) => !r.pass).length} 条`
    );
    process.exit(2);
  });
