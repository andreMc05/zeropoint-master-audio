# ZeroPoint Audio

**Non-destructive mono or stereo zero-balance, loudness and true-peak mastering. Local-first, so your audio never leaves the device.**

Load a mix, see exactly what's wrong (L/R imbalance, DC offset, clipping, loudness, inter-sample peaks), fix it with one setting change, A/B it level-matched, and save a **new** broadcast-ready WAV. The app checks the saved file against delivery specs before you hand it over.

| | |
|---|---|
| **Non-destructive** | The user's file is never written. Edits are parameters, and every render starts again from the working copy held in memory. On compressed files, non-finite samples are zeroed in that copy before it becomes the source, and that working copy is what gets fingerprinted. Export checks that fingerprint again. The file SHA-256 is taken at load, stored, used to seed dither, and written into the WAV comment. |
| **Zero balance** | Measures each channel's BS.1770 loudness (perceptual, not raw RMS) and splits the correction ±½ across L/R so overall level is kept. |
| **Metering and export** | ITU-R BS.1770-4 / EBU R128 metering; 4× oversampled look-ahead true-peak limiter; iterative "loudness lock" to ±0.05 LU; ≥100 dB SRC; seeded TPDF dither; 24-bit / 32-float BWF with EBU loudness metadata. |
| **Verified** | Matches EBU Tech 3341 test vectors. Exports are cross-checked with ffmpeg's independent `ebur128` meter, which reads them on target and at or below the ceiling. |
| **Secure** | No network calls, strict CSP with Trusted Types, magic-byte validation, bounds-checked parsers, fuzz-tested, zero runtime dependencies. |
| **Accessible** | WCAG 2.2 AA / Section 508: full keyboard support, screen-reader announcements, no colour-only meaning, high-contrast and reduced-motion support. The documented axe-core run in [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md) reported 0 violations. That audit is optional under `e2e/` and is not part of CI. |

## Quick start

```bash
nvm use            # Node 22 (>= 20.19)
npm ci
npm run dev        # http://127.0.0.1:5173
```

Production:

```bash
npm run verify     # typecheck + 30 tests + build + dependency audit
npm run preview    # serves dist/ with production security headers at http://127.0.0.1:4173
```

Deploy `dist/` to any static HTTPS host and copy the headers from `deploy/` (nginx or `_headers`).

## Documentation

| Doc | For |
|---|---|
| [docs/HOW-TO.md](docs/HOW-TO.md) | Users: step-by-step workflow, presets, troubleshooting |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Engineers: system design, DSP pipeline, data flow, extension points |
| [docs/AUDIO-QUALITY.md](docs/AUDIO-QUALITY.md) | Standards, algorithms, verification evidence |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model and controls |
| [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md) | WCAG 2.2 AA / Section 508 conformance notes |
| [MEMORY.md](MEMORY.md) | Project memory: decisions, invariants, status (for humans and AI assistants) |
| [CLAUDE.md](CLAUDE.md) · [docs/CLAUDE-EFFICIENCY.md](docs/CLAUDE-EFFICIENCY.md) | Working with Claude Code efficiently |
| [docs/CURSOR.md](docs/CURSOR.md) · `.cursor/rules/` | Working with Cursor efficiently |

## Project layout

```
src/audio/        Pure DSP + codecs (no DOM). Unit-tested in Node.
src/worker/       Engine session + Web Worker wrapper + typed protocol + client
src/state/        Parameter store with undo/redo (edit history = params, never audio)
src/ui/           DOM, waveform canvas, A/B player
src/security/     Trusted Types policy
tests/            Vitest: DSP, codecs, hardening, non-destructive, ffmpeg cross-check
e2e/              Optional headless-Chrome flow + axe-core audit
deploy/           nginx / static-host security headers
```

## Browser support

Current Chrome, Edge, Firefox and Safari, served over HTTPS or localhost (Web Crypto and module workers need a secure context).
