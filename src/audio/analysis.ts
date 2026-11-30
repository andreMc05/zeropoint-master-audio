import { measureLoudness } from './loudness';
import { channelTruePeakDb, linToDb } from './truePeak';
import type { Analysis, ChannelStats, PcmAudio } from './types';

const CLIP_LEVEL = 0.9999;
const CLIP_RUN = 3;

function channelBasics(x: Float32Array): Omit<ChannelStats, 'truePeakDb' | 'loudnessLufs'> {
  let peak = 0, sum = 0, sumSq = 0, clipEvents = 0, run = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
    sum += v;
    sumSq += v * v;
    if (a >= CLIP_LEVEL) {
      run++;
      if (run === CLIP_RUN) clipEvents++;
    } else run = 0;
  }
  const n = Math.max(1, x.length);
  return {
    samplePeakDb: linToDb(peak),
    rmsDb: linToDb(Math.sqrt(sumSq / n)),
    dcOffset: sum / n,
    clipEvents,
  };
}

function correlation(l: Float32Array, r: Float32Array): number {
  let lr = 0, ll = 0, rr = 0;
  for (let i = 0; i < l.length; i++) {
    const a = l[i]!, b = r[i]!;
    lr += a * b; ll += a * a; rr += b * b;
  }
  const d = Math.sqrt(ll * rr);
  return d > 0 ? lr / d : 1;
}

/** Complete technical analysis of a PCM buffer. Read-only on its input. */
export function analyze(audio: PcmAudio): Analysis {
  const { channels, sampleRate } = audio;
  const loud = measureLoudness(channels, sampleRate);
  const chStats: ChannelStats[] = channels.map((c, i) => ({
    ...channelBasics(c),
    truePeakDb: channelTruePeakDb(c),
    loudnessLufs: loud.perChannelLufs[i] ?? -Infinity,
  }));
  const l = channels[0]!;
  const r = channels[1];
  const lL = chStats[0]!.loudnessLufs;
  const rL = chStats[1]?.loudnessLufs ?? lL;
  const balanceLu = r && Number.isFinite(lL) && Number.isFinite(rL) ? lL - rL : 0;
  return {
    sampleRate,
    numChannels: channels.length,
    durationSec: l.length / sampleRate,
    channels: chStats,
    samplePeakDb: Math.max(...chStats.map((c) => c.samplePeakDb)),
    truePeakDb: Math.max(...chStats.map((c) => c.truePeakDb)),
    integratedLufs: loud.integratedLufs,
    momentaryMaxLufs: loud.momentaryMaxLufs,
    shortTermMaxLufs: loud.shortTermMaxLufs,
    loudnessRangeLu: loud.loudnessRangeLu,
    balanceLu,
    correlation: r ? correlation(l, r) : 1,
    totalClipEvents: chStats.reduce((a, c) => a + c.clipEvents, 0),
  };
}
