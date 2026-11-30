/**
 * The non-destructive render pipeline.
 *
 *   source (read-only)
 *     → DC offset removal
 *     → channel fix (swap / fold / mono-sum) + optional right-channel polarity flip
 *     → zero balance (BS.1770 per-channel loudness matched, ±half the difference to each side)
 *     → [export only] sample-rate conversion
 *     → loudness normalisation (iterative "loudness lock")
 *     → true-peak look-ahead limiter (verified, tightened if needed)
 *     → fades
 *   = new PcmAudio (source untouched)
 *
 * Same input + same params ⇒ bit-identical output (no randomness here; dither is seeded).
 */
import {
  BALANCE_DEADBAND_DB, LIMITER_WARN_DB, LOUDNESS_TOLERANCE_LU, MAX_AUTO_BALANCE_DB,
} from './constants';
import { truePeakLimit } from './limiter';
import { integratedLoudness, perChannelLoudness } from './loudness';
import { designResampler, resampleChannel } from './resample';
import { dbToLin, linToDb, truePeakDb } from './truePeak';
import type { EditParams, PcmAudio, RenderResult } from './types';

export type ProgressFn = (fraction: number, label: string) => void;

export interface RenderOptions {
  readonly targetSampleRate?: number;
  readonly onProgress?: ProgressFn;
}

const MAX_BOOST_DB = 30;
const MAX_LOCK_ITERATIONS = 8;
/**
 * Internal safety margin under the user's ceiling. Different true-peak meters use different
 * interpolators and can disagree by ~0.1 dB; 0.2 dB keeps third-party meters (e.g. ffmpeg
 * ebur128, broadcast QC tools) at or below the ceiling too. Verified in tests/ffmpeg.crosscheck.
 */
const LIMITER_MARGIN_DB = 0.2;

export interface BalanceDecision {
  readonly correctionDb: number;
  readonly measuredLu: number;
  readonly warning: string | null;
}

/** Decide the balance correction for stage-1 audio. Positive correction moves the image right. */
export function decideBalance(channels: readonly Float32Array[], fs: number, params: EditParams): BalanceDecision {
  if (channels.length < 2) return { correctionDb: 0, measuredLu: 0, warning: null };
  if (params.balanceMode === 'off') return { correctionDb: 0, measuredLu: 0, warning: null };
  const [l, r] = perChannelLoudness(channels, fs);
  const measured = Number.isFinite(l!) && Number.isFinite(r!) ? (l as number) - (r as number) : NaN;
  if (params.balanceMode === 'manual') {
    return { correctionDb: params.manualBalanceDb, measuredLu: Number.isFinite(measured) ? measured : 0, warning: null };
  }
  if (!Number.isFinite(measured)) {
    return {
      correctionDb: 0, measuredLu: 0,
      warning: 'One channel is silent, so automatic balance was skipped. Use “Channel fix → copy left/right to both”.',
    };
  }
  if (Math.abs(measured) > MAX_AUTO_BALANCE_DB) {
    return {
      correctionDb: 0, measuredLu: measured,
      warning: `Channels differ by ${Math.abs(measured).toFixed(1)} LU — too large to be a balance error. Auto balance skipped; consider a channel fix or manual trim.`,
    };
  }
  if (Math.abs(measured) < BALANCE_DEADBAND_DB) return { correctionDb: 0, measuredLu: measured, warning: null };
  // Left louder by d ⇒ move image right by d.
  return { correctionDb: measured, measuredLu: measured, warning: null };
}

