import { DEFAULT_EXPORT, LIMITS, PRESETS, RANGES, presetById } from '../audio/constants';
import { sha256Hex } from '../audio/hash';
import { validateDecodedShape } from '../audio/pcmDecode';
import { overallStatus } from '../audio/report';
import { ACCEPT_ATTR, sniffFormat } from '../audio/sniff';
import type {
  Analysis, BalanceMode, BitDepth, ChannelMode, EditParams, ExportOptions, ExportSampleRate, PresetId, QcReport,
  SourceInfo,
} from '../audio/types';
import { ParamStore } from '../state/store';
import { EngineClient } from '../worker/client';
import type { Response } from '../worker/protocol';
import { $, alertUser, announce, clear, h } from './dom';
import { describeBalance, fmtBytes, fmtDb, fmtTime } from './format';
import { AbPlayer } from './player';
import { WaveformView, type Layer } from './waveform';

type Loaded = Extract<Response, { type: 'loaded' }>;
type Rendered = Extract<Response, { type: 'rendered' }>;

export class App {
  private readonly engine = new EngineClient();
  private readonly store = new ParamStore();
  private readonly player = new AbPlayer();
  private readonly wave = new WaveformView($<HTMLCanvasElement>('wave'), $<HTMLCanvasElement>('wave-overlay'));

  private info: SourceInfo | null = null;
  private before: Analysis | null = null;
  private after: Analysis | null = null;
  private busyLoading = false;
  private renderTimer: ReturnType<typeof setTimeout> | null = null;
  private rendering = false;
  private renderQueued = false;
  private rafId = 0;
  private downloadUrls: string[] = [];
  private shortcutsEnabled = true;
  private exportOpts: ExportOptions = { ...DEFAULT_EXPORT };

  start(): void {
    this.setupLoad();
    this.setupWaveform();
    this.setupControls();
    this.setupTransport();
    this.setupExport();
    this.setupKeyboard();
    this.store.subscribe(() => { this.syncControls(); this.scheduleRender(); });
    this.syncControls();
    this.player.onEnded = () => { this.updatePlayButton(); this.tick(); };
  }

