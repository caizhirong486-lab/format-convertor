// 格式矩阵的不变量测试。矩阵是 UI 的唯一数据源（site-spec §3），
// 它一旦漂移，症状是「下拉里出现点了必报错的格式」或「某类文件根本加不进来」，
// 编译期完全看不出来 —— 审计里的 P2-1 / P1-8 / P3-17 全是这一类。
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_EXTS,
  FORMAT_INFO,
  IMAGE_INPUT_EXTS,
  INPUT_TO_OUTPUT,
  MIME_MAP,
  MAX_FILE_SIZE_BY_CATEGORY as CAPS,
  VIDEO_FIELDS,
  VIDEO_INPUT_EXTS,
  canConvertTo,
  categoryOf,
  extOf,
  isSupportedExt,
  maxFileSize,
  maxFileSizeFor,
  rangeLabel,
  outputFormatsFor,
  totalFormatCount,
} from './formatRegistry';

const CATEGORIES = ['audio', 'video', 'image'] as const;

describe('输入归类', () => {
  it('webm 只属于视频，不再同时出现在音频输入里（P2-1 防回归）', () => {
    expect(VIDEO_INPUT_EXTS).toContain('webm');
    expect(CATEGORY_EXTS.audio).not.toContain('webm');
    expect(categoryOf('webm')).toBe('video');
  });

  it('同一扩展名不得出现在两个类别（否则 categoryOf 的先查音频必然误判）', () => {
    const seen = new Map<string, string>();
    for (const c of CATEGORIES) {
      for (const e of CATEGORY_EXTS[c]) {
        expect(seen.has(e), `${e} 同时属于 ${seen.get(e)} 和 ${c}`).toBe(false);
        seen.set(e, c);
      }
    }
  });

  it('未知与空扩展名归为 null', () => {
    expect(categoryOf('exe')).toBeNull();
    expect(categoryOf('')).toBeNull();
  });

  it('extOf 取最后一个点之后并转小写；无扩展名返回空串', () => {
    expect(extOf('IMG_0001.HEIC')).toBe('heic');
    expect(extOf('tar.gz')).toBe('gz');
    expect(extOf('noext')).toBe('');
  });
});

describe('输出矩阵', () => {
  it('GIF 永不作为输出格式（浏览器无法编码，P1-8 防回归）', () => {
    for (const c of CATEGORIES) {
      for (const list of Object.values(INPUT_TO_OUTPUT[c])) {
        expect(list).not.toContain('gif');
      }
    }
    expect(IMAGE_INPUT_EXTS).toContain('gif'); // 仍作输入
  });

  it('每个受支持输入都有至少一个可输出格式', () => {
    for (const c of CATEGORIES) {
      for (const e of CATEGORY_EXTS[c]) {
        expect(outputFormatsFor(c, e).length, `${c}/${e} 无可输出格式`).toBeGreaterThan(0);
      }
    }
  });

  it('矩阵里出现的每个格式都有 FORMAT_INFO 与标签（UI 不会渲染出 undefined）', () => {
    for (const c of CATEGORIES) {
      for (const [input, outs] of Object.entries(INPUT_TO_OUTPUT[c])) {
        expect(FORMAT_INFO[input], `缺输入 ${input}`).toBeDefined();
        for (const o of outs) expect(FORMAT_INFO[o], `缺输出 ${o}`).toBeDefined();
      }
    }
  });

  it('每个输入扩展名都有 MIME 条目（P3-17：webp 曾缺失导致 type 落到 octet-stream）', () => {
    for (const c of CATEGORIES) {
      for (const e of CATEGORY_EXTS[c]) {
        expect(MIME_MAP[e], `MIME_MAP 缺 ${e}`).toBeTruthy();
      }
    }
  });

  it('canConvertTo 与 outputFormatsFor 结论一致', () => {
    for (const c of CATEGORIES) {
      for (const e of CATEGORY_EXTS[c]) {
        for (const out of ['mp3', 'mp4', 'jpeg', 'webp', 'gif', 'flac']) {
          expect(canConvertTo(c, e, out), `${c}: ${e}→${out}`).toBe(
            outputFormatsFor(c, e).includes(out)
          );
        }
      }
    }
  });
});