function stageOne(src: PcmAudio, params: EditParams) {
  const n = src.channels[0]!.length;
  const dcRemoved: number[] = [];
  const cleaned = src.channels.map((c) => {
    const y = new Float32Array(n);
    let mean = 0;
    if (params.dcRemoval) {
      let s = 0;
      for (let i = 0; i < n; i++) s += c[i]!;
      mean = s / n;
    }
    dcRemoved.push(mean);
    for (let i = 0; i < n; i++) y[i] = c[i]! - mean;
    return y;
  });

  let chans: Float32Array[] = cleaned;
  if (cleaned.length === 2) {
    const [l, r] = cleaned as [Float32Array, Float32Array];
    switch (params.channelMode) {
      case 'swap': chans = [r, l]; break;
      case 'left-to-both': chans = [l, new Float32Array(l)]; break;
      case 'right-to-both': chans = [new Float32Array(r), r]; break;
      case 'mono-sum': {
        const m = new Float32Array(n);
        for (let i = 0; i < n; i++) m[i] = 0.5 * (l[i]! + r[i]!);
        chans = [m, new Float32Array(m)];
        break;
      }
      default: chans = [l, r];
    }
    if (params.invertRightPolarity) {
      const rr = chans[1]!;
      for (let i = 0; i < n; i++) rr[i] = -rr[i]!;
    }
  }

  // Remove the step a DC shift can create at the very first/last sample (2 ms de-click).
  if (params.dcRemoval && dcRemoved.some((d) => Math.abs(d) > 1e-5)) {
    const len = Math.min(Math.floor(n / 2), Math.round(src.sampleRate * 0.002));
    for (const c of chans) {
      for (let i = 0; i < len; i++) {
        const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / len);
        c[i] = c[i]! * w;
        c[n - 1 - i] = c[n - 1 - i]! * w;
      }
    }
  }
  return { chans, dcRemoved };
}

function applyFades(chans: Float32Array[], fs: number, inMs: number, outMs: number): void {
  const n = chans[0]!.length;
  const fi = Math.min(n, Math.round((inMs / 1000) * fs));
  const fo = Math.min(n, Math.round((outMs / 1000) * fs));
  for (const c of chans) {
    for (let i = 0; i < fi; i++) c[i] = c[i]! * Math.sin((Math.PI / 2) * (i / fi)) ** 2;
    for (let i = 0; i < fo; i++) c[n - 1 - i] = c[n - 1 - i]! * Math.sin((Math.PI / 2) * (i / fo)) ** 2;
  }
}

