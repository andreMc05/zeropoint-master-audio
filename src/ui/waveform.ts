/**
 * Canvas waveform: stacked L/R lanes, original and processed overlaid, true-peak ceiling lines,
 * clip markers. Static layer and playhead are separate canvases so playback animation is cheap.
 * Colours come from CSS custom properties so themes / forced-colours apply.
 */
export type Layer = 'both' | 'before' | 'after';

interface Data { channels: readonly Float32Array[]; sampleRate: number }

export class WaveformView {
  private before: Data | null = null;
  private after: Data | null = null;
  private layer: Layer = 'both';
  private ceilingDb = -1;
  private view = { start: 0, end: 1 }; // fraction of duration
  private playhead = 0; // seconds

  constructor(private readonly canvas: HTMLCanvasElement, private readonly overlay: HTMLCanvasElement) {
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  get duration(): number { return this.before ? this.before.channels[0]!.length / this.before.sampleRate : 0; }
  get viewRange(): { start: number; end: number } { return { ...this.view }; }

  setBefore(d: Data): void { this.before = d; this.after = null; this.view = { start: 0, end: 1 }; this.draw(); }
  setAfter(d: Data | null): void { this.after = d; this.draw(); }
  setLayer(l: Layer): void { this.layer = l; this.draw(); }
  setCeiling(db: number): void { this.ceilingDb = db; this.draw(); }

  zoom(factor: number, centerFrac?: number): void {
    const span = this.view.end - this.view.start;
    const newSpan = Math.max(0.002, Math.min(1, span / factor));
    const c = centerFrac ?? (this.view.start + span / 2);
    let start = c - newSpan / 2;
    start = Math.max(0, Math.min(1 - newSpan, start));
    this.view = { start, end: start + newSpan };
    this.draw();
  }
  fit(): void { this.view = { start: 0, end: 1 }; this.draw(); }
  scrollTo(frac: number): void {
    const span = this.view.end - this.view.start;
    const start = Math.max(0, Math.min(1 - span, frac * (1 - span)));
    this.view = { start, end: start + span };
    this.draw();
  }
  /** Map a clientX position to seconds. */
  timeAt(clientX: number): number {
    const r = this.canvas.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    return (this.view.start + f * (this.view.end - this.view.start)) * this.duration;
  }

  setPlayhead(t: number): void { this.playhead = t; this.drawOverlay(); }

  private css(name: string, fallback: string): string {
    return getComputedStyle(this.canvas).getPropertyValue(name).trim() || fallback;
  }

  private sizeCanvas(c: HTMLCanvasElement): { w: number; h: number; ctx: CanvasRenderingContext2D } | null {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const rect = c.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const ctx = c.getContext('2d');
    return ctx ? { w, h, ctx } : null;
  }

  draw(): void {
    const s = this.sizeCanvas(this.canvas);
    if (!s) return;
    const { w, h, ctx } = s;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = this.css('--wave-bg', '#0b0d11');
    ctx.fillRect(0, 0, w, h);
    if (!this.before) { this.drawOverlay(); return; }

    const nch = this.before.channels.length;
    const laneH = h / nch;
    const grid = this.css('--wave-grid', '#2a2f3a');
    const ceilColor = this.css('--wave-ceiling', '#f5b942');
    const ceilLin = 10 ** (this.ceilingDb / 20);

    for (let c = 0; c < nch; c++) {
      const top = c * laneH;
      const mid = top + laneH / 2;
      const amp = laneH / 2 - 4;
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
      if (c > 0) { ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(w, top); ctx.stroke(); }

      if (this.layer !== 'after') this.drawLane(ctx, this.before, c, w, mid, amp, this.css('--wave-before', '#6b7486'), true);
      if (this.after && this.layer !== 'before') {
        // Translucent in "both" mode so the original stays visible underneath.
        ctx.globalAlpha = this.layer === 'both' ? 0.6 : 1;
        this.drawLane(ctx, this.after, c, w, mid, amp, this.css('--wave-after', '#3fd0c9'), false);
        ctx.globalAlpha = 1;
      }

      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = ceilColor;
      ctx.beginPath();
      ctx.moveTo(0, mid - ceilLin * amp); ctx.lineTo(w, mid - ceilLin * amp);
      ctx.moveTo(0, mid + ceilLin * amp); ctx.lineTo(w, mid + ceilLin * amp);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = this.css('--wave-label', '#c9ced8');
      ctx.font = `${Math.round(12 * (window.devicePixelRatio || 1))}px system-ui, sans-serif`;
      ctx.fillText(nch === 1 ? 'Mono' : c === 0 ? 'Left' : 'Right', 8, top + 16 * (window.devicePixelRatio || 1));
    }
    this.drawOverlay();
  }

  private drawLane(
    ctx: CanvasRenderingContext2D, d: Data, ch: number, w: number, mid: number, amp: number, color: string, markClips: boolean,
  ): void {
    const x = d.channels[ch];
    if (!x) return;
    const n = x.length;
    const s0 = Math.floor(this.view.start * n);
    const s1 = Math.max(s0 + 1, Math.floor(this.view.end * n));
    const per = (s1 - s0) / w;
    const clipColor = this.css('--wave-clip', '#ff5c5c');
    ctx.fillStyle = color;
    const clips: number[] = [];
    for (let px = 0; px < w; px++) {
      const a = s0 + Math.floor(px * per);
      const b = Math.min(n, Math.max(a + 1, s0 + Math.floor((px + 1) * per)));
      let mn = 1, mx = -1;
      // Stride sampling for very dense views keeps redraws fast; peaks are still found via min/max.
      const stride = b - a > 4096 ? 2 : 1;
      for (let i = a; i < b; i += stride) { const v = x[i]!; if (v < mn) mn = v; if (v > mx) mx = v; }
      if (mn > mx) continue;
      const y1 = mid - Math.min(1, mx) * amp;
      const y2 = mid - Math.max(-1, mn) * amp;
      ctx.fillRect(px, y1, 1, Math.max(1, y2 - y1));
      if (markClips && (mx >= 0.9999 || mn <= -0.9999)) clips.push(px);
    }
    if (clips.length) {
      ctx.fillStyle = clipColor;
      for (const px of clips) { ctx.fillRect(px, mid - amp - 3, 2, 6); ctx.fillRect(px, mid + amp - 3, 2, 6); }
    }
  }

  drawOverlay(): void {
    const s = this.sizeCanvas(this.overlay);
    if (!s) return;
    const { w, h, ctx } = s;
    ctx.clearRect(0, 0, w, h);
    const dur = this.duration;
    if (!dur) return;
    const f = this.playhead / dur;
    if (f < this.view.start || f > this.view.end) return;
    const x = ((f - this.view.start) / (this.view.end - this.view.start)) * w;
    ctx.fillStyle = this.css('--wave-playhead', '#ffffff');
    ctx.fillRect(Math.round(x) - 1, 0, 2, h);
  }
}
