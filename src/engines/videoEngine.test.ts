// 输出文件在 wasm 里叫 "output"，没有扩展名。缺 -f 时 ffmpeg 立刻失败，
// 而且 e2e 用的伪 MP4 本来就会失败，所以这条过去没被拦住。
import { describe, expect, it } from 'vitest';
import type { VideoOutputFormat, VideoTargetOptions } from '../types';
import { buildVideoArgs } from './videoEngine';

function args(format: VideoOutputFormat): string[] {
  const opts: VideoTargetOptions = {
    format,
    extractAudio: false,
    extractAudioFormat: 'mp3',
    resolution: 'original',
    fps: 0,
    bitrateMbps: 0,
    codec: 'auto',
  };
  return buildVideoArgs(opts);
}

function muxer(argv: string[]): string {
  return argv[argv.indexOf('-f') + 1];
}

describe('buildVideoArgs 显式复用器', () => {
  it('mp4 / webm / mov 用同名复用器，mkv 用 matroska', () => {
    expect(muxer(args('mp4'))).toBe('mp4');
    expect(muxer(args('webm'))).toBe('webm');
    expect(muxer(args('mov'))).toBe('mov');
    expect(muxer(args('mkv'))).toBe('matroska');
  });

  it('默认 mp4 走 libx264 veryfast', () => {
    const argv = args('mp4');
    expect(argv).toContain('libx264');
    expect(argv).toContain('veryfast');
  });

  it('默认 webm 走 libvpx（vp8）+ libopus 48kHz（规避 vp9 wasm OOM 与 44.1kHz 采样率拒收）', () => {
    const argv = args('webm');
    expect(argv).toContain('libvpx');
    expect(argv).not.toContain('libvpx-vp9');
    expect(argv).toContain('libopus');
    expect(argv[argv.indexOf('-ar') + 1]).toBe('48000');
    expect(argv[argv.indexOf('-b:v') + 1]).toBe('2M');
  });
});
