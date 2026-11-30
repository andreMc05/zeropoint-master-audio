/** Typed message contract between the UI thread and the engine worker. */
import type {
  Analysis, EditParams, ExportOptions, QcReport, SourceFormat, SourceInfo, StageReport,
} from '../audio/types';

export type Request =
  | { type: 'loadEncoded'; id: number; bytes: ArrayBuffer; fileName: string }
  | {
      type: 'loadPcm'; id: number; channels: Float32Array[]; sampleRate: number; fileName: string;
      fileSize: number; format: SourceFormat; sha256: string;
    }
  | { type: 'render'; id: number; params: EditParams }
  | { type: 'export'; id: number; params: EditParams; options: ExportOptions };

export type Response =
  | { type: 'progress'; id: number; fraction: number; label: string }
  | { type: 'error'; id: number; message: string }
  | { type: 'loaded'; id: number; info: SourceInfo; analysis: Analysis; channels: Float32Array[] }
  | { type: 'rendered'; id: number; channels: Float32Array[]; sampleRate: number; stages: StageReport; analysis: Analysis }
  | { type: 'exported'; id: number; wav: ArrayBuffer; fileName: string; report: QcReport };
