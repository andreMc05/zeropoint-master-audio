/**
 * Bit-exact native decoders for WAV (incl. BWF / WAVE_FORMAT_EXTENSIBLE) and AIFF/AIFC.
 * Every read is bounds-checked: malformed or hostile files throw, they never read out of range.
 * Lossless sources are decoded here (not by the browser) so the native sample rate and every
 * sample value are preserved exactly.
 */
import { LIMITS } from './constants';

export interface DecodedPcm {
  readonly sampleRate: number;
  readonly channels: Float32Array[];
  readonly bitDepth: number;
  readonly floatingPoint: boolean;
  readonly warnings: string[];
}

class Reader {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  ensure(off: number, len: number): void {
    if (off < 0 || len < 0 || off + len > this.bytes.length) throw new Error('Corrupt file: unexpected end of data.');
  }
  ascii(off: number, len: number): string {
    this.ensure(off, len);
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(this.bytes[off + i] ?? 0);
    return s;
  }
  u16(off: number, le: boolean): number { this.ensure(off, 2); return this.view.getUint16(off, le); }
  u32(off: number, le: boolean): number { this.ensure(off, 4); return this.view.getUint32(off, le); }
  i16(off: number, le: boolean): number { this.ensure(off, 2); return this.view.getInt16(off, le); }
}

function validateShape(numChannels: number, sampleRate: number, numFrames: number): void {
  if (numChannels < 1) throw new Error('File declares zero channels.');
  if (numChannels > LIMITS.maxChannels) {
    throw new Error(`${numChannels}-channel audio is not supported. ZeroPoint handles mono and stereo masters.`);
  }
  if (!Number.isFinite(sampleRate) || sampleRate < LIMITS.minSampleRate || sampleRate > LIMITS.maxSampleRate) {
    throw new Error(`Unsupported sample rate: ${sampleRate} Hz.`);
  }
  if (numFrames < 1) throw new Error('File contains no audio samples.');
  if (numFrames * numChannels > LIMITS.maxTotalSamples) {
    throw new Error('Audio is too long for in-browser processing (limit ≈ 15 minutes of 48 kHz stereo).');
  }
}

/** Deinterleave integer/float PCM into Float32 channels. */
function deinterleave(
  r: Reader, dataOff: number, numFrames: number, numChannels: number,
  bits: number, isFloat: boolean, le: boolean,
): Float32Array[] {
  const bps = bits / 8;
  r.ensure(dataOff, numFrames * numChannels * bps);
  const ch = Array.from({ length: numChannels }, () => new Float32Array(numFrames));
  const v = r.view;
  const b = r.bytes;
  let o = dataOff;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      let s: number;
      if (isFloat) {
        s = bits === 32 ? v.getFloat32(o, le) : v.getFloat64(o, le);
        if (!Number.isFinite(s)) s = 0;
      } else if (bits === 8) {
        s = ((b[o] ?? 128) - 128) / 128; // 8-bit WAV is unsigned
      } else if (bits === 16) {
        s = v.getInt16(o, le) / 32768;
      } else if (bits === 24) {
        const b0 = b[o] ?? 0, b1 = b[o + 1] ?? 0, b2 = b[o + 2] ?? 0;
        let x = le ? b0 | (b1 << 8) | (b2 << 16) : b2 | (b1 << 8) | (b0 << 16);
        if (x & 0x800000) x -= 0x1000000;
        s = x / 8388608;
      } else {
        s = v.getInt32(o, le) / 2147483648;
      }
      (ch[c] as Float32Array)[i] = s;
      o += bps;
    }
  }
  return ch;
}

export function decodeWav(bytes: Uint8Array): DecodedPcm {
  const r = new Reader(bytes);
  if (r.ascii(0, 4) !== 'RIFF' || r.ascii(8, 4) !== 'WAVE') throw new Error('Not a RIFF/WAVE file.');
  const warnings: string[] = [];
  let off = 12;
  let fmt: { tag: number; channels: number; rate: number; blockAlign: number; bits: number } | null = null;
  let dataOff = -1;
  let dataLen = 0;
  let guard = 0;

  while (off + 8 <= bytes.length && guard++ < 10_000) {
    const id = r.ascii(off, 4);
    let size = r.u32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      if (size < 16) throw new Error('Corrupt WAV: fmt chunk too small.');
      let tag = r.u16(body, true);
      const channels = r.u16(body + 2, true);
      const rate = r.u32(body + 4, true);
      const blockAlign = r.u16(body + 12, true);
      const bits = r.u16(body + 14, true);
      if (tag === 0xfffe) {
        if (size < 40) throw new Error('Corrupt WAV: extensible fmt chunk too small.');
        tag = r.u16(body + 24, true); // first two bytes of SubFormat GUID
      }
      fmt = { tag, channels, rate, blockAlign, bits };
    } else if (id === 'data') {
      dataOff = body;
      const remaining = bytes.length - body;
      if (size > remaining) {
        warnings.push('WAV data chunk length exceeds the file size (file may be truncated); reading the available audio.');
        size = remaining;
      }
      dataLen = size;
      if (fmt) break;
    }
    off = body + size + (size & 1); // chunks are word-aligned
  }

  if (!fmt) throw new Error('Corrupt WAV: missing fmt chunk.');
  if (dataOff < 0) throw new Error('Corrupt WAV: missing data chunk.');
  const { tag, channels, rate, bits } = fmt;
  const isFloat = tag === 3;
  if (tag !== 1 && tag !== 3) throw new Error(`Unsupported WAV encoding (format tag ${tag}). Use PCM or IEEE-float WAV.`);
  if (isFloat ? bits !== 32 && bits !== 64 : ![8, 16, 24, 32].includes(bits)) {
    throw new Error(`Unsupported WAV bit depth: ${bits}.`);
  }
  const frameBytes = (bits / 8) * channels;
  if (frameBytes === 0) throw new Error('Corrupt WAV: invalid block alignment.');
  const numFrames = Math.floor(dataLen / frameBytes);
  validateShape(channels, rate, numFrames);
  return {
    sampleRate: rate,
    channels: deinterleave(r, dataOff, numFrames, channels, bits, isFloat, true),
    bitDepth: bits,
    floatingPoint: isFloat,
    warnings,
  };
}

