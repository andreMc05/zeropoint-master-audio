import { describe, expect, it } from 'vitest';
import { analyze } from '../src/audio/analysis';
import { DEFAULT_EXPORT, DEFAULT_PARAMS } from '../src/audio/constants';
import { safeBaseName, sanitizeExport, sanitizeParams } from '../src/audio/params';
import { decodeAiff, decodeWav } from '../src/audio/pcmDecode';
import { render } from '../src/audio/process';
import { sniffFormat } from '../src/audio/sniff';
import type { EditParams } from '../src/audio/types';
import { encodeWav } from '../src/audio/wavEncode';
import { EngineSession } from '../src/worker/engine';
import { hashChannels, programme, scale, sine } from './helpers';

const fs = 48000;
const P = (over: Partial<EditParams> = {}): EditParams => ({ ...DEFAULT_PARAMS, ...over });

function stereoImbalanced(dbLeftHotter: number) {
  const base = programme(fs, 12, 7);
  const r = programme(fs, 12, 11);
  return { sampleRate: fs, channels: [scale(base, dbLeftHotter - 12), scale(r, -12)] };
}

describe('WAV codec', () => {
  it('24-bit round trip is accurate to 1 LSB (no dither)', () => {
    const x = sine(997, fs, 1, -0.5);
    const wav = encodeWav({ sampleRate: fs, channels: [x, x] }, { bitDepth: 24, dither: false });
    const d = decodeWav(new Uint8Array(wav));
    expect(d.bitDepth).toBe(24);
    expect(d.sampleRate).toBe(fs);
    let maxErr = 0;
    for (let i = 0; i < x.length; i++) maxErr = Math.max(maxErr, Math.abs(d.channels[0]![i]! - x[i]!));
    expect(maxErr).toBeLessThanOrEqual(0.5 / 8388608 + 1e-9);
  });
  it('32-bit float round trip is bit-exact', () => {
    const x = programme(fs, 1);
    const d = decodeWav(new Uint8Array(encodeWav({ sampleRate: fs, channels: [x] }, { bitDepth: 32, dither: false })));
    expect(d.floatingPoint).toBe(true);
    expect(d.channels[0]).toEqual(x);
  });
  it('dither is deterministic for a given seed and adds noise at the 16-bit LSB level only', () => {
    const x = sine(1000, fs, 0.5, -20);
    const a = encodeWav({ sampleRate: fs, channels: [x] }, { bitDepth: 16, dither: true, seed: 42 });
    const b = encodeWav({ sampleRate: fs, channels: [x] }, { bitDepth: 16, dither: true, seed: 42 });
    expect(new Uint8Array(a)).toEqual(new Uint8Array(b));
    const d = decodeWav(new Uint8Array(a)).channels[0]!;
    let maxErr = 0;
    for (let i = 0; i < x.length; i++) maxErr = Math.max(maxErr, Math.abs(d[i]! - x[i]!));
    expect(maxErr).toBeLessThan(2.5 / 32768);
  });
  it('writes bext (BWF v2) and LIST/INFO chunks', () => {
    const x = sine(1000, fs, 0.2, -20);
    const wav = new Uint8Array(encodeWav({ sampleRate: fs, channels: [x, x] }, {
      bitDepth: 24, dither: true,
      metadata: {
        title: 'Test <script>', artist: 'A\u0000B',
        bext: { description: 'd', originationDate: new Date(0), codingHistory: 'A=PCM', integratedLufs: -14, loudnessRangeLu: 5, truePeakDb: -1, momentaryMaxLufs: -10, shortTermMaxLufs: -12 },
      },
    }));
    const text = Buffer.from(wav).toString('latin1');
    expect(text.slice(12, 16)).toBe('bext');
    expect(text).toContain('INFO');
    expect(text).toContain('AB'); // control char stripped
    const bextBody = 20;
    const version = wav[bextBody + 346]! | (wav[bextBody + 347]! << 8);
    expect(version).toBe(2);
    const lufs = new DataView(wav.buffer).getInt16(bextBody + 412, true);
    expect(lufs).toBe(-1400);
    expect(decodeWav(wav).channels.length).toBe(2); // still a valid WAV
  });
  it('decodes AIFF (big-endian 16-bit) correctly', () => {
    const n = 100;
    const buf = Buffer.alloc(12 + 26 + 16 + n * 2);
    buf.write('FORM', 0); buf.writeUInt32BE(buf.length - 8, 4); buf.write('AIFF', 8);
    buf.write('COMM', 12); buf.writeUInt32BE(18, 16); buf.writeInt16BE(1, 20); buf.writeUInt32BE(n, 22); buf.writeInt16BE(16, 26);
    // 44100 as 80-bit extended
    Buffer.from([0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]).copy(buf, 28);
    buf.write('SSND', 38); buf.writeUInt32BE(8 + n * 2, 42); buf.writeUInt32BE(0, 46); buf.writeUInt32BE(0, 50);
    for (let i = 0; i < n; i++) buf.writeInt16BE(i * 100, 54 + i * 2);
    const d = decodeAiff(new Uint8Array(buf));
    expect(d.sampleRate).toBe(44100);
    expect(d.channels[0]![10]).toBeCloseTo(1000 / 32768, 6);
  });
});

