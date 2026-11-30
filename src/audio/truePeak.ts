/**
 * True-peak (inter-sample peak) estimation per ITU-R BS.1770-4 Annex 2:
 * 4x oversampling with the 48-tap, 4-phase polyphase FIR from the recommendation.
 * Float processing, so the -12.04 dB pre-attenuation used by fixed-point meters is unnecessary.
 */
import type { ReadonlyChannels } from './types';

const PHASES: readonly (readonly number[])[] = [
  [0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875, 0.1373291015625,
    0.97216796875, -0.102294921875, 0.047607421875, -0.026611328125, 0.014892578125, -0.00830078125],
  [-0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.166503906250, 0.465087890625,
    0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375],
  [-0.0189208984375, 0.0330810546875, -0.0582275390625, 0.1015625, -0.2003173828125, 0.77978515625,
    0.465087890625, -0.166503906250, 0.089111328125, -0.0517578125, 0.029296875, -0.0291748046875],
  [-0.00830078125, 0.014892578125, -0.026611328125, 0.047607421875, -0.102294921875, 0.97216796875,
    0.1373291015625, -0.0594482421875, 0.033203125, -0.0196533203125, 0.010986328125, 0.001708984375],
];
const TAPS = 12;
/** Phase p of input step n lands at time n + p/4 - 5.875 samples. */
const PHASE_OFFSET = [-6, -6, -5, -5] as const;

/**
 * Linked true-peak envelope: env[i] = max |x| over all channels, sample values and
 * oversampled points attributed to sample i. Length = numFrames.
 */
export function truePeakEnvelope(channels: ReadonlyChannels): Float32Array {
  const N = channels[0]?.length ?? 0;
  const env = new Float32Array(N);
  const pad = new Float32Array(N + 2 * TAPS);
  for (const x of channels) {
    for (let i = 0; i < N; i++) {
      const a = Math.abs(x[i] as number);
      if (a > (env[i] as number)) env[i] = a;
    }
    pad.fill(0);
    pad.set(x, TAPS);
    for (let p = 0; p < 4; p++) {
      const h = PHASES[p] as readonly number[];
      const h0 = h[0]!, h1 = h[1]!, h2 = h[2]!, h3 = h[3]!, h4 = h[4]!, h5 = h[5]!;
      const h6 = h[6]!, h7 = h[7]!, h8 = h[8]!, h9 = h[9]!, h10 = h[10]!, h11 = h[11]!;
      const off = PHASE_OFFSET[p] as number;
      for (let n = 0; n < N + TAPS; n++) {
        const b = n + TAPS;
        const y =
          h0 * pad[b]! + h1 * pad[b - 1]! + h2 * pad[b - 2]! + h3 * pad[b - 3]! +
          h4 * pad[b - 4]! + h5 * pad[b - 5]! + h6 * pad[b - 6]! + h7 * pad[b - 7]! +
          h8 * pad[b - 8]! + h9 * pad[b - 9]! + h10 * pad[b - 10]! + h11 * pad[b - 11]!;
        const idx = n + off;
        if (idx >= 0 && idx < N) {
          const a = y < 0 ? -y : y;
          if (a > env[idx]!) env[idx] = a;
        }
      }
    }
  }
  return env;
}

export const linToDb = (x: number): number => (x > 0 ? 20 * Math.log10(x) : -Infinity);
export const dbToLin = (db: number): number => 10 ** (db / 20);

export function truePeakDb(channels: ReadonlyChannels): number {
  const env = truePeakEnvelope(channels);
  let m = 0;
  for (let i = 0; i < env.length; i++) if (env[i]! > m) m = env[i]!;
  return linToDb(m);
}

export function channelTruePeakDb(x: Float32Array): number {
  return truePeakDb([x]);
}
