import type { EditParams, ExportOptions, PresetId } from './types';

export const APP_NAME = 'ZeroPoint Audio';
export const APP_VERSION = '1.0.0';

/** Hard input limits (defence against memory exhaustion / malformed files). */
export const LIMITS = {
  maxFileBytes: 1024 * 1024 * 1024, // 1 GiB
  /** 15 minutes of 48 kHz stereo-equivalent samples (~345 MB as float32 per copy). */
  maxTotalSamples: 48_000 * 2 * 60 * 15,
  maxChannels: 2,
  minSampleRate: 8_000,
  maxSampleRate: 192_000,
  maxMetadataChars: 120,
  /** RIFF size fields are 32-bit. */
  maxWavBytes: 0xffff_fff0,
} as const;

export interface LoudnessPreset {
  readonly id: PresetId;
  readonly label: string;
  readonly targetLufs: number;
  readonly truePeakCeilingDb: number;
  readonly description: string;
}

/**
 * Delivery targets. Platform specs change — verify against the platform's current
 * published spec before a critical delivery (see docs/AUDIO-QUALITY.md).
 */
export const PRESETS: readonly LoudnessPreset[] = [
  {
    id: 'radio',
    label: 'Radio-ready master (loud)',
    targetLufs: -10,
    truePeakCeilingDb: -1,
    description: 'Competitive commercial master for radio and DJ play. Station processing will re-limit, so headroom to -1 dBTP prevents codec and processor overs.',
  },
  {
    id: 'streaming',
    label: 'Streaming (Spotify / YouTube / Tidal)',
    targetLufs: -14,
    truePeakCeilingDb: -1,
    description: 'Matches the common streaming playback reference so the platform applies little or no turn-down.',
  },
  {
    id: 'apple',
    label: 'Apple Music (Sound Check)',
    targetLufs: -16,
    truePeakCeilingDb: -1,
    description: 'Apple Music normalisation reference.',
  },
  {
    id: 'podcast',
    label: 'Podcast / spoken word',
    targetLufs: -16,
    truePeakCeilingDb: -1,
    description: 'Common podcast delivery target for stereo programmes.',
  },
  {
    id: 'ebu-r128',
    label: 'Broadcast EBU R128 (EU TV/radio)',
    targetLufs: -23,
    truePeakCeilingDb: -1,
    description: 'EBU R128 programme loudness: -23 LUFS ±0.5 LU, max true peak -1 dBTP.',
  },
  {
    id: 'atsc-a85',
    label: 'Broadcast ATSC A/85 (US TV)',
    targetLufs: -24,
    truePeakCeilingDb: -2,
    description: 'ATSC A/85 (CALM Act) target: -24 LKFS ±2 dB, max true peak -2 dBTP.',
  },
  {
    id: 'custom',
    label: 'Custom target',
    targetLufs: -14,
    truePeakCeilingDb: -1,
    description: 'Choose your own integrated loudness and true-peak ceiling.',
  },
  {
    id: 'off',
    label: 'No loudness change (balance & cleanup only)',
    targetLufs: 0,
    truePeakCeilingDb: -1,
    description: 'Leaves overall level alone. The optional safety limiter still enforces the true-peak ceiling.',
  },
];

export function presetById(id: PresetId): LoudnessPreset {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown preset: ${id}`);
  return p;
}

export const RANGES = {
  targetLufs: { min: -36, max: -6, step: 0.5 },
  truePeakCeilingDb: { min: -6, max: -0.1, step: 0.1 },
  manualBalanceDb: { min: -12, max: 12, step: 0.1 },
  limiterReleaseMs: { min: 10, max: 500, step: 5 },
  fadeMs: { min: 0, max: 10_000, step: 10 },
} as const;

/** Above this measured L/R difference, auto-balance refuses and suggests a channel fix instead. */
export const MAX_AUTO_BALANCE_DB = 12;
/** Differences smaller than this are treated as already centred. */
export const BALANCE_DEADBAND_DB = 0.05;
export const LOUDNESS_TOLERANCE_LU = 0.1;
/** Gain reduction above this is flagged in QC as likely audible. */
export const LIMITER_WARN_DB = 6;

export const DEFAULT_PARAMS: EditParams = Object.freeze({
  version: 1,
  dcRemoval: true,
  channelMode: 'stereo',
  invertRightPolarity: false,
  balanceMode: 'auto',
  manualBalanceDb: 0,
  preset: 'streaming',
  targetLufs: -14,
  truePeakCeilingDb: -1,
  limiterEnabled: true,
  limiterReleaseMs: 100,
  fadeInMs: 0,
  fadeOutMs: 0,
});

export const DEFAULT_EXPORT: ExportOptions = Object.freeze({
  bitDepth: 24,
  dither: true,
  sampleRate: 'source',
  writeBroadcastWave: true,
  title: '',
  artist: '',
});
