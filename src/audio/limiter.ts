/**
 * Offline, linked-stereo, look-ahead true-peak brickwall limiter.
 *
 * Because processing is offline (the whole file is in memory) the limiter "sees" the future
 * without adding latency. Guarantee: the applied gain at every sample is <= the gain required
 * to keep the 4x-oversampled true peak at or below the ceiling. The pipeline still re-measures
 * the output and tightens the ceiling if needed (belt and braces).
 *
 * Gain computer:  required gain  ->  look-ahead sliding minimum  ->  two cascaded box filters
 * (smooth attack, no clicks)  ->  exponential release (gain can only rise slowly).
 */
import { dbToLin, linToDb, truePeakEnvelope } from './truePeak';
import type { ReadonlyChannels } from './types';

export interface LimiterResult {
  readonly channels: Float32Array[];
  readonly maxReductionDb: number;
  readonly activePercent: number;
}

function slidingMin(src: Float32Array, back: number, ahead: number): Float32Array {
  // out[m] = min(src[m-back .. m+ahead]) with monotonic deque. O(n).
  const n = src.length;
  const out = new Float32Array(n);
  const dq = new Int32Array(n + 1);
  let head = 0, tail = 0, next = 0;
  for (let m = 0; m < n; m++) {
    const hi = Math.min(n - 1, m + ahead);
    while (next <= hi) {
      const v = src[next]!;
      while (tail > head && src[dq[tail - 1]!]! >= v) tail--;
      dq[tail++] = next++;
    }
    const lo = m - back;
    while (dq[head]! < lo) head++;
    out[m] = src[dq[head]!]!;
  }
  return out;
}

function boxFilter(src: Float32Array, len: number, initial: number): Float32Array {
  const out = new Float32Array(src.length);
  const ring = new Float64Array(len).fill(initial);
  let sum = initial * len, idx = 0;
  for (let m = 0; m < src.length; m++) {
    sum += src[m]! - ring[idx]!;
    ring[idx] = src[m]!;
    idx = (idx + 1) % len;
    out[m] = sum / len;
  }
  return out;
}

export function truePeakLimit(
  channels: ReadonlyChannels,
  sampleRate: number,
  ceilingDb: number,
  releaseMs: number,
  lookaheadMs = 1.5,
): LimiterResult {
  const N = channels[0]?.length ?? 0;
  const ceiling = dbToLin(ceilingDb);
  const env = truePeakEnvelope(channels);
  const L = Math.max(4, Math.round((lookaheadMs * sampleRate) / 1000));
  const P = L + 3; // leading pad so the attack ramp can start before sample 0

  const req = new Float32Array(N + P).fill(1);
  let anyOver = false;
  for (let i = 0; i < N; i++) {
    const e = env[i]!;
    if (e > ceiling) { req[i + P] = ceiling / e; anyOver = true; }
  }
  if (!anyOver) {
    return { channels: channels.map((c) => new Float32Array(c)), maxReductionDb: 0, activePercent: 0 };
  }

  // Widen by one sample each side to cover inter-sample attribution.
  const held = slidingMin(req, 1, L + 1);
  const la = Math.floor((L + 3) / 2);
  const smooth = boxFilter(boxFilter(held, la, 1), la, 1);

  const relCoef = 1 - Math.exp(-1 / Math.max(1, (releaseMs / 1000) * sampleRate));
  const gain = new Float32Array(N);
  let g = 1, minG = 1, active = 0;
  for (let m = 0; m < N + P; m++) {
    const s = smooth[m]!;
    g = s < g ? s : g + (s - g) * relCoef;
    if (m >= P) {
      const i = m - P;
      gain[i] = g;
      if (g < minG) minG = g;
      if (g < 0.98855) active++; // > 0.1 dB reduction
    }
  }

  const out = channels.map((x) => {
    const y = new Float32Array(N);
    for (let i = 0; i < N; i++) y[i] = x[i]! * gain[i]!;
    return y;
  });
  return { channels: out, maxReductionDb: -linToDb(minG), activePercent: (active / Math.max(1, N)) * 100 };
}
