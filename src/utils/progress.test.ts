// 进度语义（审计 §2.2）：数字算错不会崩，但会让用户「看着 5% 以为死了」。
import { describe, expect, it } from 'vitest';
import { LOAD_PHASE_END, estimateRemainingMs, formatDuration, runningLabel } from './progress';

describe('formatDuration', () => {
  it.each([
    [0, '00:00'],
    [9_500, '00:10'],
    [65_000, '01:05'],
    [3_600_000, '1:00:00'],
    [3_725_000, '1:02:05'],
  ])('%i ms → %s', (ms, want) => expect(formatDuration(ms)).toBe(want));

  it('非法值给占位符而不是 NaN', () => {
    expect(formatDuration(-1)).toBe('--:--');
    expect(formatDuration(Number.NaN)).toBe('--:--');
  });
});

describe('estimateRemainingMs', () => {
  const start = 1_000_000;

  it('线性外推：10% 用了 6s → 还需 54s', () => {
    expect(estimateRemainingMs(start, 0.1, start + 6_000)).toBeCloseTo(54_000, 0);
  });

  it('进度低于 5% 不给估计（前 1% 的抖动会算出几十分钟）', () => {
    expect(estimateRemainingMs(start, 0.02, start + 5_000)).toBeNull();
  });

  it('未开始、已完成、时钟倒流都不给估计', () => {
    expect(estimateRemainingMs(null, 0.5, start)).toBeNull();
    expect(estimateRemainingMs(start, 1, start + 1000)).toBeNull();
    expect(estimateRemainingMs(start, 0.5, start - 1000)).toBeNull();
  });
});

describe('runningLabel', () => {
  it('加载阶段（进度 < 0.2）说「加载转换引擎…」，不是干巴巴的 5%', () => {
    expect(runningLabel({ progress: 0.05, startedAt: Date.now() })).toBe('加载转换引擎…');
    expect(runningLabel({ progress: LOAD_PHASE_END - 0.01, startedAt: null })).toBe(
      '加载转换引擎…'
    );
  });

  it('拿不到起点时间时只给百分比，不编造 ETA', () => {
    expect(runningLabel({ progress: 0.25, startedAt: null }, 1_000_000)).toBe('转换中 25%');
  });

  it('ETA 就绪时同时给出已用与剩余', () => {
    const started = 1_000_000;
    const text = runningLabel({ progress: 0.5, startedAt: started }, started + 10_000);
    expect(text).toBe('转换中 50% · 已用 00:10 · 剩余约 00:10');
  });
});