describe('Input hardening', () => {
  it('rejects extension/content mismatch', () => {
    const wav = new Uint8Array(encodeWav({ sampleRate: fs, channels: [sine(1000, fs, 0.1, -6)] }, { bitDepth: 16, dither: false }));
    expect(() => sniffFormat(wav, 'song.mp3')).toThrow(/do not match/);
    expect(() => sniffFormat(wav, 'song.exe')).toThrow(/not an accepted/);
    expect(sniffFormat(wav, 'song.WAV').format).toBe('wav');
  });
  it('never crashes on random / truncated bytes (fuzz)', () => {
    const good = new Uint8Array(encodeWav({ sampleRate: fs, channels: [sine(1000, fs, 0.05, -6)] }, { bitDepth: 24, dither: false }));
    let s = 99;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s; };
    for (let t = 0; t < 300; t++) {
      const b = new Uint8Array(good.slice(0, 44 + (rnd() % 2000)));
      for (let k = 0; k < 8; k++) b[rnd() % b.length] = rnd() & 0xff;
      try { decodeWav(b); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
  });
  it('sanitises hostile parameters', () => {
    const p = sanitizeParams({ targetLufs: 999, truePeakCeilingDb: NaN, preset: 'evil', channelMode: '__proto__', extra: 1 });
    expect(p.targetLufs).toBe(-6);
    expect(p.truePeakCeilingDb).toBe(DEFAULT_PARAMS.truePeakCeilingDb);
    expect(p.preset).toBe(DEFAULT_PARAMS.preset);
    expect(p.channelMode).toBe('stereo');
    expect('extra' in p).toBe(false);
    const e = sanitizeExport({ bitDepth: 8, sampleRate: 1234, title: 'x'.repeat(500) });
    expect(e.bitDepth).toBe(DEFAULT_EXPORT.bitDepth);
    expect(e.sampleRate).toBe('source');
    expect(e.title.length).toBeLessThanOrEqual(120);
  });
  it('builds safe download names', () => {
    expect(safeBaseName('../../etc/passwd.wav')).toBe('passwd');
    expect(safeBaseName('My Song (final) <x>.wav')).toBe('My_Song_final_x');
    expect(safeBaseName('....wav')).toBe('audio');
  });
});

describe('Zero balance + loudness pipeline', () => {
  it('centres a 3 dB left-heavy mix, hits -14 LUFS and stays under -1 dBTP', () => {
    const src = stereoImbalanced(3);
    expect(analyze(src).balanceLu).toBeGreaterThan(2.5);
    const { audio, stages } = render(src, P({ preset: 'streaming', targetLufs: -14 }));
    const a = analyze(audio);
    expect(Math.abs(a.balanceLu)).toBeLessThan(0.1);
    expect(Math.abs(a.integratedLufs + 14)).toBeLessThanOrEqual(0.1);
    expect(a.truePeakDb).toBeLessThanOrEqual(-1);
    expect(stages.balanceCorrectionDb).toBeGreaterThan(2.5);
  });
  it('reaches a loud radio target (-10 LUFS) within 0.1 LU under -1 dBTP', () => {
    const { audio } = render(stereoImbalanced(-2), P({ preset: 'radio', targetLufs: -10 }));
    const a = analyze(audio);
    expect(Math.abs(a.integratedLufs + 10)).toBeLessThanOrEqual(0.1);
    expect(a.truePeakDb).toBeLessThanOrEqual(-1);
    expect(Math.abs(a.balanceLu)).toBeLessThan(0.1);
  });
  it('removes DC offset', () => {
    const x = programme(fs, 4).map((v) => v * 0.3 + 0.05);
    const { audio } = render({ sampleRate: fs, channels: [x, new Float32Array(x)] }, P({ preset: 'off' }));
    expect(Math.abs(analyze(audio).channels[0]!.dcOffset)).toBeLessThan(1e-4);
  });
  it('refuses to "balance" a one-sided file and explains why', () => {
    const l = programme(fs, 4);
    const { stages } = render({ sampleRate: fs, channels: [l, new Float32Array(l.length)] }, P());
    expect(stages.balanceCorrectionDb).toBe(0);
    expect(stages.warnings.join(' ')).toMatch(/silent|too large/);
  });
  it('is deterministic: same input + params ⇒ identical output', () => {
    const src = stereoImbalanced(1.5);
    expect(hashChannels(render(src, P()).audio.channels)).toBe(hashChannels(render(src, P()).audio.channels));
  });
});

describe('Non-destructive guarantee', () => {
  it('render never mutates the source buffers, for every option combination', () => {
    const src = stereoImbalanced(2);
    const before = hashChannels(src.channels);
    const modes = ['stereo', 'swap', 'left-to-both', 'right-to-both', 'mono-sum'] as const;
    for (const channelMode of modes) {
      for (const invertRightPolarity of [false, true]) {
        render(src, P({ channelMode, invertRightPolarity, fadeInMs: 500, fadeOutMs: 500, preset: 'radio', targetLufs: -9 }));
      }
    }
    render(src, P({ limiterEnabled: false, preset: 'off', balanceMode: 'off', dcRemoval: false }));
    render(src, P(), { targetSampleRate: 44100 });
    expect(hashChannels(src.channels)).toBe(before);
  });

  it('full engine export verifies the source fingerprint and passes QC', async () => {
    const src = stereoImbalanced(2.5);
    const wav = encodeWav(src, { bitDepth: 24, dither: false });
    const session = new EngineSession();
    await session.loadEncoded(wav.slice(0), 'master.wav');
    const srcHash = hashChannels(session.sourceAudio!.channels);
    const out = await session.exportWav(P({ preset: 'streaming' }), { ...DEFAULT_EXPORT, sampleRate: 44100, title: 'Song' });
    expect(hashChannels(session.sourceAudio!.channels)).toBe(srcHash);
    expect(out.fileName).toBe('master_ZP_streaming_24bit_44.1k.wav');
    expect(out.report.after.sampleRate).toBe(44100);
    const failed = out.report.checks.filter((c) => c.status === 'fail');
    expect(failed).toEqual([]);
    expect(out.report.checks.find((c) => c.id === 'nondestructive')?.status).toBe('pass');
    expect(out.report.outputSha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
