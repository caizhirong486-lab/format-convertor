// 下载工具的纯函数测试。DOM 相关路径（downloadBlob / downloadZip）需要真实浏览器，
// 由 scripts/e2e-smoke.mjs 覆盖；这里只钉住会静默产出错误文件名的那部分逻辑。
import { describe, expect, it } from 'vitest';
import { basenameWithoutExt, formatSize, outputFilename, reserveNameInZip } from './download';

describe('formatSize', () => {
  it.each([
    [0, '0 B'],
    [999, '999 B'],
    [1024, '1.0 KB'],
    [1024 * 1024, '1.0 MB'],
    [68.9 * 1024, '68.9 KB'],
    [1024 ** 3, '1.0 GB'],
    [-1, '0 B'],
    [Number.NaN, '0 B'],
    [Number.POSITIVE_INFINITY, '0 B'],
  ])('%i → %s', (n, want) => expect(formatSize(n)).toBe(want));

  it('≥100 时不再显示小数（避免 100.0 MB 这种噪声）', () => {
    expect(formatSize(1500 * 1024)).toBe('1.5 MB');
    expect(formatSize(600 * 1024 * 1024)).toBe('600 MB');
    expect(formatSize(99 * 1024 * 1024)).toBe('99.0 MB');
  });
});

describe('文件名', () => {
  it('去扩展名只去最后一段，名字里带点不误伤', () => {
    expect(basenameWithoutExt('song.v2.mp3')).toBe('song.v2');
    expect(basenameWithoutExt('noext')).toBe('noext');
    expect(basenameWithoutExt('.env')).toBe('.env'); // 隐藏文件式命名不当作扩展名
  });

  it('输出名 = 原名去扩展名 + 目标扩展名', () => {
    expect(outputFilename('IMG_0610.HEIC', 'jpeg')).toBe('IMG_0610.jpeg');
    expect(outputFilename('a.b.flac', 'mp3')).toBe('a.b.mp3');
  });
});

describe('reserveNameInZip', () => {
  it('不冲突时原名返回并登记占用', () => {
    const used = new Set<string>();
    expect(reserveNameInZip(used, 'a.mp3')).toBe('a.mp3');
    expect(used.has('a.mp3')).toBe(true);
  });

  it('重名依次加 (1)/(2)，扩展名保持在最后', () => {
    const used = new Set<string>();
    expect(reserveNameInZip(used, 'a.mp3')).toBe('a.mp3');
    expect(reserveNameInZip(used, 'a.mp3')).toBe('a(1).mp3');
    expect(reserveNameInZip(used, 'a.mp3')).toBe('a(2).mp3');
  });

  it('无扩展名的重名也能区分', () => {
    const used = new Set<string>();
    expect(reserveNameInZip(used, 'README')).toBe('README');
    expect(reserveNameInZip(used, 'README')).toBe('README(1)');
  });

  it('已存在的 (1) 不会被再次占用（避免 zip 内重名）', () => {
    const used = new Set<string>(['a.mp3', 'a(1).mp3']);
    expect(reserveNameInZip(used, 'a.mp3')).toBe('a(2).mp3');
  });
});
