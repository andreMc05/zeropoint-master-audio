/**
 * Core data types for the ZeroPoint audio engine.
 *
 * INVARIANT (non-destructive): a `PcmAudio` handed to any engine function is treated as
 * read-only. Every processing step allocates new Float32Arrays. See tests/nondestructive.test.ts.
 */

export type ReadonlyChannels = readonly Float32Array[];

export interface PcmAudio {
  readonly sampleRate: number;
  /** One Float32Array per channel, nominal range [-1, 1]. Engine supports 1 or 2 channels. */
  readonly channels: ReadonlyChannels;
}

export type SourceFormat = 'wav' | 'aiff' | 'flac' | 'mp3' | 'ogg' | 'm4a';

export interface SourceInfo {
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly format: SourceFormat;
  readonly lossless: boolean;
  /** Bit depth of the source, when the container declares it. */
  readonly bitDepth: number | null;
  readonly floatingPoint: boolean;
  readonly sampleRate: number;
  readonly numChannels: number;
  readonly numFrames: number;
  readonly durationSec: number;
  /** SHA-256 hex digest of the original file bytes (chain of custody). */
  readonly sha256: string;
  readonly warnings: readonly string[];
}

export interface ChannelStats {
  readonly samplePeakDb: number;
  readonly truePeakDb: number;
  readonly rmsDb: number;
  /** Mean sample value (DC offset), linear. */
  readonly dcOffset: number;
  /** Number of clip events (runs of >= 3 consecutive samples at |x| >= 0.9999). */
  readonly clipEvents: number;
  /** BS.1770 gated loudness of this channel alone, LUFS. */
  readonly loudnessLufs: number;
}

export interface LoudnessStats {
  /** Integrated (gated) loudness, LUFS. -Infinity for silence. */
  readonly integratedLufs: number;
  readonly momentaryMaxLufs: number;
  readonly shortTermMaxLufs: number;
  /** EBU Tech 3342 loudness range, LU. */
  readonly loudnessRangeLu: number;
}

export interface Analysis extends LoudnessStats {
  readonly sampleRate: number;
  readonly numChannels: number;
  readonly durationSec: number;
  readonly channels: readonly ChannelStats[];
  readonly samplePeakDb: number;
  readonly truePeakDb: number;
  /** Left loudness minus right loudness, LU. 0 for mono. Positive = left is louder. */
  readonly balanceLu: number;
  /** Pearson correlation between L and R (-1..1). 1 for mono. */
  readonly correlation: number;
  readonly totalClipEvents: number;
}

export type ChannelMode = 'stereo' | 'swap' | 'left-to-both' | 'right-to-both' | 'mono-sum';
export type BalanceMode = 'auto' | 'manual' | 'off';
export type PresetId = 'streaming' | 'apple' | 'radio' | 'podcast' | 'ebu-r128' | 'atsc-a85' | 'custom' | 'off';

export interface EditParams {
  readonly version: 1;
  readonly dcRemoval: boolean;
  readonly channelMode: ChannelMode;
  readonly invertRightPolarity: boolean;
  readonly balanceMode: BalanceMode;
  /** Manual balance trim in dB. Positive moves the image to the right (R up, L down, each by half). */
  readonly manualBalanceDb: number;
  readonly preset: PresetId;
  readonly targetLufs: number;
  readonly truePeakCeilingDb: number;
  readonly limiterEnabled: boolean;
  readonly limiterReleaseMs: number;
  readonly fadeInMs: number;
  readonly fadeOutMs: number;
}

export type BitDepth = 16 | 24 | 32;
export type ExportSampleRate = 'source' | 44100 | 48000 | 88200 | 96000;

export interface ExportOptions {
  readonly bitDepth: BitDepth;
  readonly dither: boolean;
  readonly sampleRate: ExportSampleRate;
  readonly writeBroadcastWave: boolean;
  readonly title: string;
  readonly artist: string;
}

export interface StageReport {
  readonly dcRemoved: readonly number[];
  readonly balanceCorrectionDb: number;
  readonly channelGainsDb: readonly number[];
  readonly normalizationGainDb: number;
  readonly limiterMaxReductionDb: number;
  /** Percentage of samples where the limiter reduced gain by more than 0.1 dB. */
  readonly limiterActivePercent: number;
  readonly loudnessIterations: number;
  readonly resampledFrom: number | null;
  readonly warnings: readonly string[];
}

export interface RenderResult {
  readonly audio: PcmAudio;
  readonly stages: StageReport;
}

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface QcCheck {
  readonly id: string;
  readonly label: string;
  readonly status: CheckStatus;
  readonly detail: string;
}

export interface QcReport {
  readonly generatedAt: string;
  readonly software: string;
  readonly source: SourceInfo;
  readonly params: EditParams;
  readonly exportOptions: ExportOptions;
  readonly before: Analysis;
  readonly after: Analysis;
  readonly stages: StageReport;
  readonly checks: readonly QcCheck[];
  readonly outputFileName: string;
  readonly outputSha256: string;
  readonly outputBytes: number;
}
