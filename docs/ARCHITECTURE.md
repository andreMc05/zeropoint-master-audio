# Architecture

## 1. Goals → design decisions

| Requirement | Decision |
|---|---|
| Non-destructive | Immutable source held by the worker. Edits are a `EditParams` value object, and every render runs `render(source, params)` and allocates new buffers. Undo/redo stores params, never audio. |
| Radio/pro quality | In-house, float64-accumulating DSP with standards-based algorithms, measured on the **decoded output file**, not on intermediate floats. |
| Top security | No server and no upload: processing is 100 % client-side. Zero runtime dependencies. Strict CSP + Trusted Types. All input parsing is bounds-checked and validated by content. |
| Responsive UX | All decoding, DSP and encoding runs in a dedicated Web Worker. The UI thread only draws and plays. |
| Accessibility | Semantic HTML first. Canvas is decorative/supplementary, and every value it shows is also in a data table and live-region text. |

## 2. System context

```
┌──────────────────────────── Browser (single origin, no network I/O) ─────────────────────────────┐
│                                                                                                  │
│  UI thread                                         Engine Worker                                 │
│  ─────────                                         ─────────────                                 │
│  App (src/ui/app.ts) ── EngineClient ──postMessage──▶ engine.worker.ts                            │
│   ├─ ParamStore (undo/redo)          ◀──progress/result── └─ EngineSession (src/worker/engine.ts) │
│   ├─ WaveformView (canvas ×2)                               ├─ source: PcmAudio (frozen)          │
│   ├─ AbPlayer (Web Audio)                                   ├─ fingerprint: SHA-256 of PCM        │
│   └─ OfflineAudioContext (decode lossy formats only)        ├─ render cache (key = params JSON)   │
│                                                             └─ src/audio/* (pure DSP + codecs)    │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## 3. Modules

| Path | Responsibility | Depends on |
|---|---|---|
| `audio/types.ts` | Data contracts (`PcmAudio`, `EditParams`, `Analysis`, `QcReport`…) | — |
| `audio/constants.ts` | Limits, presets, ranges, defaults | types |
| `audio/sniff.ts` | Magic-byte format detection, extension cross-check, native-rate sniffing | — |
| `audio/pcmDecode.ts` | Bit-exact WAV/BWF/EXTENSIBLE + AIFF/AIFC decoders | constants |
| `audio/loudness.ts` | BS.1770-4 K-weighting, gating, momentary/short-term, LRA, per-channel | — |
| `audio/truePeak.ts` | 4× polyphase true-peak envelope (BS.1770-4 Annex 2) | — |
| `audio/analysis.ts` | Full technical analysis (peaks, RMS, DC, clips, correlation, balance) | loudness, truePeak |
| `audio/limiter.ts` | Offline look-ahead linked true-peak limiter | truePeak |
| `audio/resample.ts` | Rational polyphase Kaiser-sinc SRC | — |
| `audio/process.ts` | **The render pipeline** + balance decision + loudness lock | all DSP |
| `audio/wavEncode.ts` | WAV/BWF encoder, TPDF dither, metadata sanitising | constants |
| `audio/report.ts` | Delivery QC checks | constants |
| `audio/params.ts` | Trust-boundary validation of params/options, safe filenames | constants |
| `audio/hash.ts` | SHA-256 (Web Crypto) | — |
| `worker/engine.ts` | Session: load → analyze → render → export → verify | audio/* |
| `worker/engine.worker.ts` | Message loop, transfers buffers | engine |
| `worker/protocol.ts` / `client.ts` | Typed request/response, promise wrapper | — |
| `state/store.ts` | Param history with slider-drag coalescing | params |
| `ui/*` | DOM wiring, waveform, player, formatting | worker/client, state |
| `security/trustedTypes.ts` | Default TT policy (only same-origin JS worker URLs) | — |

**Rule:** `src/audio/**` must not touch the DOM, `window` or workers. That keeps it unit-testable in Node and reusable (CLI, server, or desktop wrappers later).

## 4. Render pipeline (`audio/process.ts`)

```
source (read-only)
  │ 1. DC removal: subtract per-channel mean; 2 ms raised-cosine de-click at edges if a shift occurred
  │ 2. Channel fix: stereo | swap | left→both | right→both | mono-sum; optional R polarity flip
  │ 3. Zero balance: per-channel gated loudness (BS.1770) → correction d; L ×10^(−d/40), R ×10^(+d/40)
  │      auto mode refuses if |d| > 12 LU or a channel is silent (that's a channel fault, not balance)
  │ 4. [export only] SRC to delivery rate (before loudness, so the measurement covers the final signal)
  │ 5. Loudness lock: gain = target − I; repeat {limit → measure} with a secant step (≤ 8 passes, ±0.05 LU)
  │ 6. True-peak limiter at (ceiling − 0.2 dB); output re-measured, inner ceiling tightened if needed
  │ 7. Fades (equal-power sin²)
  ▼
new PcmAudio  ──(export)──▶ dither + quantise ─▶ WAV bytes ─▶ decode back ─▶ analyze ─▶ QC checks
```

Determinism: no randomness in `render`, and dither is seeded from the source hash. Same file + same params ⇒ byte-identical WAV.

### Limiter gain computer
`required[n] = min(1, ceiling / tpEnv[n])` → sliding minimum over `[n−1, n+L+1]` (L = 1.5 ms look-ahead) → two cascaded box filters, total support ≤ L+2 (smooth attack that provably reaches the required gain by the peak) → exponential release (gain may only rise slowly). Since `g ≤ smoothed ≤ required` at every peak, the ceiling holds. Offline processing means look-ahead costs no latency.

## 5. Data flow & memory

* **Load (WAV/AIFF):** file `ArrayBuffer` is *transferred* to the worker → decoded → frozen source. A copy of the channels goes back to the UI for waveform/playback.
* **Load (FLAC/MP3/AAC/OGG):** the UI decodes with an `OfflineAudioContext` at the sniffed native rate, then transfers the PCM to the worker.
* **Preview:** the worker renders at the source rate and transfers a copy to the UI → `AudioBuffer` B. Requests are debounced 300 ms, and only the latest result is applied.
* **Export:** a fresh render (with SRC if requested) → encode → **decode the bytes back** → analyze → QC → transfer the WAV to the UI → Blob download.
* Peak memory ≈ 5–6 copies of the PCM. Limits (`constants.LIMITS`) cap input at 1 GB / ~15 min of 48 kHz stereo.

## 6. Message protocol (`worker/protocol.ts`)

| Request | Response |
|---|---|
| `loadEncoded {bytes, fileName}` | `loaded {info, analysis, channels}` |
| `loadPcm {channels, sampleRate, fileName, fileSize, format, sha256}` | `loaded` |
| `render {params}` | `rendered {channels, sampleRate, stages, analysis}` |
| `export {params, options}` | `exported {wav, fileName, report}` |
| any | `progress {fraction, label}` · `error {message}` |

The worker re-sanitises everything (`sanitizeParams` / `sanitizeExport`). It never trusts the UI.

## 7. Extension points

* **New preset:** add to `PRESETS` in `constants.ts` (and `docs/AUDIO-QUALITY.md`). The UI picks it up automatically.
* **New processing stage:** add a param to `EditParams` + `DEFAULT_PARAMS` + `sanitizeParams`, a stage in `render()`, a control in `index.html` + `app.ts`, and a non-destructive test case.
* **New output format (e.g. FLAC/RF64):** new encoder in `audio/`, a branch in `EngineSession.exportWav`, and a decoder for the verify step.
* **Batch / CLI:** `EngineSession` runs in Node unchanged (see `tests/engine.test.ts`).
* **Surround:** raise `LIMITS.maxChannels` and add BS.1770 channel weights (1.41 for Ls/Rs, LFE excluded) in `loudness.ts`.

## 8. Testing strategy

| Layer | Tool | What |
|---|---|---|
| DSP correctness | Vitest | EBU Tech 3341 vectors at 44.1/48/96 kHz, gating, true-peak, limiter, SRC aliasing/level |
| Codecs & hardening | Vitest | 24/32f round-trip, dither determinism, BWF fields, AIFF, 300-case fuzz, param sanitising |
| Invariants | Vitest | Source hash unchanged across every option combination; deterministic output |
| Independent check | Vitest + ffmpeg | `ebur128` reads exports on target and ≤ ceiling |
| End-to-end + a11y | Puppeteer + axe-core (`e2e/`) | Optional. The documented run in `docs/ACCESSIBILITY.md` reported 0 violations. It is not part of CI. |
