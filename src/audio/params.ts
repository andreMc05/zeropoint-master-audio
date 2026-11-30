/**
 * Strict validation for parameters crossing a trust boundary (UI → worker, imported state).
 * Unknown keys are dropped, enums are whitelisted, numbers are clamped and NaN rejected.
 */
import { DEFAULT_EXPORT, DEFAULT_PARAMS, PRESETS, RANGES } from './constants';
import type {
  BalanceMode, BitDepth, ChannelMode, EditParams, ExportOptions, ExportSampleRate, PresetId,
} from './types';
import { sanitizeText } from './wavEncode';

const CHANNEL_MODES: readonly ChannelMode[] = ['stereo', 'swap', 'left-to-both', 'right-to-both', 'mono-sum'];
const BALANCE_MODES: readonly BalanceMode[] = ['auto', 'manual', 'off'];
const PRESET_IDS: readonly PresetId[] = PRESETS.map((p) => p.id);
const BIT_DEPTHS: readonly BitDepth[] = [16, 24, 32];
const RATES: readonly ExportSampleRate[] = ['source', 44100, 48000, 88200, 96000];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const num = (v: unknown, r: { min: number; max: number }, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : fallback;

export function sanitizeParams(input: unknown): EditParams {
  const p = isObj(input) ? input : {};
  const d = DEFAULT_PARAMS;
  return {
    version: 1,
    dcRemoval: bool(p.dcRemoval, d.dcRemoval),
    channelMode: oneOf(p.channelMode, CHANNEL_MODES, d.channelMode),
    invertRightPolarity: bool(p.invertRightPolarity, d.invertRightPolarity),
    balanceMode: oneOf(p.balanceMode, BALANCE_MODES, d.balanceMode),
    manualBalanceDb: num(p.manualBalanceDb, RANGES.manualBalanceDb, d.manualBalanceDb),
    preset: oneOf(p.preset, PRESET_IDS, d.preset),
    targetLufs: num(p.targetLufs, RANGES.targetLufs, d.targetLufs),
    truePeakCeilingDb: num(p.truePeakCeilingDb, RANGES.truePeakCeilingDb, d.truePeakCeilingDb),
    limiterEnabled: bool(p.limiterEnabled, d.limiterEnabled),
    limiterReleaseMs: num(p.limiterReleaseMs, RANGES.limiterReleaseMs, d.limiterReleaseMs),
    fadeInMs: num(p.fadeInMs, RANGES.fadeMs, d.fadeInMs),
    fadeOutMs: num(p.fadeOutMs, RANGES.fadeMs, d.fadeOutMs),
  };
}

export function sanitizeExport(input: unknown): ExportOptions {
  const p = isObj(input) ? input : {};
  const d = DEFAULT_EXPORT;
  return {
    bitDepth: oneOf(p.bitDepth, BIT_DEPTHS, d.bitDepth),
    dither: bool(p.dither, d.dither),
    sampleRate: oneOf(p.sampleRate, RATES, d.sampleRate),
    writeBroadcastWave: bool(p.writeBroadcastWave, d.writeBroadcastWave),
    title: typeof p.title === 'string' ? sanitizeText(p.title) : '',
    artist: typeof p.artist === 'string' ? sanitizeText(p.artist) : '',
  };
}

/** Safe download name: keeps letters, digits, space, dash, underscore, dot; no path parts. */
export function safeBaseName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'audio';
  const stem = base.replace(/\.[^.]*$/, '');
  const clean = stem.normalize('NFKD').replace(/[^\w\- .]/g, '').replace(/\s+/g, '_').replace(/^\.+/, '').slice(0, 80);
  return clean || 'audio';
}
