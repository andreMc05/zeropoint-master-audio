/**
 * Edit state = a list of parameter snapshots (non-destructive edit history).
 * Audio is never part of history: every snapshot is re-rendered from the untouched source.
 */
import { DEFAULT_PARAMS } from '../audio/constants';
import { sanitizeParams } from '../audio/params';
import type { EditParams } from '../audio/types';

const MAX_HISTORY = 200;
type Listener = (p: EditParams) => void;

export class ParamStore {
  private past: EditParams[] = [];
  private future: EditParams[] = [];
  private current: EditParams = DEFAULT_PARAMS;
  private readonly listeners = new Set<Listener>();
  /** Coalesces rapid slider drags into one undo step. */
  private coalesceKey: string | null = null;
  private coalesceTimer: ReturnType<typeof setTimeout> | null = null;

  get params(): EditParams { return this.current; }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  subscribe(fn: Listener): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  update(patch: Partial<EditParams>, coalesceKey?: string): void {
    const next = sanitizeParams({ ...this.current, ...patch });
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    const coalesce = coalesceKey !== undefined && coalesceKey === this.coalesceKey;
    if (!coalesce) {
      this.past.push(this.current);
      if (this.past.length > MAX_HISTORY) this.past.shift();
    }
    this.future = [];
    this.current = next;
    this.coalesceKey = coalesceKey ?? null;
    if (this.coalesceTimer) clearTimeout(this.coalesceTimer);
    this.coalesceTimer = setTimeout(() => { this.coalesceKey = null; }, 800);
    this.emit();
  }

  undo(): void {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.current);
    this.current = prev;
    this.coalesceKey = null;
    this.emit();
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.current);
    this.current = next;
    this.coalesceKey = null;
    this.emit();
  }

  reset(): void { this.update({ ...DEFAULT_PARAMS }); }

  private emit(): void { for (const fn of this.listeners) fn(this.current); }
}