export function render(src: PcmAudio, params: EditParams, opts: RenderOptions = {}): RenderResult {
  const progress = opts.onProgress ?? (() => undefined);
  const warnings: string[] = [];
  progress(0.05, 'Cleaning DC offset and channels');
  const { chans: s1, dcRemoved } = stageOne(src, params);

  progress(0.15, 'Measuring channel balance');
  const bal = decideBalance(s1, src.sampleRate, params);
  if (bal.warning) warnings.push(bal.warning);
  const channelGainsDb = s1.length === 2 ? [-bal.correctionDb / 2, bal.correctionDb / 2] : [0];
  let chans: Float32Array[] = s1.map((c, i) => {
    const g = dbToLin(channelGainsDb[i] ?? 0);
    if (g === 1) return c;
    const y = new Float32Array(c.length);
    for (let k = 0; k < c.length; k++) y[k] = c[k]! * g;
    return y;
  });

  let fs = src.sampleRate;
  let resampledFrom: number | null = null;
  if (opts.targetSampleRate && opts.targetSampleRate !== fs) {
    progress(0.25, `Converting ${fs} → ${opts.targetSampleRate} Hz`);
    const rs = designResampler(fs, opts.targetSampleRate);
    chans = chans.map((c) => resampleChannel(c, rs));
    resampledFrom = fs;
    fs = opts.targetSampleRate;
  }

  const normalize = params.preset !== 'off';
  const ceilingDb = params.truePeakCeilingDb;
  let normGainDb = 0;
  let maxRed = 0, activePct = 0, iterations = 0;
  let out: Float32Array[] = chans;

  const applyGainAndLimit = (gainDb: number, ceil: number): Float32Array[] => {
    const g = dbToLin(gainDb);
    const gained = g === 1 ? chans : chans.map((c) => {
      const y = new Float32Array(c.length);
      for (let k = 0; k < c.length; k++) y[k] = c[k]! * g;
      return y;
    });
    // `chans` is already a private copy (never the source), so returning it is safe.
    if (!params.limiterEnabled) return gained;
    const lim = truePeakLimit(gained, fs, ceil, params.limiterReleaseMs);
    maxRed = lim.maxReductionDb;
    activePct = lim.activePercent;
    return lim.channels;
  };

  progress(0.4, 'Measuring loudness');
  const startLufs = integratedLoudness(chans, fs);
  if (normalize && !Number.isFinite(startLufs)) warnings.push('Audio is silent or below the -70 LUFS gate; loudness normalisation skipped.');

  // Internal limiter ceiling; tightened if the verified output true peak ever exceeds the user ceiling.
  let innerCeil = ceilingDb - LIMITER_MARGIN_DB;
  const limitVerified = (gainDb: number): Float32Array[] => {
    let y = applyGainAndLimit(gainDb, innerCeil);
    if (!params.limiterEnabled) return y;
    for (let k = 0; k < 6; k++) {
      const tp = truePeakDb(y);
      if (tp <= ceilingDb) break;
      innerCeil -= tp - ceilingDb + 0.05;
      y = applyGainAndLimit(gainDb, innerCeil);
    }
    return y;
  };

  if (normalize && Number.isFinite(startLufs)) {
    normGainDb = Math.min(MAX_BOOST_DB, params.targetLufs - startLufs);
    if (params.targetLufs - startLufs > MAX_BOOST_DB) warnings.push(`Gain capped at +${MAX_BOOST_DB} dB; target not reached.`);
    // "Loudness lock": secant iteration on gain, because limiting makes loudness grow < 1 dB per dB.
    let prev: { g: number; l: number } | null = null;
    let lastErr = Infinity;
    for (iterations = 1; iterations <= MAX_LOCK_ITERATIONS; iterations++) {
      progress(0.4 + iterations * 0.07, `Loudness lock pass ${iterations}`);
      out = limitVerified(normGainDb);
      const l = integratedLoudness(out, fs);
      const err = params.targetLufs - l;
      lastErr = err;
      if (Math.abs(err) <= LOUDNESS_TOLERANCE_LU / 2 || !params.limiterEnabled) break;
      let slope = 1;
      if (prev && Math.abs(normGainDb - prev.g) > 1e-3) slope = Math.min(1, Math.max(0.15, (l - prev.l) / (normGainDb - prev.g)));
      prev = { g: normGainDb, l };
      const next = Math.min(MAX_BOOST_DB, normGainDb + err / slope);
      if (Math.abs(next - normGainDb) < 0.005) break;
      normGainDb = next;
    }
    iterations = Math.min(iterations, MAX_LOCK_ITERATIONS);
    if (Math.abs(lastErr) > LOUDNESS_TOLERANCE_LU * 5) {
      warnings.push(`Target loudness could not be reached within the true-peak ceiling (off by ${lastErr.toFixed(1)} LU).`);
    }
  } else {
    progress(0.6, 'Applying safety limiter');
    out = limitVerified(0);
  }

  if (!params.limiterEnabled) {
    const tp = truePeakDb(out);
    if (tp > ceilingDb) warnings.push(`Limiter is off and the true peak (${tp.toFixed(2)} dBTP) exceeds the ceiling.`);
  }

  if (maxRed > LIMITER_WARN_DB) {
    warnings.push(`Limiter is reducing peaks by up to ${maxRed.toFixed(1)} dB — the mix may sound squashed. Consider a lower loudness target.`);
  }

  applyFades(out, fs, params.fadeInMs, params.fadeOutMs);
  progress(1, 'Done');

  return {
    audio: { sampleRate: fs, channels: out },
    stages: {
      dcRemoved,
      balanceCorrectionDb: bal.correctionDb,
      channelGainsDb,
      normalizationGainDb: normGainDb,
      limiterMaxReductionDb: maxRed,
      limiterActivePercent: activePct,
      loudnessIterations: iterations,
      resampledFrom,
      warnings,
    },
  };
}

export { linToDb };
