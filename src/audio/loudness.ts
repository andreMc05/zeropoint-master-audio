/**
 * ITU-R BS.1770-4 / EBU R128 loudness measurement.
 *  - K-weighting: high-shelf + RLB high-pass, coefficients derived for any sample rate
 *    (matches the 48 kHz reference coefficients in BS.1770 Table 1/2).
 *  - Integrated loudness: 400 ms blocks, 75 % overlap, absolute gate -70 LUFS, relative gate -10 LU.
 *  - Momentary (400 ms) and short-term (3 s) maxima.
 *  - Loudness range per EBU Tech 3342 (short-term, abs -70, rel -20 LU, P10..P95).
 * Validated against EBU Tech 3341 test vectors and ffmpeg's ebur128 filter (see tests/).
 */
import type { LoudnessStats, ReadonlyChannels } from './types';

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

export function kWeightingFilters(fs: number): [Biquad, Biquad] {
  // Stage 1: pre-filter (high shelf, models the acoustic effect of the head)
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // Stage 2: RLB weighting (high-pass)
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  K = Math.tan((Math.PI * f1) / fs);
  a0 = 1 + K / Q1 + K * K;
  const hp: Biquad = {
    b0: 1, b1: -2, b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q1 + K * K) / a0,
  };
  return [shelf, hp];
}

/** Returns per-segment (100 ms) sums of K-weighted squares for one channel plus segment lengths. */
function segmentEnergy(x: Float32Array, fs: number, bounds: Int32Array): Float64Array {
  const [s, h] = kWeightingFilters(fs);
  const nSeg = bounds.length - 1;
  const out = new Float64Array(nSeg);
  // Direct Form II transposed, double precision state.
  let z1a = 0, z2a = 0, z1b = 0, z2b = 0;
  let seg = 0;
  let acc = 0;
  let next = bounds[1] ?? x.length;
  for (let n = 0; n < x.length; n++) {
    const xin = x[n] as number;
    const y1 = s.b0 * xin + z1a;
    z1a = s.b1 * xin - s.a1 * y1 + z2a;
    z2a = s.b2 * xin - s.a2 * y1;
    const y2 = h.b0 * y1 + z1b;
    z1b = h.b1 * y1 - h.a1 * y2 + z2b;
    z2b = h.b2 * y1 - h.a2 * y2;
    acc += y2 * y2;
    if (n + 1 === next) {
      out[seg] = acc;
      acc = 0;
      seg++;
      next = bounds[seg + 1] ?? x.length;
      if (seg >= nSeg) break;
    }
  }
  return out;
}

const toLufs = (meanSquare: number): number => (meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);

/** Windowed loudness values (each window = `width` consecutive 100 ms segments, hop = 1 segment). */
function windowPowers(energy: Float64Array, bounds: Int32Array, width: number): Float64Array {
  const nSeg = energy.length;
  const nWin = nSeg - width + 1;
  if (nWin <= 0) return new Float64Array(0);
  const out = new Float64Array(nWin);
  let e = 0;
  for (let i = 0; i < width; i++) e += energy[i] as number;
  for (let w = 0; w < nWin; w++) {
    if (w > 0) e += (energy[w + width - 1] as number) - (energy[w - 1] as number);
    const len = (bounds[w + width] as number) - (bounds[w] as number);
    out[w] = len > 0 ? Math.max(0, e) / len : 0;
  }
  return out;
}

function segmentBounds(numFrames: number, fs: number): Int32Array {
  const nSeg = Math.floor((numFrames * 10) / fs);
  const b = new Int32Array(nSeg + 1);
  for (let k = 0; k <= nSeg; k++) b[k] = Math.round((k * fs) / 10);
  return b;
}

function gatedIntegrated(blockPowers: Float64Array): number {
  const absGate = 10 ** ((-70 + 0.691) / 10);
  let sum = 0, count = 0;
  for (const p of blockPowers) if (p > absGate) { sum += p; count++; }
  if (count === 0) return -Infinity;
  const relGate = (sum / count) * 10 ** (-10 / 10);
  sum = 0; count = 0;
  for (const p of blockPowers) if (p > absGate && p > relGate) { sum += p; count++; }
  return count === 0 ? -Infinity : toLufs(sum / count);
}

function loudnessRange(stPowers: Float64Array): number {
  const absGate = 10 ** ((-70 + 0.691) / 10);
  const above: number[] = [];
  for (const p of stPowers) if (p > absGate) above.push(p);
  if (above.length === 0) return 0;
  const mean = above.reduce((a, b) => a + b, 0) / above.length;
  const relGate = mean * 10 ** (-20 / 10);
  const vals = above.filter((p) => p > relGate).map(toLufs).sort((a, b) => a - b);
  if (vals.length < 2) return 0;
  const pct = (q: number): number => vals[Math.min(vals.length - 1, Math.max(0, Math.round(q * (vals.length - 1))))] as number;
  return Math.max(0, pct(0.95) - pct(0.1));
}

export interface LoudnessDetail extends LoudnessStats {
  /** Gated loudness of each channel measured on its own (used for balance). */
  readonly perChannelLufs: readonly number[];
}

/**
 * Full loudness measurement. Channel weights are 1.0 (L, R / mono), per BS.1770.
 * Note: BS.1770 measures mono as a single channel (no +3 dB), which is what streaming
 * platforms do; the UI notes this for mono sources.
 */
function prepare(channels: ReadonlyChannels, fs: number) {
  const numFrames = channels[0]?.length ?? 0;
  const bounds = segmentBounds(numFrames, fs);
  const energies = channels.map((c) => segmentEnergy(c, fs, bounds));
  const nSeg = bounds.length - 1;
  const sumEnergy = new Float64Array(nSeg);
  for (const e of energies) for (let i = 0; i < nSeg; i++) sumEnergy[i] = (sumEnergy[i] as number) + (e[i] as number);
  return { bounds, energies, sumEnergy };
}

export function measureLoudness(channels: ReadonlyChannels, fs: number): LoudnessDetail {
  const { bounds, energies, sumEnergy } = prepare(channels, fs);
  const blocks = windowPowers(sumEnergy, bounds, 4);
  const shortTerm = windowPowers(sumEnergy, bounds, 30);
  let mMax = 0, sMax = 0;
  for (const p of blocks) if (p > mMax) mMax = p;
  for (const p of shortTerm) if (p > sMax) sMax = p;

  return {
    integratedLufs: gatedIntegrated(blocks),
    momentaryMaxLufs: toLufs(mMax),
    shortTermMaxLufs: toLufs(sMax),
    loudnessRangeLu: loudnessRange(shortTerm),
    perChannelLufs: energies.map((e) => gatedIntegrated(windowPowers(e, bounds, 4))),
  };
}

/** Integrated loudness only (cheaper; used inside the loudness-lock loop). */
export function integratedLoudness(channels: ReadonlyChannels, fs: number): number {
  const { bounds, sumEnergy } = prepare(channels, fs);
  return gatedIntegrated(windowPowers(sumEnergy, bounds, 4));
}

/** Gated loudness of each channel on its own (used for balance detection). */
export function perChannelLoudness(channels: ReadonlyChannels, fs: number): number[] {
  const { bounds, energies } = prepare(channels, fs);
  return energies.map((e) => gatedIntegrated(windowPowers(e, bounds, 4)));
}
