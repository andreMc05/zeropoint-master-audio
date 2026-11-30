/** Promise-based client for the engine worker. One request id per call; progress via callback. */
import type { Request, Response } from './protocol';

type Pending = {
  resolve: (r: Response) => void;
  reject: (e: Error) => void;
  onProgress: ((fraction: number, label: string) => void) | undefined;
};

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type RequestBody = DistributiveOmit<Request, 'id'>;

export class EngineClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'zeropoint-engine' });
    this.worker.onmessage = (ev: MessageEvent<Response>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'progress') { p.onProgress?.(msg.fraction, msg.label); return; }
      this.pending.delete(msg.id);
      if (msg.type === 'error') p.reject(new Error(msg.message));
      else p.resolve(msg);
    };
    this.worker.onerror = (ev) => {
      ev.preventDefault();
      for (const p of this.pending.values()) p.reject(new Error('The audio engine stopped unexpectedly (possibly out of memory).'));
      this.pending.clear();
    };
  }

  request<T extends Response['type']>(
    body: RequestBody, transfer: Transferable[] = [], onProgress?: (fraction: number, label: string) => void,
  ): Promise<Extract<Response, { type: T }>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (r: Response) => void, reject, onProgress });
      this.worker.postMessage({ ...body, id } as Request, transfer);
    });
  }
}
