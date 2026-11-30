/**
 * Independent cross-check against ffmpeg's ebur128 meter (libavfilter).
 * Skipped automatically when ffmpeg is not installed.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_EXPORT, DEFAULT_PARAMS } from '../src/audio/constants';
import { encodeWav } from '../src/audio/wavEncode';
import { EngineSession } from '../src/worker/engine';
import { programme, scale } from './helpers';

const hasFfmpeg = (() => {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
})();

function ffmpegMeasure(path: string): { I: number; TP: number } {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  return parse(r.stderr);
}
function parse(log: string): { I: number; TP: number } {
  const summary = log.slice(log.lastIndexOf('Summary:'));
  const I = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
  const TP = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]);
  return { I, TP };
}

describe.skipIf(!hasFfmpeg)('ffmpeg ebur128 cross-check', () => {
  it('exported file measures on target in an independent meter', async () => {
    const fs = 48000;
    const src = { sampleRate: fs, channels: [scale(programme(fs, 20, 3), -10), scale(programme(fs, 20, 5), -13)] };
    const session = new EngineSession();
    await session.loadEncoded(encodeWav(src, { bitDepth: 24, dither: false }), 'x.wav');
    for (const [preset, target, ceiling] of [['streaming', -14, -1], ['radio', -10, -1], ['ebu-r128', -23, -1]] as const) {
      const out = await session.exportWav({ ...DEFAULT_PARAMS, preset, targetLufs: target, truePeakCeilingDb: ceiling }, DEFAULT_EXPORT);
      const dir = mkdtempSync(join(tmpdir(), 'zp-'));
      const file = join(dir, out.fileName);
      writeFileSync(file, Buffer.from(out.wav));
      const m = ffmpegMeasure(file);
      expect(Math.abs(m.I - target)).toBeLessThanOrEqual(0.2);
      // Independent meter (different interpolator) must also read at or below the ceiling.
      expect(m.TP).toBeLessThanOrEqual(ceiling);
      expect(Math.abs(m.I - out.report.after.integratedLufs)).toBeLessThan(0.2);
    }
  });
});
