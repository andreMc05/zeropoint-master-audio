/**
 * WAV / Broadcast Wave (BWF, EBU Tech 3285 v2) encoder.
 *  - 16 / 24-bit integer PCM, or 32-bit IEEE float.
 *  - Optional TPDF dither (±1 LSB triangular) when reducing to integer, seeded so renders are reproducible.
 *  - WAVE_FORMAT_EXTENSIBLE for > 16-bit integer (with channel mask), PCM for 16-bit, IEEE float + fact for 32f.
 *  - BWF `bext` chunk with EBU R128 loudness fields + coding history, and a LIST/INFO chunk.
 */
import { APP_NAME, APP_VERSION, LIMITS } from './constants';
import type { BitDepth, PcmAudio } from './types';

export interface WavMetadata {
  readonly title?: string;
  readonly artist?: string;
  readonly comment?: string;
  readonly bext?: {
    readonly description: string;
    readonly originationDate: Date;
    readonly codingHistory: string;
    readonly integratedLufs: number;
    readonly loudnessRangeLu: number;
    readonly truePeakDb: number;
    readonly momentaryMaxLufs: number;
    readonly shortTermMaxLufs: number;
  };
}

export interface EncodeOptions {
  readonly bitDepth: BitDepth;
  readonly dither: boolean;
  readonly seed?: number;
  readonly metadata?: WavMetadata;
}

/** Strip control characters and non-printable code points; cap the length. */
export function sanitizeText(s: string, max: number = LIMITS.maxMetadataChars): string {
  // eslint-disable-next-line no-control-regex
  return s.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '').trim().slice(0, max);
}

/** ASCII-only (bext fields are ASCII per spec). */
const toAscii = (s: string): string => s.replace(/[^\x20-\x7e]/g, '?');

/** xorshift32 PRNG → uniform [0,1). Deterministic for a given seed. */
function rng(seed: number): () => number {
  let x = seed >>> 0 || 0x9e3779b9;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}

class Writer {
  readonly buf: ArrayBuffer;
  readonly view: DataView;
  readonly u8: Uint8Array;
  off = 0;
  constructor(size: number) {
    this.buf = new ArrayBuffer(size);
    this.view = new DataView(this.buf);
    this.u8 = new Uint8Array(this.buf);
  }
  ascii(s: string, fixedLen?: number): void {
    const len = fixedLen ?? s.length;
    for (let i = 0; i < len; i++) this.u8[this.off + i] = i < s.length ? s.charCodeAt(i) & 0x7f : 0;
    this.off += len;
  }
  bytes(b: Uint8Array): void { this.u8.set(b, this.off); this.off += b.length; }
  u16(v: number): void { this.view.setUint16(this.off, v, true); this.off += 2; }
  i16(v: number): void { this.view.setInt16(this.off, v, true); this.off += 2; }
  u32(v: number): void { this.view.setUint32(this.off, v >>> 0, true); this.off += 4; }
  pad(n: number): void { this.off += n; }
}

const loud100 = (v: number): number => {
  // BWF loudness fields are int16 × 100; 0x7FFF = "not set".
  if (!Number.isFinite(v)) return 0x7fff;
  return Math.max(-32767, Math.min(32766, Math.round(v * 100)));
};

function buildBext(meta: NonNullable<WavMetadata['bext']>): Uint8Array {
  const history = meta.codingHistory.split(/\r?\n/).map(toAscii).join('\r\n') + '\r\n';
  const size = 602 + history.length;
  const w = new Writer(size);
  const d = meta.originationDate;
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  w.ascii(toAscii(meta.description), 256);
  w.ascii(toAscii(`${APP_NAME} ${APP_VERSION}`), 32); // Originator
  w.ascii(toAscii(`ZP${d.getTime().toString(36).toUpperCase()}`), 32); // OriginatorReference
  w.ascii(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, 10);
  w.ascii(`${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`, 8);
  w.u32(0); w.u32(0); // TimeReference low/high
  w.u16(2); // Version 2 (loudness fields)
  w.pad(64); // UMID (unused)
  w.i16(loud100(meta.integratedLufs));
  w.i16(loud100(meta.loudnessRangeLu));
  w.i16(loud100(meta.truePeakDb));
  w.i16(loud100(meta.momentaryMaxLufs));
  w.i16(loud100(meta.shortTermMaxLufs));
  w.pad(180); // reserved
  w.ascii(history);
  return w.u8;
}

