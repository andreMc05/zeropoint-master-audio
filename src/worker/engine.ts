/**
 * Engine session: owns the immutable source and performs load / render / export.
 * Kept free of worker globals so it runs unchanged in Node tests.
 */
import { analyze } from '../audio/analysis';
import { APP_NAME, APP_VERSION, LIMITS, presetById } from '../audio/constants';
import { pcmFingerprint, sha256Hex } from '../audio/hash';
import { decodeAiff, decodeWav, validateDecodedShape, type DecodedPcm } from '../audio/pcmDecode';
import { safeBaseName, sanitizeExport, sanitizeParams } from '../audio/params';
import { render, type ProgressFn } from '../audio/process';
import { buildChecks } from '../audio/report';
import { sniffFormat } from '../audio/sniff';
import type {
  Analysis, EditParams, ExportOptions, PcmAudio, QcReport, RenderResult, SourceFormat, SourceInfo,
} from '../audio/types';
import { encodeWav } from '../audio/wavEncode';

export interface Loaded { info: SourceInfo; analysis: Analysis }

export class EngineSession {
  private source: PcmAudio | null = null;
  private info: SourceInfo | null = null;
  private before: Analysis | null = null;
  private fingerprint = '';
  private cache: { key: string; result: RenderResult; analysis: Analysis } | null = null;

  get sourceAudio(): PcmAudio | null { return this.source; }

  async loadEncoded(bytes: ArrayBuffer, fileName: string): Promise<Loaded> {
    if (bytes.byteLength > LIMITS.maxFileBytes) throw new Error('File is larger than the 1 GB limit.');
    const u8 = new Uint8Array(bytes);
    const sniff = sniffFormat(u8, fileName);
    let dec: DecodedPcm;
    if (sniff.format === 'wav') dec = decodeWav(u8);
    else if (sniff.format === 'aiff') dec = decodeAiff(u8);
    else throw new Error('Compressed formats must be decoded by the browser first.');
    const sha = await sha256Hex(u8);
    return this.adopt(dec.channels, dec.sampleRate, {
      fileName, fileSizeBytes: bytes.byteLength, format: sniff.format, lossless: true,
      bitDepth: dec.bitDepth, floatingPoint: dec.floatingPoint, sha256: sha, warnings: dec.warnings,
    });
  }

  async loadPcm(
    channels: Float32Array[], sampleRate: number, fileName: string, fileSize: number,
    format: SourceFormat, sha256: string,
  ): Promise<Loaded> {
    if (!Array.isArray(channels) || channels.some((c) => !(c instanceof Float32Array))) throw new Error('Invalid PCM payload.');
    validateDecodedShape(channels.length, sampleRate, channels[0]?.length ?? 0);
    if (channels.some((c) => c.length !== channels[0]!.length)) throw new Error('Channel lengths differ.');
    for (const c of channels) for (let i = 0; i < c.length; i++) if (!Number.isFinite(c[i]!)) c[i] = 0;
    const lossless = format === 'flac';
    return this.adopt(channels, sampleRate, {
      fileName, fileSizeBytes: fileSize, format, lossless, bitDepth: null, floatingPoint: false,
      sha256: /^[0-9a-f]{64}$/.test(sha256) ? sha256 : '',
      warnings: lossless ? [] : [`${format.toUpperCase()} is a lossy format. Exports cannot exceed the quality of the source; use the lossless master for delivery.`],
    });
  }

  private async adopt(
    channels: Float32Array[], sampleRate: number,
    meta: Omit<SourceInfo, 'sampleRate' | 'numChannels' | 'numFrames' | 'durationSec'>,
  ): Promise<Loaded> {
    const numFrames = channels[0]!.length;
    this.source = Object.freeze({ sampleRate, channels: Object.freeze([...channels]) });
    this.info = Object.freeze({
      ...meta, sampleRate, numChannels: channels.length, numFrames, durationSec: numFrames / sampleRate,
      warnings: Object.freeze([...meta.warnings]),
    });
    this.before = analyze(this.source);
    this.fingerprint = await pcmFingerprint(this.source.channels);
    this.cache = null;
    return { info: this.info, analysis: this.before };
  }

  private requireSource(): PcmAudio {
    if (!this.source) throw new Error('No audio loaded.');
    return this.source;
  }

