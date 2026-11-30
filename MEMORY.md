# MEMORY.md: project memory

> Read this first, whether you're a human or an AI assistant. It's the durable context that keeps decisions from being re-litigated.
> Update the **Decision log** and **Status** whenever you change behaviour. Keep it under ~200 lines.

## What this is
ZeroPoint Audio: browser-based, local-first tool to **load → visualize → zero-balance → preview → save** an audio file **non-destructively**, producing radio/broadcast-grade masters. Owner: Andre McGruder.

## Invariants (never break these)
1. **Non-destructive.** `src/audio/**` never mutates its input. Every stage allocates. The worker's source is frozen and fingerprinted, and export re-verifies the fingerprint. Test: `tests/engine.test.ts › Non-destructive guarantee`.
2. **QC measures the real file.** Export decodes its own WAV bytes and analyzes *that*.
3. **No network.** No fetches, CDNs, fonts or analytics. Audio never leaves the device.
4. **No HTML strings.** No `innerHTML` etc. Trusted Types will throw in production.
5. **Zero runtime deps.** Dev deps pinned exactly.
6. **`src/audio` is pure.** No DOM/worker globals, so it stays Node-testable.
7. **Deterministic renders.** Same input + params ⇒ identical bytes (seeded dither).
8. **Accessibility is a release gate.** axe 0 violations, full keyboard, every visual value also exposed as text.

## Key numbers
| Thing | Value | Where |
|---|---|---|
| Limiter internal margin | 0.2 dB under ceiling | `process.ts LIMITER_MARGIN_DB` |
| Loudness lock tolerance | ±0.05 LU (QC tolerance ±0.5; ATSC ±2) | `process.ts`, `report.ts` |
| Auto-balance max | 12 LU (refuses above) | `constants.ts` |
| Limiter warn | > 6 dB GR | `constants.ts` |
| Input caps | 1 GiB, ~15 min @48k stereo, ≤2 ch, 8–192 kHz | `constants.LIMITS` |
| Look-ahead | 1.5 ms | `limiter.ts` |
| SRC stopband | 100 dB | `resample.ts` |

## Decision log
| Date | Decision | Why |
|---|---|---|
| 2026-11-22 | Client-side only (Vite + TS, no framework) | Privacy of unreleased audio, smallest attack surface, no server cost |
| 2026-11-22 | Own WAV/AIFF decoder instead of `decodeAudioData` | Browser decoder resamples to the context rate and hides bit depth |
| 2026-11-22 | Balance by per-channel BS.1770 gated loudness, split ±½ | Perceptual, ignores silence, preserves overall level |
| 2026-11-22 | Auto-balance refuses > 12 LU / silent channel | That's a channel fault; suggest channel fix instead of a huge gain |
| 2026-11-22 | Limiter margin raised 0.05 → 0.2 dB | ffmpeg `ebur128` read −0.9 dBTP on a −1.0 ceiling at 0.05 |
| 2026-11-22 | Secant loudness lock (≤ 8 passes) | Plain gain-error iteration missed −10 LUFS by 0.34 LU under heavy limiting |
| 2026-11-22 | BWF v2 `bext` on by default | Radio automation reads loudness + coding history |
| 2026-11-22 | Flat TPDF dither, no noise shaping | Stations re-process; shaped noise can be amplified |
| 2026-11-22 | Trusted Types `default` policy | Vite's worker URL needs a TrustedScriptURL; policy allows same-origin .js only |
| 2026-11-22 | `upgrade-insecure-requests` only on HTTPS deploys | Breaks http://127.0.0.1 preview |

## Status
* v1.0.0 complete: load (WAV/BWF/AIFF/FLAC/MP3/M4A/OGG), analysis, waveform with zoom, zero balance, DC, channel fix, polarity, presets, loudness lock, TP limiter, fades, level-matched A/B, undo/redo, 16/24/32f export, SRC, BWF, QC report.
* Tests: 30 Vitest (incl. ffmpeg cross-check) + e2e/axe all green.

## Backlog / ideas (not started)
* RF64 for > 4 GB; FLAC export
* Loudness-over-time graph and spectrum/vectorscope views
* Batch mode (folder in → folder out) via `EngineSession` in Node or a desktop wrapper
* Surround (5.1) with BS.1770 weights
* Optional noise-shaped dither for CD-only delivery
* Installable PWA (offline) with a service worker; needs a CSP review

## Gotchas
* `vite.config.ts` imports `./security-headers.ts` *with* extension (native config loader).
* Two tsconfigs: `tsconfig.json` (browser `src`) and `tsconfig.node.json` (tests). `npm run typecheck` runs both.
* `AudioContext({sampleRate})` may be rejected by some browsers. The player falls back to the default rate (preview only, export unaffected).
* `canvas` sizing uses devicePixelRatio and a ResizeObserver. Don't set width/height in CSS *and* attributes elsewhere.
