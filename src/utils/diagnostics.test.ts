// 诊断报告是「用户能交给支持方的全部信息」，字段缺一个就得回头再问一次。
import { describe, expect, it } from 'vitest';
import { buildDiagnostics, type DiagnosticsInput } from './diagnostics';

const item: DiagnosticsInput = {
  name: 'clip.mp4',
  size: 5 * 1024 * 1024,
  category: 'video',
  errorCode: 'ERR_FFMPEG',
  errorDetail: 'Unable to parse option value "undefined" | ffmpeg: [in#0] Invalid data',
  targetOptions: {
    // TargetOptions 是判别联合，少一个字段编译器就拒绝 —— 这里给完整的视频参数
    format: 'mp4',
    extractAudio: false,
    extractAudioFormat: 'mp3',
    resolution: 'original',
    fps: 0,
    bitrateMbps: 2,
    codec: 'auto',
  },
  startedAt: 1_700_000_000_000,
  finishedAt: 1_700_000_003_500,
};

describe('buildDiagnostics', () => {
  it('包含支持方定位问题所需的全部字段', () => {
    const text = buildDiagnostics(item);
    expect(text).toContain('错误码：ERR_FFMPEG');
    expect(text).toContain('clip.mp4');
    expect(text).toContain('5.0 MB');
    expect(text).toContain('类别 video');
    expect(text).toContain('bitrateMbps');
    expect(text).toContain('Unable to parse option value');
    expect(text).toContain('耗时：3500 ms');
    expect(text).toContain('UA：');
  });

  it('提示行用的是错误码对应的用户文案，不是裸错误码', () => {
    expect(buildDiagnostics(item)).toContain('转码失败');
  });

  it('无 errorDetail 时不输出空的「引擎输出」行', () => {
    const text = buildDiagnostics({ ...item, errorDetail: null });
    expect(text).not.toContain('引擎输出');
  });

  it('errorCode 缺失时回落 ERR_UNKNOWN，不产出 undefined', () => {
    const text = buildDiagnostics({ ...item, errorCode: null, errorDetail: null });
    expect(text).toContain('错误码：ERR_UNKNOWN');
    expect(text).not.toContain('undefined');
  });

  it('未开始的条目不写耗时', () => {
    const text = buildDiagnostics({ ...item, startedAt: null, finishedAt: null });
    expect(text).not.toContain('耗时');
  });

  it('超长引擎日志被截断，报告不会变成几十 KB', () => {
    const text = buildDiagnostics({ ...item, errorDetail: 'x'.repeat(50_000) });
    expect(text.length).toBeLessThan(4000);
  });
});