function buildInfo(meta: WavMetadata): Uint8Array | null {
  const enc = new TextEncoder();
  const entries: [string, Uint8Array][] = [];
  const add = (id: string, v: string | undefined) => {
    const s = v ? sanitizeText(v) : '';
    if (s) entries.push([id, enc.encode(s + '\0')]);
  };
  add('INAM', meta.title);
  add('IART', meta.artist);
  add('ICMT', meta.comment);
  add('ISFT', `${APP_NAME} ${APP_VERSION}`);
  if (entries.length === 0) return null;
  const body = entries.reduce((a, [, v]) => a + 8 + v.length + (v.length & 1), 4);
  const w = new Writer(body);
  w.ascii('INFO');
  for (const [id, v] of entries) {
    w.ascii(id); w.u32(v.length); w.bytes(v); if (v.length & 1) w.pad(1);
  }
  return w.u8;
}

export function encodeWav(audio: PcmAudio, opts: EncodeOptions): ArrayBuffer {
  const { channels, sampleRate } = audio;
  const nch = channels.length;
  const n = channels[0]?.length ?? 0;
  const bits = opts.bitDepth;
  const isFloat = bits === 32;
  const bps = bits / 8;
  const dataBytes = n * nch * bps;
  const extensible = !isFloat && bits > 16;

  const bext = opts.metadata?.bext ? buildBext(opts.metadata.bext) : null;
  const info = opts.metadata ? buildInfo(opts.metadata) : null;
  const fmtSize = extensible ? 40 : isFloat ? 18 : 16;
  const chunk = (len: number): number => 8 + len + (len & 1);
  const total = 12 + (bext ? chunk(bext.length) : 0) + chunk(fmtSize) + (isFloat ? chunk(4) : 0) +
    (info ? chunk(info.length) : 0) + chunk(dataBytes);
  if (total > LIMITS.maxWavBytes) throw new Error('Output would exceed the 4 GB WAV limit. Shorten the audio or use a lower bit depth.');

  const w = new Writer(total);
  w.ascii('RIFF'); w.u32(total - 8); w.ascii('WAVE');

  if (bext) { w.ascii('bext'); w.u32(bext.length); w.bytes(bext); if (bext.length & 1) w.pad(1); }

  w.ascii('fmt '); w.u32(fmtSize);
  w.u16(extensible ? 0xfffe : isFloat ? 3 : 1);
  w.u16(nch); w.u32(sampleRate); w.u32(sampleRate * nch * bps); w.u16(nch * bps); w.u16(bits);
  if (extensible) {
    w.u16(22); w.u16(bits); w.u32(nch === 1 ? 0x4 : 0x3);
    // KSDATAFORMAT_SUBTYPE_PCM {00000001-0000-0010-8000-00aa00389b71}
    w.bytes(new Uint8Array([1, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71]));
  } else if (isFloat) {
    w.u16(0);
  }
  if (isFloat) { w.ascii('fact'); w.u32(4); w.u32(n); }
  if (info) { w.ascii('LIST'); w.u32(info.length); w.bytes(info); if (info.length & 1) w.pad(1); }

  w.ascii('data'); w.u32(dataBytes);
  const v = w.view;
  let o = w.off;
  if (isFloat) {
    for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) { v.setFloat32(o, channels[c]![i]!, true); o += 4; }
  } else {
    const full = bits === 16 ? 32768 : 8388608;
    const max = full - 1, min = -full;
    const rand = rng(opts.seed ?? 0x5eed);
    const dither = opts.dither;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nch; c++) {
        let s = channels[c]![i]! * full;
        if (dither) s += rand() - rand(); // TPDF, ±1 LSB peak
        let q = Math.round(s);
        if (q > max) q = max; else if (q < min) q = min;
        if (bits === 16) { v.setInt16(o, q, true); o += 2; }
        else { v.setUint8(o, q & 0xff); v.setUint8(o + 1, (q >> 8) & 0xff); v.setUint8(o + 2, (q >> 16) & 0xff); o += 3; }
      }
    }
  }
  return w.buf;
}
