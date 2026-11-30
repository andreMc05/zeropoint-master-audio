/**
 * Gapless A/B preview player. Both versions play in sync; switching crossfades in 15 ms,
 * so you hear the difference at the same musical moment. Preview only — never affects export.
 */
const XFADE = 0.015;

export class AbPlayer {
  private ctx: AudioContext | null = null;
  private bufA: AudioBuffer | null = null;
  private bufB: AudioBuffer | null = null;
  private srcA: AudioBufferSourceNode | null = null;
  private srcB: AudioBufferSourceNode | null = null;
  private gainA: GainNode | null = null;
  private gainB: GainNode | null = null;
  private master: GainNode | null = null;
  private startCtxTime = 0;
  private startOffset = 0;
  private _playing = false;
  private _listenB = true;
  private levelMatchDb = 0;
  private volume = 0.8;
  onEnded: (() => void) | null = null;

  get playing(): boolean { return this._playing; }
  get listenB(): boolean { return this._listenB; }
  get duration(): number { return this.bufA?.duration ?? 0; }
  get contextRate(): number | null { return this.ctx?.sampleRate ?? null; }

  /** Must be called from a user gesture (autoplay policy). */
  ensureContext(sampleRate: number): AudioContext {
    if (this.ctx) return this.ctx;
    try { this.ctx = new AudioContext({ sampleRate, latencyHint: 'playback' }); }
    catch { this.ctx = new AudioContext({ latencyHint: 'playback' }); }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    this.gainA = this.ctx.createGain();
    this.gainB = this.ctx.createGain();
    this.gainA.connect(this.master);
    this.gainB.connect(this.master);
    this.applyGains(true);
    return this.ctx;
  }

  makeBuffer(channels: readonly Float32Array[], sampleRate: number): AudioBuffer {
    const ctx = this.ensureContext(sampleRate);
    const b = ctx.createBuffer(channels.length, channels[0]!.length, sampleRate);
    channels.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    return b;
  }

  setOriginal(buf: AudioBuffer): void { this.stop(); this.bufA = buf; this.bufB = null; }

  setProcessed(buf: AudioBuffer): void {
    const wasPlaying = this._playing;
    const t = this.currentTime();
    this.bufB = buf;
    if (wasPlaying) { this.stopSources(); this.startAt(t); }
  }

  setLevelMatch(db: number): void { this.levelMatchDb = Number.isFinite(db) ? Math.max(-30, Math.min(30, db)) : 0; this.applyGains(false); }
  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.01);
  }

  setListenB(b: boolean): void { this._listenB = b; this.applyGains(false); }

  private applyGains(immediate: boolean): void {
    if (!this.ctx || !this.gainA || !this.gainB) return;
    const hasB = !!this.bufB;
    const a = this._listenB && hasB ? 0 : 10 ** (this.levelMatchDb / 20);
    const b = this._listenB && hasB ? 1 : 0;
    const now = this.ctx.currentTime;
    for (const [g, v] of [[this.gainA, a], [this.gainB, b]] as const) {
      g.gain.cancelScheduledValues(now);
      if (immediate) g.gain.setValueAtTime(v, now);
      else { g.gain.setValueAtTime(g.gain.value, now); g.gain.linearRampToValueAtTime(v, now + XFADE); }
    }
  }

  currentTime(): number {
    if (!this._playing || !this.ctx) return this.startOffset;
    return Math.min(this.duration, this.startOffset + (this.ctx.currentTime - this.startCtxTime));
  }

  async play(): Promise<void> {
    if (!this.ctx || !this.bufA || this._playing) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const from = this.startOffset >= this.duration - 0.01 ? 0 : this.startOffset;
    this.startAt(from);
  }

  private startAt(offset: number): void {
    if (!this.ctx || !this.bufA || !this.gainA || !this.gainB) return;
    const when = this.ctx.currentTime + 0.02;
    this.srcA = this.ctx.createBufferSource();
    this.srcA.buffer = this.bufA;
    this.srcA.connect(this.gainA);
    if (this.bufB) {
      this.srcB = this.ctx.createBufferSource();
      this.srcB.buffer = this.bufB;
      this.srcB.connect(this.gainB);
      this.srcB.start(when, Math.min(offset, this.bufB.duration));
    }
    const src = this.srcA;
    src.onended = () => {
      if (this.srcA === src && this._playing) {
        this._playing = false;
        this.startOffset = 0;
        this.onEnded?.();
      }
    };
    this.srcA.start(when, offset);
    this.startCtxTime = when;
    this.startOffset = offset;
    this._playing = true;
    this.applyGains(true);
  }

  pause(): void {
    if (!this._playing) return;
    this.startOffset = this.currentTime();
    this.stopSources();
    this._playing = false;
  }

  stop(): void { this.stopSources(); this._playing = false; this.startOffset = 0; }

  seek(t: number): void {
    const clamped = Math.max(0, Math.min(this.duration, t));
    if (this._playing) { this.stopSources(); this.startAt(clamped); }
    else this.startOffset = clamped;
  }

  private stopSources(): void {
    for (const s of [this.srcA, this.srcB]) {
      if (!s) continue;
      s.onended = null;
      try { s.stop(); } catch { /* already stopped */ }
      s.disconnect();
    }
    this.srcA = null;
    this.srcB = null;
  }
}