  // ───────────────────────────── Load ─────────────────────────────
  private setupLoad(): void {
    const input = $<HTMLInputElement>('file-input');
    input.accept = ACCEPT_ATTR;
    $('choose-file').addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (f) void this.loadFile(f);
      input.value = '';
    });
    const dz = $('dropzone');
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('is-over'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('is-over');
      const files = e.dataTransfer?.files;
      if (!files || files.length !== 1) { this.loadError('Please drop exactly one audio file.'); return; }
      void this.loadFile(files[0]!);
    });
    // Prevent the browser from navigating to a file dropped outside the zone.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
  }

  private loadError(msg: string): void {
    const st = $('load-status');
    st.textContent = msg;
    st.className = 'status is-error';
    alertUser(msg);
  }

  private async loadFile(file: File): Promise<void> {
    if (this.busyLoading) return;
    const st = $('load-status');
    if (file.size > LIMITS.maxFileBytes) { this.loadError('That file is larger than the 1 GB limit.'); return; }
    if (file.size < 64) { this.loadError('That file is too small to contain audio.'); return; }
    this.busyLoading = true;
    $<HTMLButtonElement>('choose-file').disabled = true;
    st.className = 'status';
    st.textContent = `Reading ${file.name}…`;
    try {
      this.player.stop();
      this.updatePlayButton();
      const bytes = await file.arrayBuffer();
      const sniff = sniffFormat(new Uint8Array(bytes), file.name);
      const progress = (_f: number, label: string) => { st.textContent = label; };
      let loaded: Loaded;
      if (sniff.format === 'wav' || sniff.format === 'aiff') {
        st.textContent = 'Decoding losslessly and analyzing…';
        loaded = await this.engine.request<'loaded'>({ type: 'loadEncoded', bytes, fileName: file.name }, [bytes], progress);
      } else {
        st.textContent = 'Decoding compressed audio…';
        const sha = await sha256Hex(bytes);
        const rate = sniff.sampleRate ?? 48000;
        const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: rate });
        const buf = await ctx.decodeAudioData(bytes);
        validateDecodedShape(buf.numberOfChannels, buf.sampleRate, buf.length);
        const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => new Float32Array(buf.getChannelData(i)));
        st.textContent = 'Analyzing…';
        loaded = await this.engine.request<'loaded'>({
          type: 'loadPcm', channels, sampleRate: buf.sampleRate, fileName: file.name, fileSize: file.size, format: sniff.format, sha256: sha,
        }, channels.map((c) => c.buffer), progress);
      }
      this.onLoaded(loaded);
    } catch (err) {
      this.loadError(err instanceof Error ? `Could not load this file: ${err.message}` : 'Could not load this file.');
    } finally {
      this.busyLoading = false;
      $<HTMLButtonElement>('choose-file').disabled = false;
    }
  }

  private onLoaded(res: Loaded): void {
    this.info = res.info;
    this.before = res.analysis;
    this.after = null;
    const st = $('load-status');
    st.className = 'status is-ok';
    st.textContent = `Loaded ${res.info.fileName}.`;

    const bufA = this.player.makeBuffer(res.channels, res.info.sampleRate);
    this.player.setOriginal(bufA);
    this.wave.setBefore({ channels: res.channels, sampleRate: res.info.sampleRate });
    this.wave.setCeiling(this.store.params.truePeakCeilingDb);
    $('wave').setAttribute('aria-label',
      `Waveform of ${res.info.fileName}, ${fmtTime(res.info.durationSec)}, ${res.info.numChannels === 2 ? 'stereo' : 'mono'}. Detailed measurements are in the table below.`);

    this.renderFileInfo(res.info);
    for (const id of ['analyze-panel', 'adjust-panel', 'preview-panel', 'save-panel']) $(id).hidden = false;
    $('qc').hidden = true;
    this.setStep('analyze');
    this.renderStats();
    this.syncControls();
    this.tick();

    const a = res.analysis;
    announce(`Analysis complete. Integrated loudness ${fmtDb(a.integratedLufs, 1, 'LUFS')}, true peak ${fmtDb(a.truePeakDb, 1, 'dBTP')}, balance ${describeBalance(a.balanceLu)}. Preview is rendering.`);
    if (res.info.numChannels === 2 && a.correlation < -0.3) {
      announce('Warning: the channels appear to be out of phase. Consider inverting right-channel polarity.');
    }
    this.scheduleRender(0);
  }

  private renderFileInfo(info: SourceInfo): void {
    const dl = $('file-info');
    clear(dl);
    const row = (k: string, v: string) => dl.append(h('div', {}, h('dt', {}, k), h('dd', {}, v)));
    row('File', info.fileName);
    row('Format', `${info.format.toUpperCase()}${info.lossless ? ' (lossless)' : ' (lossy)'}`);
    row('Resolution', `${info.bitDepth ? `${info.bitDepth}-bit${info.floatingPoint ? ' float' : ''}` : 'decoded to 32-bit float'} · ${info.sampleRate.toLocaleString('en-US')} Hz`);
    row('Channels', info.numChannels === 2 ? 'Stereo' : 'Mono');
    row('Duration', fmtTime(info.durationSec));
    row('Size', fmtBytes(info.fileSizeBytes));
    row('SHA-256', info.sha256 ? `${info.sha256.slice(0, 16)}…` : 'n/a');
    dl.hidden = false;
    const warn = $('source-warnings');
    clear(warn);
    for (const w of info.warnings) warn.append(h('li', { class: 'note-warn' }, w));
    warn.hidden = info.warnings.length === 0;
  }

  private setStep(step: 'load' | 'analyze' | 'adjust' | 'preview' | 'save'): void {
    const order = ['load', 'analyze', 'adjust', 'preview', 'save'];
    document.querySelectorAll<HTMLLIElement>('.steps li').forEach((li) => {
      const idx = order.indexOf(li.dataset.step ?? '');
      if (li.dataset.step === step) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
      li.classList.toggle('is-done', idx < order.indexOf(step));
    });
  }

  // ───────────────────────────── Stats ─────────────────────────────
  private renderStats(): void {
    const b = this.before;
    if (!b) return;
    const a = this.after;
    const tbody = $('stats-body');
    clear(tbody);
    const row = (label: string, f: (x: Analysis) => string) =>
      tbody.append(h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, f(b)), h('td', {}, a ? f(a) : 'rendering…')));
    row('Integrated loudness', (x) => fmtDb(x.integratedLufs, 1, 'LUFS'));
    row('Short-term max', (x) => fmtDb(x.shortTermMaxLufs, 1, 'LUFS'));
    row('Loudness range', (x) => `${x.loudnessRangeLu.toFixed(1)} LU`);
    row('True peak', (x) => fmtDb(x.truePeakDb, 2, 'dBTP'));
    row('Sample peak', (x) => fmtDb(x.samplePeakDb, 2, 'dBFS'));
    if (b.numChannels === 2) {
      row('Balance (L − R)', (x) => `${fmtDb(x.balanceLu, 2, 'LU')} · ${describeBalance(x.balanceLu)}`);
      row('Left / right loudness', (x) => `${fmtDb(x.channels[0]!.loudnessLufs, 1)} / ${fmtDb(x.channels[1]!.loudnessLufs, 1)} LUFS`);
      row('Phase correlation', (x) => x.correlation.toFixed(2));
    }
    row('DC offset', (x) => x.channels.map((c) => `${(c.dcOffset * 100).toFixed(3)} %`).join(' / '));
    row('Clip events', (x) => String(x.totalClipEvents));
    row('Sample rate', (x) => `${x.sampleRate.toLocaleString('en-US')} Hz`);

    const pos = (lu: number) => `${50 - (Math.max(-6, Math.min(6, Number.isFinite(lu) ? lu : 0)) / 6) * 50}%`;
    $('bal-dot-before').style.left = pos(b.balanceLu);
    const da = $('bal-dot-after');
    da.hidden = !a;
    if (a) da.style.left = pos(a.balanceLu);
    $('balance-text').textContent = b.numChannels === 1
      ? 'Mono source — balance does not apply.'
      : `Original: ${describeBalance(b.balanceLu)}.${a ? ` Processed: ${describeBalance(a.balanceLu)}.` : ''}`;
  }

  // ───────────────────────────── Waveform ─────────────────────────────
  private setupWaveform(): void {
    document.querySelectorAll<HTMLInputElement>('input[name="wave-layer"]').forEach((r) =>
      r.addEventListener('change', () => { if (r.checked) this.wave.setLayer(r.value as Layer); }));
    const scroll = $<HTMLInputElement>('scroll');
    const syncScroll = () => {
      const v = this.wave.viewRange;
      const zoomed = v.end - v.start < 0.999;
      scroll.hidden = !zoomed;
      $('scroll-label').hidden = !zoomed;
      if (zoomed) scroll.value = String(Math.round((v.start / Math.max(1e-9, 1 - (v.end - v.start))) * 1000));
    };
    $('zoom-in').addEventListener('click', () => { this.wave.zoom(2, this.player.currentTime() / Math.max(1e-9, this.player.duration)); syncScroll(); });
    $('zoom-out').addEventListener('click', () => { this.wave.zoom(0.5); syncScroll(); });
    $('zoom-fit').addEventListener('click', () => { this.wave.fit(); syncScroll(); });
    scroll.addEventListener('input', () => this.wave.scrollTo(Number(scroll.value) / 1000));

    const canvas = $('wave-overlay');
    let dragging = false;
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      canvas.setPointerCapture(e.pointerId);
      this.player.seek(this.wave.timeAt(e.clientX));
      this.tick();
    });
    canvas.addEventListener('pointermove', (e) => { if (dragging) { this.player.seek(this.wave.timeAt(e.clientX)); this.tick(); } });
    canvas.addEventListener('pointerup', () => { dragging = false; });

    const seek = $<HTMLInputElement>('seek');
    seek.addEventListener('input', () => { this.player.seek((Number(seek.value) / 1000) * this.player.duration); this.tick(); });
  }

  private tick = (): void => {
    const t = this.player.currentTime();
    const d = this.player.duration;
    this.wave.setPlayhead(t);
    const seek = $<HTMLInputElement>('seek');
    if (document.activeElement !== seek) seek.value = String(d ? Math.round((t / d) * 1000) : 0);
    const txt = `${fmtTime(t)} / ${fmtTime(d)}`;
    $('time-readout').textContent = txt;
    seek.setAttribute('aria-valuetext', `${fmtTime(t)} of ${fmtTime(d)}`);
    if (this.player.playing) this.rafId = requestAnimationFrame(this.tick);
  };

  // ───────────────────────────── Controls ─────────────────────────────
  private bindPair(rangeId: string, range: { min: number; max: number; step: number }, key: keyof EditParams): void {
    const r = $<HTMLInputElement>(rangeId);
    const n = $<HTMLInputElement>(`${rangeId}-num`);
    for (const el of [r, n]) { el.min = String(range.min); el.max = String(range.max); el.step = String(range.step); }
    r.addEventListener('input', () => this.store.update({ [key]: Number(r.value) } as Partial<EditParams>, key));
    n.addEventListener('change', () => {
      const v = Number(n.value);
      if (n.value.trim() === '' || !Number.isFinite(v)) { n.value = String(this.store.params[key]); return; }
      this.store.update({ [key]: v } as Partial<EditParams>);
    });
  }

  private setupControls(): void {
    const presetSel = $<HTMLSelectElement>('preset');
    for (const p of PRESETS) {
      presetSel.append(h('option', { value: p.id }, p.id === 'off' || p.id === 'custom' ? p.label : `${p.label} — ${p.targetLufs} LUFS / ${p.truePeakCeilingDb} dBTP`));
    }
    presetSel.addEventListener('change', () => {
      const p = presetById(presetSel.value as PresetId);
      const patch: Partial<EditParams> = { preset: p.id };
      if (p.id !== 'custom' && p.id !== 'off') { Object.assign(patch, { targetLufs: p.targetLufs, truePeakCeilingDb: p.truePeakCeilingDb }); }
      this.store.update(patch);
    });

    document.querySelectorAll<HTMLInputElement>('input[name="balance-mode"]').forEach((r) =>
      r.addEventListener('change', () => { if (r.checked) this.store.update({ balanceMode: r.value as BalanceMode }); }));

    this.bindPair('manual-balance', RANGES.manualBalanceDb, 'manualBalanceDb');
    this.bindPair('target-lufs', RANGES.targetLufs, 'targetLufs');
    this.bindPair('ceiling', RANGES.truePeakCeilingDb, 'truePeakCeilingDb');
    this.bindPair('release', RANGES.limiterReleaseMs, 'limiterReleaseMs');

    // Editing the target or ceiling on a named preset switches to Custom (keeps the preset honest).
    for (const id of ['target-lufs', 'target-lufs-num', 'ceiling', 'ceiling-num']) {
      $(id).addEventListener(id.endsWith('num') ? 'change' : 'input', () => {
        const p = this.store.params;
        const ref = presetById(p.preset);
        if (p.preset !== 'custom' && p.preset !== 'off' && (p.targetLufs !== ref.targetLufs || p.truePeakCeilingDb !== ref.truePeakCeilingDb)) {
          this.store.update({ preset: 'custom' }, id.replace('-num', ''));
        }
      });
    }

    const bindCheck = (id: string, key: keyof EditParams) =>
      $<HTMLInputElement>(id).addEventListener('change', (e) => this.store.update({ [key]: (e.target as HTMLInputElement).checked } as Partial<EditParams>));
    bindCheck('dc-removal', 'dcRemoval');
    bindCheck('invert-right', 'invertRightPolarity');
    bindCheck('limiter', 'limiterEnabled');

    $<HTMLSelectElement>('channel-mode').addEventListener('change', (e) =>
      this.store.update({ channelMode: (e.target as HTMLSelectElement).value as ChannelMode }));

    for (const [id, key] of [['fade-in', 'fadeInMs'], ['fade-out', 'fadeOutMs']] as const) {
      const el = $<HTMLInputElement>(id);
      el.min = String(RANGES.fadeMs.min); el.max = String(RANGES.fadeMs.max); el.step = String(RANGES.fadeMs.step);
      el.addEventListener('change', () => {
        const v = Number(el.value);
        if (el.value.trim() === '' || !Number.isFinite(v)) { el.value = String(this.store.params[key]); return; }
        this.store.update({ [key]: v } as Partial<EditParams>);
      });
    }

    $('undo').addEventListener('click', () => this.store.undo());
    $('redo').addEventListener('click', () => this.store.redo());
    $('reset').addEventListener('click', () => { this.store.reset(); announce('All settings reset to defaults.'); });
  }

  private syncControls(): void {
    const p = this.store.params;
    const set = (id: string, v: number) => {
      const r = $<HTMLInputElement>(id), n = $<HTMLInputElement>(`${id}-num`);
      if (document.activeElement !== r) r.value = String(v);
      if (document.activeElement !== n) n.value = String(v);
    };
    $<HTMLSelectElement>('preset').value = p.preset;
    $('preset-desc').textContent = presetById(p.preset).description;
    const normalizing = p.preset !== 'off';
    for (const id of ['target-lufs', 'target-lufs-num']) $<HTMLInputElement>(id).disabled = !normalizing;
    set('target-lufs', p.targetLufs);
    set('ceiling', p.truePeakCeilingDb);
    set('release', p.limiterReleaseMs);
    for (const id of ['release', 'release-num']) $<HTMLInputElement>(id).disabled = !p.limiterEnabled;
    set('manual-balance', p.manualBalanceDb);
    const stereo = (this.info?.numChannels ?? 2) === 2;
    for (const id of ['manual-balance', 'manual-balance-num']) $<HTMLInputElement>(id).disabled = !stereo || p.balanceMode !== 'manual';
    $<HTMLInputElement>(`bal-${p.balanceMode}`).checked = true;
    document.querySelectorAll<HTMLInputElement>('input[name="balance-mode"], #channel-mode, #invert-right')
      .forEach((el) => { (el as HTMLInputElement).disabled = !stereo; });
    $<HTMLInputElement>('dc-removal').checked = p.dcRemoval;
    $<HTMLInputElement>('invert-right').checked = p.invertRightPolarity;
    $<HTMLInputElement>('limiter').checked = p.limiterEnabled;
    $<HTMLSelectElement>('channel-mode').value = p.channelMode;
    const fi = $<HTMLInputElement>('fade-in'), fo = $<HTMLInputElement>('fade-out');
    if (document.activeElement !== fi) fi.value = String(p.fadeInMs);
    if (document.activeElement !== fo) fo.value = String(p.fadeOutMs);
    $<HTMLButtonElement>('undo').disabled = !this.store.canUndo;
    $<HTMLButtonElement>('redo').disabled = !this.store.canRedo;
    this.wave.setCeiling(p.truePeakCeilingDb);
  }

  // ───────────────────────────── Render (preview) ─────────────────────────────
  private scheduleRender(delay = 300): void {
    if (!this.info) return;
    if (this.renderTimer) clearTimeout(this.renderTimer);
    $('render-label').textContent = 'Settings changed — updating preview…';
    this.renderTimer = setTimeout(() => void this.doRender(), delay);
  }

  private async doRender(): Promise<void> {
    if (this.rendering) { this.renderQueued = true; return; }
    this.rendering = true;
    const prog = $<HTMLProgressElement>('render-progress');
    const label = $('render-label');
    const params = this.store.params;
    try {
      const res = await this.engine.request<'rendered'>({ type: 'render', params }, [], (f, l) => { prog.value = f; label.textContent = l; });
      if (!this.renderQueued) this.applyRender(res);
    } catch (err) {
      label.textContent = `Preview failed: ${err instanceof Error ? err.message : 'unknown error'}`;
      alertUser(label.textContent);
    } finally {
      this.rendering = false;
      if (this.renderQueued) { this.renderQueued = false; void this.doRender(); }
    }
  }

  private applyRender(res: Rendered): void {
    this.after = res.analysis;
    const buf = this.player.makeBuffer(res.channels, res.sampleRate);
    this.player.setProcessed(buf);
    this.wave.setAfter({ channels: res.channels, sampleRate: res.sampleRate });
    this.updateLevelMatch();
    this.renderStats();
    $<HTMLProgressElement>('render-progress').value = 1;
    const a = res.analysis;
    const msg = `Preview ready: ${fmtDb(a.integratedLufs, 1, 'LUFS')}, true peak ${fmtDb(a.truePeakDb, 2, 'dBTP')}, balance ${describeBalance(a.balanceLu)}.`;
    $('render-label').textContent = msg;
    announce(msg);
    const notes = $('engine-notes');
    clear(notes);
    for (const w of res.stages.warnings) notes.append(h('li', { class: 'note-warn' }, w));
    if (res.stages.limiterMaxReductionDb > 0) {
      notes.append(h('li', {}, `Limiter: up to ${res.stages.limiterMaxReductionDb.toFixed(1)} dB reduction on ${res.stages.limiterActivePercent.toFixed(1)} % of samples. Gain applied: ${fmtDb(res.stages.normalizationGainDb, 1, 'dB')}. Balance correction: ${fmtDb(res.stages.balanceCorrectionDb, 2, 'dB')}.`));
    } else {
      notes.append(h('li', {}, `Gain applied: ${fmtDb(res.stages.normalizationGainDb, 1, 'dB')}. Balance correction: ${fmtDb(res.stages.balanceCorrectionDb, 2, 'dB')}. Limiter idle.`));
    }
    notes.hidden = false;
    this.setStep('preview');
  }

  private updateLevelMatch(): void {
    const on = $<HTMLInputElement>('level-match').checked;
    const b = this.before?.integratedLufs ?? NaN, a = this.after?.integratedLufs ?? NaN;
    this.player.setLevelMatch(on && Number.isFinite(a) && Number.isFinite(b) ? a - b : 0);
  }

  // ───────────────────────────── Transport ─────────────────────────────
  private updatePlayButton(): void {
    const btn = $('play');
    btn.textContent = this.player.playing ? 'Pause' : 'Play';
  }

  private async togglePlay(): Promise<void> {
    if (!this.info) return;
    this.player.ensureContext(this.info.sampleRate);
    if (this.player.playing) this.player.pause();
    else await this.player.play();
    this.updatePlayButton();
    cancelAnimationFrame(this.rafId);
    this.tick();
  }

  private toggleAb(): void {
    const b = !this.player.listenB;
    this.player.setListenB(b);
    const btn = $('ab');
    btn.setAttribute('aria-pressed', String(b));
    btn.classList.toggle('is-a', !b);
    $('ab-label').textContent = b ? 'Processed (B)' : 'Original (A)';
    announce(b ? 'Listening to processed' : 'Listening to original');
  }

  private setupTransport(): void {
    $('play').addEventListener('click', () => void this.togglePlay());
    $('stop').addEventListener('click', () => { this.player.stop(); this.updatePlayButton(); this.tick(); });
    $('ab').addEventListener('click', () => this.toggleAb());
    $('level-match').addEventListener('change', () => this.updateLevelMatch());
    const vol = $<HTMLInputElement>('volume');
    vol.addEventListener('input', () => {
      this.player.setVolume(Number(vol.value) / 100);
      vol.setAttribute('aria-valuetext', `${vol.value} percent`);
    });
  }

  private setupKeyboard(): void {
    $<HTMLInputElement>('shortcuts-enabled').addEventListener('change', (e) => { this.shortcutsEnabled = (e.target as HTMLInputElement).checked; });
    document.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      const typing = t.closest('input, select, textarea, [contenteditable="true"]') !== null;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) this.store.redo(); else this.store.undo();
        return;
      }
      if (!this.shortcutsEnabled || typing || mod || e.altKey || !this.info) return;
      const onButton = t.closest('button, a, summary') !== null;
      if (e.key === ' ' && !onButton) { e.preventDefault(); void this.togglePlay(); }
      else if (e.key.toLowerCase() === 'a' && !onButton) { e.preventDefault(); this.toggleAb(); }
    });
  }

  // ───────────────────────────── Export ─────────────────────────────
  private setupExport(): void {
    const sync = () => {
      const bd = Number(document.querySelector<HTMLInputElement>('input[name="bit-depth"]:checked')?.value ?? 24) as BitDepth;
      const dither = $<HTMLInputElement>('dither');
      dither.disabled = bd === 32;
      const rateVal = $<HTMLSelectElement>('out-rate').value;
      this.exportOpts = {
        bitDepth: bd,
        dither: dither.checked,
        sampleRate: (rateVal === 'source' ? 'source' : Number(rateVal)) as ExportSampleRate,
        writeBroadcastWave: $<HTMLInputElement>('bwf').checked,
        title: $<HTMLInputElement>('meta-title').value,
        artist: $<HTMLInputElement>('meta-artist').value,
      };
    };
    $<HTMLInputElement>(`bd-${DEFAULT_EXPORT.bitDepth}`).checked = true;
    $<HTMLInputElement>('dither').checked = DEFAULT_EXPORT.dither;
    $<HTMLInputElement>('bwf').checked = DEFAULT_EXPORT.writeBroadcastWave;
    for (const sel of ['input[name="bit-depth"]', '#dither', '#out-rate', '#bwf', '#meta-title', '#meta-artist']) {
      document.querySelectorAll(sel).forEach((el) => el.addEventListener('input', sync));
      document.querySelectorAll(sel).forEach((el) => el.addEventListener('change', sync));
    }
    sync();
    $('export').addEventListener('click', () => { sync(); void this.doExport(); });
  }

  private async doExport(): Promise<void> {
    if (!this.info) return;
    const btn = $<HTMLButtonElement>('export');
    const prog = $<HTMLProgressElement>('export-progress');
    const label = $('export-label');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    prog.hidden = false;
    prog.value = 0;
    this.setStep('save');
    try {
      const res = await this.engine.request<'exported'>(
        { type: 'export', params: this.store.params, options: this.exportOpts }, [],
        (f, l) => { prog.value = f; label.textContent = l; },
      );
      this.deliver(res.wav, res.fileName, res.report);
    } catch (err) {
      label.textContent = `Export failed: ${err instanceof Error ? err.message : 'unknown error'}`;
      alertUser(label.textContent);
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }

  private deliver(wav: ArrayBuffer, fileName: string, report: QcReport): void {
    for (const u of this.downloadUrls) URL.revokeObjectURL(u);
    this.downloadUrls = [];
    const status = overallStatus(report.checks);
    const wavUrl = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    this.downloadUrls.push(wavUrl);
    const links = $('qc-downloads');
    clear(links);
    const wavLink = h('a', { href: wavUrl, download: fileName, class: 'btn btn-primary' }, `Download ${fileName} (${fmtBytes(wav.byteLength)})`);
    links.append(wavLink);
    if ($<HTMLInputElement>('save-report').checked) {
      const repName = fileName.replace(/\.wav$/, '_QC.json');
      const repUrl = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
      this.downloadUrls.push(repUrl);
      const repLink = h('a', { href: repUrl, download: repName, class: 'btn' }, `Download QC report (${repName})`);
      links.append(' ', repLink);
      repLink.click();
    }
    wavLink.click();

    const list = $('qc-list');
    clear(list);
    const icon: Record<string, string> = { pass: '✓', warn: '!', fail: '✕' };
    const word: Record<string, string> = { pass: 'Pass', warn: 'Warning', fail: 'Fail' };
    for (const c of report.checks) {
      list.append(h('li', { class: `qc-item is-${c.status}` },
        h('span', { class: 'qc-icon', 'aria-hidden': 'true' }, icon[c.status] ?? '?'),
        h('span', { class: 'qc-text' }, h('strong', {}, `${word[c.status]}: ${c.label}. `), c.detail)));
    }
    const fails = report.checks.filter((c) => c.status === 'fail').length;
    const warns = report.checks.filter((c) => c.status === 'warn').length;
    $('qc-summary').textContent = status === 'pass'
      ? 'All delivery checks passed. This master is ready for radio, streaming and broadcast submission.'
      : status === 'warn'
        ? `Ready, with ${warns} warning${warns === 1 ? '' : 's'} to review below.`
        : `${fails} check${fails === 1 ? '' : 's'} failed. Review before delivering.`;
    $('qc-summary').className = `qc-summary is-${status}`;
    $('qc').hidden = false;
    $('export-label').textContent = `Saved ${fileName}. Output SHA-256 ${report.outputSha256.slice(0, 16)}…`;
    $('qc-h').focus();
    announce(`Export complete. ${$('qc-summary').textContent}`);
  }
}
