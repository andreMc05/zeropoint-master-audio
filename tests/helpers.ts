import { createHash } from 'node:crypto';

export function sine(freq: number, fs: number, seconds: number, ampDb: number, phase = 0): Float32Array {
  const n = Math.round(fs * seconds);
  const a = 10 ** (ampDb / 20);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = a * Math.sin((2 * Math.PI * freq * i) / fs + phase);
  return x;
}

/** Deterministic "music-like" signal: band-limited noise plus tones with a slow envelope. */
export function programme(fs: number, seconds: number, seed = 1): Float32Array {
  const n = Math.round(fs * seconds);
  const x = new Float32Array(n);
  let s = seed >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 - 0.5; };
  let lp = 0;
  for (let i = 0; i < n; i++) {
    lp = lp * 0.9 + rnd() * 0.1;
    const env = 0.5 + 0.5 * Math.sin((2 * Math.PI * 0.25 * i) / fs);
    const kick = (i % Math.round(fs / 2)) < fs * 0.03 ? Math.sin((2 * Math.PI * 60 * i) / fs) * 0.6 : 0;
    x[i] = 0.25 * env * (lp * 4 + 0.3 * Math.sin((2 * Math.PI * 220 * i) / fs) + 0.2 * Math.sin((2 * Math.PI * 3300 * i) / fs)) + kick;
  }
  return x;
}

export function scale(x: Float32Array, db: number): Float32Array {
  const g = 10 ** (db / 20);
  return x.map((v) => v * g);
}

export function hashChannels(ch: readonly Float32Array[]): string {
  const h = createHash('sha256');
  for (const c of ch) h.update(Buffer.from(c.buffer, c.byteOffset, c.byteLength));
  return h.digest('hex');
}
