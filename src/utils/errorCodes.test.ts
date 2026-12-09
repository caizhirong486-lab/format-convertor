// 错误码层是「用户看到什么」的最后一道，也是 P0-2 那个 #8 事故的现场。
import { describe, expect, it } from 'vitest';
import {
  ErrorCodes,
  engineError,
  errorCodeOf,
  isAbortError,
  isErrorCode,
  messageFor,
} from './errorCodes';

describe('messageFor', () => {
  it('未知 code 回落到 ERR_UNKNOWN 文案而不是返回 undefined', () => {
    expect(messageFor('NOT_A_CODE')).toContain('发生未知错误');
  });

  it('{name} 占位被替换', () => {
    expect(messageFor(ErrorCodes.ERR_UNSUPPORTED, { name: 'a.exe' })).toContain('a.exe');
  });

  it('无 detail 时不留空括号（此前渲染成「转码失败（）」）', () => {
    expect(messageFor(ErrorCodes.ERR_FFMPEG, { detail: '' })).toBe(
      '转码失败，可尝试更换目标格式或降低参数'
    );
    expect(messageFor(ErrorCodes.ERR_FFMPEG)).not.toContain('（）');
  });

  it('有 detail 时进括号并被截断', () => {
    const text = messageFor(ErrorCodes.ERR_FFMPEG, { detail: 'x'.repeat(500) });
    expect(text).toContain('（xxxx');
    expect(text.length).toBeLessThan(220);
  });
});

describe('errorCodeOf：DOMException 的数字 code 不得击穿 string 契约', () => {
  it('DOMException（NotFoundError, code=8）归为 ERR_UNKNOWN，而不是 8', () => {
    const domErr = { name: 'NotFoundError', code: 8, message: 'not found' };
    expect(errorCodeOf(domErr)).toBe(ErrorCodes.ERR_UNKNOWN);
  });

  it('带合法 code 的引擎错误原样取出', () => {
    expect(errorCodeOf(engineError(ErrorCodes.ERR_HEIC_DECODE, 'boom'))).toBe(
      ErrorCodes.ERR_HEIC_DECODE
    );
  });

  it('null / undefined / 字符串异常都安全回落', () => {
    expect(errorCodeOf(null)).toBe(ErrorCodes.ERR_UNKNOWN);
    expect(errorCodeOf(undefined)).toBe(ErrorCodes.ERR_UNKNOWN);
    expect(errorCodeOf('ERR_FFMPEG')).toBe(ErrorCodes.ERR_UNKNOWN);
  });

  it('isErrorCode 只认表内的码', () => {
    expect(isErrorCode('ERR_DECODE')).toBe(true);
    expect(isErrorCode('ERR_NOPE')).toBe(false);
    expect(isErrorCode(8)).toBe(false);
  });
});

describe('isAbortError', () => {
  it('AbortError 与 ERR_CANCELED 都算取消', () => {
    expect(isAbortError(new DOMException('aborted', 'AbortError'))).toBe(true);
    expect(isAbortError(engineError(ErrorCodes.ERR_CANCELED))).toBe(true);
    expect(isAbortError(engineError(ErrorCodes.ERR_FFMPEG))).toBe(false);
    // 只有 name 不是 DOMException 实例（如自定义对象）时不算取消 —— 别指望它兜底
    expect(isAbortError({ name: 'AbortError' })).toBe(false);
  });
});

describe('错误码表自身', () => {
  it('每个码都有专属用户文案（漏一条就会静默显示成兜底文案而无人发现）', () => {
    for (const code of Object.values(ErrorCodes)) {
      expect(messageFor(code), code).toBeTruthy();
      if (code !== ErrorCodes.ERR_UNKNOWN) {
        expect(messageFor(code), code).not.toContain('发生未知错误');
      }
    }
  });
});
