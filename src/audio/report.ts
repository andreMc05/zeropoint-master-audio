import { LIMITER_WARN_DB } from './constants';
import type {
  Analysis, CheckStatus, EditParams, ExportOptions, QcCheck, SourceInfo, StageReport,
} from './types';

const f1 = (v: number): string => (Number.isFinite(v) ? v.toFixed(1) : '−∞');
const f2 = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : '−∞');

export interface QcInput {
  readonly source: SourceInfo;
  readonly params: EditParams;
  readonly exportOptions: ExportOptions;
  readonly after: Analysis;
  readonly stages: StageReport;
  readonly sourceUntouched: boolean;
}

/** Delivery QC on the *decoded output file* (what is actually in the WAV, after quantisation). */
export function buildChecks(q: QcInput): QcCheck[] {
  const { params, after, stages, source, exportOptions } = q;
  const checks: QcCheck[] = [];
  const add = (id: string, label: string, status: CheckStatus, detail: string) => checks.push({ id, label, status, detail });

  add('nondestructive', 'Original audio untouched', q.sourceUntouched ? 'pass' : 'fail',
    q.sourceUntouched ? 'Source fingerprint verified identical before and after rendering.' : 'Source fingerprint changed — do not use this export.');

  if (params.preset === 'off') {
    add('loudness', 'Integrated loudness', 'pass', `${f1(after.integratedLufs)} LUFS (level not normalised by choice).`);
  } else {
    const tol = params.preset === 'atsc-a85' ? 2 : 0.5;
    const err = after.integratedLufs - params.targetLufs;
    const st: CheckStatus = Math.abs(err) <= tol ? 'pass' : Math.abs(err) <= tol * 2 ? 'warn' : 'fail';
    add('loudness', 'Integrated loudness on target', st,
      `${f1(after.integratedLufs)} LUFS vs target ${f1(params.targetLufs)} LUFS (tolerance ±${tol} LU).`);
  }

  const tpOk = after.truePeakDb <= params.truePeakCeilingDb + 1e-6;
  add('truepeak', 'True peak under ceiling', tpOk ? 'pass' : 'fail',
    `${f2(after.truePeakDb)} dBTP vs ceiling ${f1(params.truePeakCeilingDb)} dBTP (4× oversampled, BS.1770-4).`);

  if (after.numChannels === 2) {
    const b = Math.abs(after.balanceLu);
    if (params.balanceMode === 'auto') {
      const st: CheckStatus = b <= 0.1 ? 'pass' : b <= 0.5 ? 'warn' : 'fail';
      add('balance', 'Stereo balance at zero', st, `L−R loudness difference ${f2(after.balanceLu)} LU (target 0 ±0.1).`);
    } else {
      add('balance', 'Stereo balance', 'pass', `L−R loudness difference ${f2(after.balanceLu)} LU (${params.balanceMode} mode).`);
    }
    add('phase', 'Mono compatibility', after.correlation >= 0 ? 'pass' : 'warn',
      `L/R correlation ${f2(after.correlation)}${after.correlation < 0 ? ' — out-of-phase content may cancel on mono radio.' : '.'}`);
  }

  const maxDc = Math.max(...after.channels.map((c) => Math.abs(c.dcOffset)));
  add('dc', 'No DC offset', maxDc < 1e-4 ? 'pass' : 'warn', `Largest channel offset ${(maxDc * 100).toFixed(4)} % of full scale.`);

  add('clipping', 'No clipped samples', after.totalClipEvents === 0 ? 'pass' : 'fail',
    after.totalClipEvents === 0 ? 'No runs of full-scale samples found.' : `${after.totalClipEvents} clip event(s) detected.`);

  if (params.limiterEnabled) {
    add('limiter', 'Limiting is transparent', stages.limiterMaxReductionDb <= LIMITER_WARN_DB ? 'pass' : 'warn',
      `Peak gain reduction ${f1(stages.limiterMaxReductionDb)} dB, active on ${stages.limiterActivePercent.toFixed(1)} % of samples.`);
  }

  add('source', 'Lossless source', source.lossless ? 'pass' : 'warn',
    source.lossless ? `${source.format.toUpperCase()} source.` : `${source.format.toUpperCase()} is lossy — for radio delivery, process the original WAV/AIFF/FLAC master.`);

  const bitsDetail = exportOptions.bitDepth === 32 ? '32-bit float' : `${exportOptions.bitDepth}-bit PCM${exportOptions.dither ? ' with TPDF dither' : ''}`;
  add('format', 'Professional delivery format',
    exportOptions.bitDepth === 16 && !exportOptions.dither ? 'warn' : 'pass',
    `${bitsDetail}, ${after.sampleRate.toLocaleString('en-US')} Hz${exportOptions.writeBroadcastWave ? ', Broadcast Wave (bext + loudness metadata)' : ''}.`);

  for (const w of stages.warnings) add(`note-${checks.length}`, 'Engine note', 'warn', w);
  return checks;
}

export function overallStatus(checks: readonly QcCheck[]): CheckStatus {
  if (checks.some((c) => c.status === 'fail')) return 'fail';
  if (checks.some((c) => c.status === 'warn')) return 'warn';
  return 'pass';
}
