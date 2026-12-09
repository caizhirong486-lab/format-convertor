// core 选择的判定必须在「没有跨域隔离」的环境里也被测到 —— 浏览器 e2e
// 只能覆盖它实际运行的那一半（审计 §3.3：能力要探不要猜）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FFMPEG_MT_VERSION, FFMPEG_ST_VERSION, pickCoreSources } from './coreSources';

const BASE = 'http://127.0.0.1:4173/index.html';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('pickCoreSources', () => {
  it('版本号常量与 node_modules 实际安装版本一致（防 immutable 缓存路径漂移）', () => {
    const stPkg = JSON.parse(
      readFileSync(join(ROOT, 'node_modules/@ffmpeg/core/package.json'), 'utf8')
    ) as { version: string };
    const mtPkg = JSON.parse(
      readFileSync(join(ROOT, 'node_modules/@ffmpeg/core-mt/package.json'), 'utf8')
    ) as { version: string };
    expect(FFMPEG_ST_VERSION).toBe(stPkg.version);
    expect(FFMPEG_MT_VERSION).toBe(mtPkg.version);
  });

  it('跨域隔离 + SharedArrayBuffer → 同源多线程优先，同源单线程兜底', () => {
    const s = pickCoreSources({ isolated: true, hasSharedArrayBuffer: true, baseURI: BASE });
    expect(s).toHaveLength(2);
    expect(s[0].mt).toBe(true);
    expect(s[0].local).toBe(true);
    expect(s[0].workerURL).toContain(`/vendor/mt-${FFMPEG_MT_VERSION}/ffmpeg-core.worker.js`);
    expect(s[1].mt).toBe(false);
    expect(s[1].local).toBe(true);
    expect(s[1].coreURL).toContain(`/vendor/st-${FFMPEG_ST_VERSION}/ffmpeg-core.js`);
  });

  it('隔离环境下不给任何公网 CDN 来源（COEP 会把它们全拦掉，还会破零外部请求）', () => {
    const s = pickCoreSources({ isolated: true, hasSharedArrayBuffer: true, baseURI: BASE });
    expect(s.some((x) => !x.local)).toBe(false);
  });

  it('非隔离 → 单线程同源优先，后接两个 CDN 回退', () => {
    const s = pickCoreSources({ isolated: false, hasSharedArrayBuffer: false, baseURI: BASE });
    expect(s.map((x) => x.local)).toEqual([true, false, false]);
    expect(s.every((x) => !x.mt)).toBe(true);
    expect(s[0].coreURL.endsWith(`/vendor/st-${FFMPEG_ST_VERSION}/ffmpeg-core.js`)).toBe(true);
    expect(s[0].workerURL).toBeUndefined();
  });

  it('只有 SharedArrayBuffer 但没有隔离头 → 仍走单线程（SAB 单独存在不足以 load mt）', () => {
    const s = pickCoreSources({ isolated: false, hasSharedArrayBuffer: true, baseURI: BASE });
    expect(s[0].mt).toBe(false);
  });

  it('只有隔离头但没有 SharedArrayBuffer → 仍走单线程', () => {
    const s = pickCoreSources({ isolated: true, hasSharedArrayBuffer: false, baseURI: BASE });
    expect(s[0].mt).toBe(false);
  });

  it('所有 URL 都是绝对地址（相对路径会在 worker 里按 worker URL 解析成 404）', () => {
    for (const x of pickCoreSources({
      isolated: true,
      hasSharedArrayBuffer: true,
      baseURI: BASE,
    })) {
      expect(x.coreURL.startsWith('http')).toBe(true);
      expect(x.wasmURL.startsWith('http')).toBe(true);
      expect((x.workerURL ?? 'http').startsWith('http')).toBe(true);
    }
  });

  it('子路径部署时按 baseURI 解析，不写死根路径', () => {
    const s = pickCoreSources({
      isolated: true,
      hasSharedArrayBuffer: true,
      baseURI: 'https://example.test/tools/convert/index.html',
    });
    expect(s[0].coreURL).toBe(
      `https://example.test/tools/convert/vendor/mt-${FFMPEG_MT_VERSION}/ffmpeg-core.js`
    );
  });
});
