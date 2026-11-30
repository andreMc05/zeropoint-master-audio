/**
 * Mastering-grade sample-rate conversion: exact rational polyphase, Kaiser-windowed sinc.
 *  - Stopband attenuation >= 100 dB.
 *  - Transition band = 4.5 % of the lower rate, placed below the lower Nyquist
 *    (e.g. 44.1 kHz output: flat to ~20 kHz, fully attenuated by 22.05 kHz) — no aliasing.
 *  - Each phase is normalised to unity DC gain.
 * Only used at export when the user picks a different delivery rate. Preview uses the source rate.
 */
const STOPBAND_DB = 100;
const MAX_PHASES = 8192;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

function besselI0(x: number): number {
  let sum = 1, term = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 64; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

export interface Resampler {
  readonly up: number;
  readonly down: number;
  readonly halfTaps: number;
  readonly table: Float64Array; // [phase][tap]
}

export function designResampler(fsIn: number, fsOut: number): Resampler {
  const g = gcd(fsIn, fsOut);
  const up = fsOut / g;
  const down = fsIn / g;
  if (!Number.isInteger(up) || !Number.isInteger(down) || up > MAX_PHASES) {
    throw new Error(`Sample-rate conversion ${fsIn} → ${fsOut} Hz is not supported.`);
  }
  const minFs = Math.min(fsIn, fsOut);
  const tw = 0.045 * minFs; // Hz
  const fc = (minFs / 2 - tw / 2) / fsIn; // cycles per input sample
  const nTaps = Math.ceil((STOPBAND_DB - 7.95) / (14.36 * (tw / fsIn)));
  const halfTaps = Math.ceil(nTaps / 2);
  const beta = 0.1102 * (STOPBAND_DB - 8.7);
  const i0b = besselI0(beta);
  const width = 2 * halfTaps;
  const table = new Float64Array(up * width);
  for (let p = 0; p < up; p++) {
    const frac = p / up;
    let sum = 0;
    for (let j = 0; j < width; j++) {
      const k = j - halfTaps + 1; // taps k = -halfTaps+1 .. halfTaps
      const t = k - frac;
      const x = t / halfTaps;
      const w = Math.abs(x) <= 1 ? besselI0(beta * Math.sqrt(1 - x * x)) / i0b : 0;
      const arg = 2 * fc * t;
      const sinc = arg === 0 ? 1 : Math.sin(Math.PI * arg) / (Math.PI * arg);
      const v = 2 * fc * sinc * w;
      table[p * width + j] = v;
      sum += v;
    }
    for (let j = 0; j < width; j++) table[p * width + j]! /= sum;
  }
  return { up, down, halfTaps, table };
}

export function resampleChannel(x: Float32Array, r: Resampler): Float32Array {
  const { up, down, halfTaps, table } = r;
  const width = 2 * halfTaps;
  const outLen = Math.floor((x.length * up) / down);
  const pad = new Float32Array(x.length + 2 * width);
  pad.set(x, width);
  const y = new Float32Array(outLen);
  for (let m = 0; m < outLen; m++) {
    const pos = m * down;
    const n0 = Math.floor(pos / up);
    const phase = pos - n0 * up;
    const base = phase * width;
    const start = n0 - halfTaps + 1 + width; // index into pad
    let acc = 0;
    for (let j = 0; j < width; j++) acc += table[base + j]! * pad[start + j]!;
    y[m] = acc;
  }
  return y;
}