  renderPreview(rawParams: unknown, onProgress?: ProgressFn): { result: RenderResult; analysis: Analysis } {
    const params = sanitizeParams(rawParams);
    const key = JSON.stringify(params);
    if (this.cache?.key === key) return this.cache;
    const result = render(this.requireSource(), params, onProgress ? { onProgress } : {});
    const analysis = analyze(result.audio);
    this.cache = { key, result, analysis };
    return this.cache;
  }

  async exportWav(rawParams: unknown, rawOptions: unknown, onProgress?: ProgressFn): Promise<{ wav: ArrayBuffer; fileName: string; report: QcReport }> {
    const src = this.requireSource();
    const info = this.info!;
    const params: EditParams = sanitizeParams(rawParams);
    const options: ExportOptions = sanitizeExport(rawOptions);
    const targetRate = options.sampleRate === 'source' ? src.sampleRate : options.sampleRate;
    const progress: ProgressFn = (f, l) => onProgress?.(f * 0.8, l);

    const { audio, stages } = render(src, params, targetRate !== src.sampleRate ? { targetSampleRate: targetRate, onProgress: progress } : { onProgress: progress });

    onProgress?.(0.82, 'Measuring render for metadata');
    const pre = analyze(audio);
    const preset = presetById(params.preset);
    const now = new Date();
    const history = [
      `A=PCM,F=${info.sampleRate},W=${info.bitDepth ?? 32},M=${info.numChannels === 2 ? 'stereo' : 'mono'},T=${info.format.toUpperCase()} source`,
      `A=PCM,F=${audio.sampleRate},W=${options.bitDepth},M=${audio.channels.length === 2 ? 'stereo' : 'mono'},T=${APP_NAME} ${APP_VERSION}; zero-balance ${stages.balanceCorrectionDb.toFixed(2)} dB; ${params.preset === 'off' ? 'no normalisation' : `${params.targetLufs} LUFS`}; TP ceiling ${params.truePeakCeilingDb} dBTP${options.dither && options.bitDepth !== 32 ? '; TPDF dither' : ''}`,
    ].join('\n');

    onProgress?.(0.86, 'Encoding WAV');
    const wav = encodeWav(audio, {
      bitDepth: options.bitDepth,
      dither: options.dither && options.bitDepth !== 32,
      seed: parseInt(info.sha256.slice(0, 8) || '5eed', 16),
      metadata: {
        title: options.title,
        artist: options.artist,
        comment: `${preset.label}. Source SHA-256 ${info.sha256}`,
        ...(options.writeBroadcastWave ? {
          bext: {
            description: options.title || safeBaseName(info.fileName),
            originationDate: now,
            codingHistory: history,
            integratedLufs: pre.integratedLufs,
            loudnessRangeLu: pre.loudnessRangeLu,
            truePeakDb: pre.truePeakDb,
            momentaryMaxLufs: pre.momentaryMaxLufs,
            shortTermMaxLufs: pre.shortTermMaxLufs,
          },
        } : {}),
      },
    });

    onProgress?.(0.9, 'Verifying exported file');
    // QC is measured on the file we are about to hand over, decoded back from its bytes.
    const decoded = decodeWav(new Uint8Array(wav));
    const after = analyze({ sampleRate: decoded.sampleRate, channels: decoded.channels });
    const untouched = (await pcmFingerprint(src.channels)) === this.fingerprint;
    const checks = buildChecks({ source: info, params, exportOptions: options, after, stages, sourceUntouched: untouched });

    const suffix = params.preset === 'off' ? 'balanced' : params.preset;
    const fileName = `${safeBaseName(info.fileName)}_ZP_${suffix}_${options.bitDepth === 32 ? '32f' : options.bitDepth}bit_${Math.round(audio.sampleRate / 100) / 10}k.wav`;
    const report: QcReport = {
      generatedAt: now.toISOString(),
      software: `${APP_NAME} ${APP_VERSION}`,
      source: info,
      params,
      exportOptions: options,
      before: this.before!,
      after,
      stages,
      checks,
      outputFileName: fileName,
      outputSha256: await sha256Hex(wav),
      outputBytes: wav.byteLength,
    };
    onProgress?.(1, 'Export ready');
    return { wav, fileName, report };
  }
}