describe('同格式重编码（审计 §2.8：MP4→MP4 压体积、MP3→MP3 改码率）', () => {
  it('凡本身可作为输出的格式，都允许以自己为目标', () => {
    for (const [c, e] of [
      ['audio', 'mp3'],
      ['audio', 'wav'],
      ['audio', 'flac'],
      ['audio', 'aac'],
      ['audio', 'ogg'],
      ['audio', 'opus'],
      ['video', 'mp4'],
      ['video', 'webm'],
      ['video', 'mkv'],
      ['video', 'mov'],
      ['image', 'jpeg'],
      ['image', 'png'],
      ['image', 'webp'],
    ] as const) {
      expect(outputFormatsFor(c, e), `${c}: ${e}→${e}`).toContain(e);
      expect(canConvertTo(c, e, e)).toBe(true);
    }
  });

  it('jpg 作为输入时，目标是规范名 jpeg 而不是 jpg（不产出 .jpg 这种重复候选）', () => {
    const outs = outputFormatsFor('image', 'jpg');
    expect(outs).toContain('jpeg');
    expect(outs).not.toContain('jpg');
  });

  it('没有编码器的格式不得出现自环（点了必然失败）', () => {
    expect(outputFormatsFor('image', 'heic')).not.toContain('heic');
    expect(outputFormatsFor('image', 'heif')).not.toContain('heif');
    expect(outputFormatsFor('image', 'gif')).not.toContain('gif');
  });

  it('仅作输入的容器不得出现自环', () => {
    expect(outputFormatsFor('audio', 'm4a')).not.toContain('m4a');
    expect(outputFormatsFor('video', 'avi')).not.toContain('avi');
    expect(outputFormatsFor('video', 'm4v')).not.toContain('m4v');
  });

  it('未知输入不给任何候选（不是「给自己」）', () => {
    expect(outputFormatsFor('audio', 'exe')).toEqual([]);
    expect(canConvertTo('audio', 'exe', 'exe')).toBe(false);
  });
});

describe('对外宣称的格式数量', () => {
  it('totalFormatCount() 等于「输入 ∪ 矩阵输出」去重后的真实数量（P3-30：文案不许虚报）', () => {
    // jpg/jpeg 是同一格式的两种写法，计一次
    const norm = (e: string) => (e === 'jpg' ? 'jpeg' : e);
    const all = new Set<string>();
    for (const c of CATEGORIES) {
      for (const e of CATEGORY_EXTS[c]) all.add(norm(e));
      for (const outs of Object.values(INPUT_TO_OUTPUT[c])) for (const o of outs) all.add(norm(o));
    }
    expect(totalFormatCount()).toBe(all.size);
  });
});

describe('大小上限按类别分档（P2-28 + 审计 §5.3）', () => {
  const MB = 1024 * 1024;
  it.each(CATEGORIES)('%s 桌面/窄屏各取表里的值', (c) => {
    expect(maxFileSizeFor(c, false)).toBe(CAPS[c].desktop);
    expect(maxFileSizeFor(c, true)).toBe(CAPS[c].mobile);
  });
  it('节点环境（无 matchMedia）退回桌面档', () => {
    expect(maxFileSize('audio')).toBe(CAPS.audio.desktop);
  });
  it('窄屏档不高于桌面档，图片档不高于音视频（内存模型决定）', () => {
    for (const c of CATEGORIES) {
      expect(CAPS[c].mobile).toBeLessThanOrEqual(CAPS[c].desktop);
    }
    expect(CAPS.image.desktop).toBeLessThanOrEqual(CAPS.video.desktop);
  });
  it('桌面音视频 300MB / 图片 100MB，窄屏 100MB / 50MB', () => {
    expect(CAPS.audio.desktop).toBe(300 * MB);
    expect(CAPS.video.desktop).toBe(300 * MB);
    expect(CAPS.image.desktop).toBe(100 * MB);
    expect(CAPS.audio.mobile).toBe(100 * MB);
    expect(CAPS.image.mobile).toBe(50 * MB);
  });
});

describe('range 读数（避免 0Mbps 这种看起来像坏掉的数字）', () => {
  const bitrate = VIDEO_FIELDS.find((f) => f.key === 'bitrateMbps');
  it('视频码率字段确实配了 0 的哨兵文案（漏配则退回 0Mbps）', () => {
    expect(bitrate?.sentinel).toEqual({ at: 0, label: '交给编码器默认' });
  });
  it('命中哨兵值给文字，其余仍是数值+单位', () => {
    if (!bitrate) throw new Error('VIDEO_FIELDS 里找不到 bitrateMbps');
    expect(rangeLabel(bitrate, 0)).toBe('交给编码器默认');
    expect(rangeLabel(bitrate, 2.5)).toBe('2.5Mbps');
  });
  it('没有哨兵值的字段不受影响', () => {
    expect(rangeLabel({ key: 'x', label: 'x', kind: 'range', unit: 'dB', default: 0 }, 0)).toBe(
      '0dB'
    );
  });
});

describe('isSupportedExt', () => {
  it('按类别精确准入', () => {
    expect(isSupportedExt('audio', 'flac')).toBe(true);
    expect(isSupportedExt('image', 'flac')).toBe(false);
    expect(isSupportedExt('image', 'heic')).toBe(true);
    expect(isSupportedExt('video', 'heic')).toBe(false);
  });
});
