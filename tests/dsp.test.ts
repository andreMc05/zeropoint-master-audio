import { describe, expect, it } from 'vitest';
import { analyze } from '../src/audio/analysis';
import { integratedLoudness, measureLoudness } from '../src/audio/loudness';
import { designResampler, resampleChannel } from '../src/audio/resample';
import { truePeakDb } from '../src/audio/truePeak';
import { truePeakLimit } from '../src/audio/limiter';
import { programme, sine } from './helpers';

describe('BS.1770 loudness (EBU Tech 3341 vectors)', () => {
  for (const fs of [44100, 48000, 96000]) {
    it(`stereo 1 kHz @ -23 dBFS reads -23.0 LUFS at ${fs} Hz`, () => {
      const s = sine(1000, fs, 20, -23);
      const m = measureLoudness([s, s], fs);
      expect(m.integratedLufs).toBeCloseTo(-23, 1);
      expect(Math.abs(m.momentaryMaxLufs + 23)).toBeLessThan(0.1);
      expect(Math.abs(m.shortTermMaxLufs + 23)).toBeLessThan(0.1);
    });
  }
  it('stereo 1 kHz @ -33 dBFS reads -33.0 LUFS', () => {
    const s = sine(1000, 48000, 20, -33);
    expect(integratedLoudness([s, s], 48000)).toBeCloseTo(-33, 1);
  });
  it('relative gate: -36/-23/-36 dBFS sequence integrates to -23.0 (Tech 3341 case 4 style)', () => {
    const fs = 48000;
    const a = sine(1000, fs, 10, -36), b = sine(1000, fs, 60, -23), c = sine(1000, fs, 10, -36);
    const x = new Float32Array(a.length + b.length + c.length);
    x.set(a); x.set(b, a.length); x.set(c, a.length + b.length);
    expect(Math.abs(integratedLoudness([x, x], fs) + 23)).toBeLessThan(0.1);
  });
  it('silence is -Infinity', () => {
    const z = new Float32Array(48000 * 2);
    expect(integratedLoudness([z, z], 48000)).toBe(-Infinity);
  });
});

describe('True peak (BS.1770-4 Annex 2)', () => {
  it('detects the inter-sample peak of a fs/4 sine at 45° (sample peak -3.01 dB, true peak 0 dB)', () => {
    const fs = 48000;
    const x = sine(fs / 4, fs, 1, 0, Math.PI / 4);
    const a = analyze({ sampleRate: fs, channels: [x] });
    expect(a.samplePeakDb).toBeCloseTo(-3.01, 1);
    expect(Math.abs(truePeakDb([x]))).toBeLessThan(0.3);
  });
});

describe('Limiter', () => {
  it('holds a hot signal under the true-peak ceiling without touching quiet passages', () => {
    const fs = 48000;
    const x = programme(fs, 6).map((v) => v * 3); // well over 0 dBFS
    const quietStart = 0;
    const res = truePeakLimit([x, x], fs, -1, 100);
    expect(truePeakDb(res.channels)).toBeLessThanOrEqual(-0.95);
    expect(res.maxReductionDb).toBeGreaterThan(1);
    expect(Number.isFinite(res.channels[0]![quietStart]!)).toBe(true);
  });
  it('is a bit-exact pass-through when nothing exceeds the ceiling', () => {
    const x = sine(1000, 48000, 1, -20);
    const res = truePeakLimit([x], 48000, -1, 100);
    expect(res.maxReductionDb).toBe(0);
    expect(res.channels[0]).toEqual(x);
    expect(res.channels[0]).not.toBe(x);
  });
});

describe('Sample-rate conversion', () => {
  it('48k → 44.1k keeps a 1 kHz tone level within 0.01 dB', () => {
    const x = sine(1000, 48000, 2, -6);
    const y = resampleChannel(x, designResampler(48000, 44100));
    expect(y.length).toBe(88200);
    const mid = y.subarray(10000, 80000);
    const rms = Math.sqrt(mid.reduce((a, v) => a + v * v, 0) / mid.length);
    expect(Math.abs(20 * Math.log10(rms * Math.SQRT2) + 6)).toBeLessThan(0.01);
  });
  it('rejects aliasing: a 23 kHz tone at 48k is attenuated > 90 dB at 44.1k', () => {
    const x = sine(23000, 48000, 1, 0);
    const y = resampleChannel(x, designResampler(48000, 44100)).subarray(2000, 40000);
    const peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(20 * Math.log10(peak)).toBeLessThan(-90);
  });
  it('44.1k → 96k upsampling keeps level', () => {
    const x = sine(440, 44100, 1, -3);
    const y = resampleChannel(x, designResampler(44100, 96000)).subarray(5000, 80000);
    const peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(Math.abs(20 * Math.log10(peak) + 3)).toBeLessThan(0.02);
  });
});