/** IEEE 754 80-bit extended → number (AIFF sample rate field). */
function readExtended(r: Reader, off: number): number {
  r.ensure(off, 10);
  const exp = r.u16(off, false) & 0x7fff;
  const hi = r.u32(off + 2, false);
  const lo = r.u32(off + 6, false);
  if (exp === 0 && hi === 0 && lo === 0) return 0;
  return (hi * 2 ** 32 + lo) * 2 ** (exp - 16383 - 63);
}

export function decodeAiff(bytes: Uint8Array): DecodedPcm {
  const r = new Reader(bytes);
  const form = r.ascii(8, 4);
  if (r.ascii(0, 4) !== 'FORM' || (form !== 'AIFF' && form !== 'AIFC')) throw new Error('Not an AIFF file.');
  const isAifc = form === 'AIFC';
  const warnings: string[] = [];
  let off = 12;
  let comm: { channels: number; frames: number; bits: number; rate: number; comp: string } | null = null;
  let ssndOff = -1;
  let ssndLen = 0;
  let guard = 0;

  while (off + 8 <= bytes.length && guard++ < 10_000) {
    const id = r.ascii(off, 4);
    let size = r.u32(off + 4, false);
    const body = off + 8;
    if (id === 'COMM') {
      comm = {
        channels: r.i16(body, false),
        frames: r.u32(body + 2, false),
        bits: r.i16(body + 6, false),
        rate: readExtended(r, body + 8),
        comp: isAifc && size >= 22 ? r.ascii(body + 18, 4) : 'NONE',
      };
    } else if (id === 'SSND') {
      const dataOffset = r.u32(body, false);
      ssndOff = body + 8 + dataOffset;
      const remaining = bytes.length - body;
      if (size > remaining) { warnings.push('AIFF sound chunk is truncated; reading the available audio.'); size = remaining; }
      ssndLen = Math.max(0, size - 8 - dataOffset);
    }
    off = body + size + (size & 1);
  }

  if (!comm) throw new Error('Corrupt AIFF: missing COMM chunk.');
  if (ssndOff < 0) throw new Error('Corrupt AIFF: missing SSND chunk.');
  const comp = comm.comp;
  let le = false;
  let isFloat = false;
  let bits = comm.bits;
  if (comp === 'sowt') le = true;
  else if (comp === 'fl32' || comp === 'FL32') { isFloat = true; bits = 32; }
  else if (comp === 'fl64' || comp === 'FL64') { isFloat = true; bits = 64; }
  else if (comp !== 'NONE' && comp !== 'twos') throw new Error(`Unsupported AIFF-C compression "${comp}".`);
  if (!isFloat && ![8, 16, 24, 32].includes(bits)) throw new Error(`Unsupported AIFF bit depth: ${bits}.`);

  const rate = Math.round(comm.rate);
  const frameBytes = (bits / 8) * comm.channels;
  const numFrames = Math.min(comm.frames, Math.floor(ssndLen / Math.max(1, frameBytes)));
  validateShape(comm.channels, rate, numFrames);

  let channels: Float32Array[];
  if (!isFloat && bits === 8) {
    // AIFF 8-bit is signed (unlike WAV).
    r.ensure(ssndOff, numFrames * comm.channels);
    channels = Array.from({ length: comm.channels }, () => new Float32Array(numFrames));
    for (let i = 0; i < numFrames; i++) {
      for (let c = 0; c < comm.channels; c++) {
        (channels[c] as Float32Array)[i] = r.view.getInt8(ssndOff + i * comm.channels + c) / 128;
      }
    }
  } else {
    channels = deinterleave(r, ssndOff, numFrames, comm.channels, bits, isFloat, le);
  }
  return { sampleRate: rate, channels, bitDepth: bits, floatingPoint: isFloat, warnings };
}

/** Shared validation for audio decoded by the browser (compressed formats). */
export function validateDecodedShape(numChannels: number, sampleRate: number, numFrames: number): void {
  validateShape(numChannels, sampleRate, numFrames);
}
