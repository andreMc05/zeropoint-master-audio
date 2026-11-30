/// <reference lib="webworker" />
/**
 * Engine worker: all decoding, DSP and encoding runs here so the UI never freezes.
 * Messages are validated by shape; parameters are re-sanitised inside EngineSession.
 */
import { EngineSession } from './engine';
import type { Request, Response } from './protocol';

declare const self: DedicatedWorkerGlobalScope;
const session = new EngineSession();

const post = (msg: Response, transfer: Transferable[] = []): void => self.postMessage(msg, transfer);

self.onmessage = async (ev: MessageEvent<Request>) => {
  const req = ev.data;
  if (!req || typeof req !== 'object' || typeof req.id !== 'number') return;
  const id = req.id;
  const onProgress = (fraction: number, label: string) => post({ type: 'progress', id, fraction, label });
  try {
    switch (req.type) {
      case 'loadEncoded':
      case 'loadPcm': {
        const loaded = req.type === 'loadEncoded'
          ? await session.loadEncoded(req.bytes, String(req.fileName))
          : await session.loadPcm(req.channels, req.sampleRate, String(req.fileName), req.fileSize, req.format, req.sha256);
        // Send the UI its own copy for playback/waveform; the worker's source stays private.
        const copies = session.sourceAudio!.channels.map((c) => new Float32Array(c));
        post({ type: 'loaded', id, info: loaded.info, analysis: loaded.analysis, channels: copies }, copies.map((c) => c.buffer));
        break;
      }
      case 'render': {
        const { result, analysis } = session.renderPreview(req.params, onProgress);
        const copies = result.audio.channels.map((c) => new Float32Array(c));
        post({ type: 'rendered', id, channels: copies, sampleRate: result.audio.sampleRate, stages: result.stages, analysis },
          copies.map((c) => c.buffer));
        break;
      }
      case 'export': {
        const out = await session.exportWav(req.params, req.options, onProgress);
        post({ type: 'exported', id, wav: out.wav, fileName: out.fileName, report: out.report }, [out.wav]);
        break;
      }
      default:
        post({ type: 'error', id, message: 'Unknown request.' });
    }
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : 'Unexpected processing error.' });
  }
};
