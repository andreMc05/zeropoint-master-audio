import type { SourceFormat } from './types';

/**
 * Content-based format detection. We never trust the file extension or MIME type alone:
 * the magic bytes decide, and the extension must agree with them.
 */
export interface SniffResult {
  readonly format: SourceFormat;
  readonly lossless: boolean;
  /** Native sample rate if it can be read from the header (used to decode without resampling). */
  readonly sampleRate: number | null;
}

const ASCII = (b: Uint8Array, off: number, len: number): string => {
  let s = '';
  for (let i = 0; i < len && off + i < b.length; i++) s += String.fromCharCode(b[off + i] ?? 0);
  return s;
};

const EXT_TO_FORMAT: Record<string, SourceFormat> = {
  wav: 'wav', wave: 'wav', bwf: 'wav',
  aif: 'aiff', aiff: 'aiff', aifc: 'aiff',
  flac: 'flac',
  mp3: 'mp3',
  ogg: 'ogg', oga: 'ogg', opus: 'ogg',
  m4a: 'm4a', mp4: 'm4a', aac: 'm4a',
};

export const ACCEPT_ATTR = '.wav,.wave,.bwf,.aif,.aiff,.aifc,.flac,.mp3,.ogg,.oga,.opus,.m4a,.mp4,audio/wav,audio/x-wav,audio/aiff,audio/x-aiff,audio/flac,audio/mpeg,audio/ogg,audio/mp4';

export function extensionOf(fileName: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(fileName);
  return m?.[1]?.toLowerCase() ?? '';
}

export function sniffFormat(bytes: Uint8Array, fileName: string): SniffResult {
  if (bytes.length < 12) throw new Error('File is too small to be audio.');
  const head4 = ASCII(bytes, 0, 4);
  let result: SniffResult | null = null;

  if ((head4 === 'RIFF' || head4 === 'RF64') && ASCII(bytes, 8, 4) === 'WAVE') {
    if (head4 === 'RF64') throw new Error('RF64 (>4 GB WAV) is not supported. Split the file or export it as a standard WAV.');
    result = { format: 'wav', lossless: true, sampleRate: null };
  } else if (head4 === 'FORM' && (ASCII(bytes, 8, 4) === 'AIFF' || ASCII(bytes, 8, 4) === 'AIFC')) {
    result = { format: 'aiff', lossless: true, sampleRate: null };
  } else if (head4 === 'fLaC') {
    result = { format: 'flac', lossless: true, sampleRate: flacSampleRate(bytes) };
  } else if (head4 === 'OggS') {
    result = { format: 'ogg', lossless: false, sampleRate: oggSampleRate(bytes) };
  } else if (ASCII(bytes, 4, 4) === 'ftyp') {
    result = { format: 'm4a', lossless: false, sampleRate: mp4aSampleRate(bytes) };
  } else {
    const mp3Rate = mp3SampleRate(bytes);
    if (mp3Rate !== null) result = { format: 'mp3', lossless: false, sampleRate: mp3Rate };
  }

  if (!result) throw new Error('Unrecognised or unsupported audio format. Use WAV, AIFF, FLAC, MP3, OGG/Opus or M4A/AAC.');

  const ext = extensionOf(fileName);
  const expected = EXT_TO_FORMAT[ext];
  if (!expected) throw new Error(`File extension ".${ext}" is not an accepted audio type.`);
  if (expected !== result.format) {
    throw new Error(`File contents (${result.format.toUpperCase()}) do not match its ".${ext}" extension. The file may be mislabelled or unsafe.`);
  }
  return result;
}

function flacSampleRate(b: Uint8Array): number | null {
  // "fLaC" + metadata block header (4) + STREAMINFO; sample rate = 20 bits at STREAMINFO byte 10.
  if (b.length < 4 + 4 + 18) return null;
  if (((b[4] ?? 0) & 0x7f) !== 0) return null; // first block must be STREAMINFO
  const s = 8;
  const rate = ((b[s + 10] ?? 0) << 12) | ((b[s + 11] ?? 0) << 4) | ((b[s + 12] ?? 0) >> 4);
  return rate > 0 ? rate : null;
}

function oggSampleRate(b: Uint8Array): number | null {
  const limit = Math.min(b.length - 16, 4096);
  for (let i = 0; i < limit; i++) {
    if (ASCII(b, i, 8) === 'OpusHead') return 48_000; // Opus always decodes at 48 kHz
    if (b[i] === 1 && ASCII(b, i + 1, 6) === 'vorbis') {
      const o = i + 12; // packet type(1) + "vorbis"(6) + version(4) + channels(1)
      const v = (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24);
      return v > 0 ? v >>> 0 : null;
    }
  }
  return null;
}

function mp4aSampleRate(b: Uint8Array): number | null {
  for (let i = 0; i < b.length - 32; i++) {
    if (b[i] === 0x6d && b[i + 1] === 0x70 && b[i + 2] === 0x34 && b[i + 3] === 0x61) {
      const rate = ((b[i + 28] ?? 0) << 8) | (b[i + 29] ?? 0);
      if (rate >= 8000 && rate <= 96000) return rate;
    }
  }
  return null;
}

const MP3_RATES: Record<number, readonly number[]> = {
  3: [44100, 48000, 32000], // MPEG-1
  2: [22050, 24000, 16000], // MPEG-2
  0: [11025, 12000, 8000], // MPEG-2.5
};

function mp3SampleRate(b: Uint8Array): number | null {
  let off = 0;
  if (ASCII(b, 0, 3) === 'ID3' && b.length > 10) {
    const size = (((b[6] ?? 0) & 0x7f) << 21) | (((b[7] ?? 0) & 0x7f) << 14) | (((b[8] ?? 0) & 0x7f) << 7) | ((b[9] ?? 0) & 0x7f);
    off = 10 + size;
  }
  const limit = Math.min(b.length - 4, off + 65536);
  for (let i = off; i < limit; i++) {
    if (b[i] === 0xff && ((b[i + 1] ?? 0) & 0xe0) === 0xe0) {
      const version = ((b[i + 1] ?? 0) >> 3) & 0x03;
      const layer = ((b[i + 1] ?? 0) >> 1) & 0x03;
      const srIdx = ((b[i + 2] ?? 0) >> 2) & 0x03;
      const bitrateIdx = ((b[i + 2] ?? 0) >> 4) & 0x0f;
      if (version === 1 || layer === 0 || srIdx === 3 || bitrateIdx === 0x0f) continue;
      const rate = MP3_RATES[version]?.[srIdx];
      if (rate) return rate;
    }
  }
  return null;
}
