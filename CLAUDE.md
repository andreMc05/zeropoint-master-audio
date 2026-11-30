# CLAUDE.md

Context for Claude Code. Read `MEMORY.md` for invariants and decisions. This file is *how to work here*.

## Commands
```bash
npm run dev          # dev server :5173
npm test             # vitest (≈15 s; includes ffmpeg cross-check if ffmpeg exists)
npx vitest run tests/dsp.test.ts -t "true peak"   # single test — prefer this while iterating
npm run typecheck    # both tsconfigs
npm run verify       # typecheck + test + build + audit — run before declaring done
```

## Map (open only what you need)
* DSP change → `src/audio/process.ts` (pipeline) + the specific stage file + `tests/engine.test.ts`
* Metering → `src/audio/loudness.ts`, `truePeak.ts` + `tests/dsp.test.ts`
* New param → `types.ts` → `constants.ts` (DEFAULT_PARAMS, RANGES) → `params.ts` (sanitize) → `process.ts` → `index.html` + `ui/app.ts` (bind + sync) → test
* Export/format → `wavEncode.ts`, `worker/engine.ts › exportWav`, `report.ts`
* UI only → `index.html`, `src/ui/app.ts`, `src/styles.css`
* Security headers → `security-headers.ts` **and** `deploy/*` **and** `docs/SECURITY.md`

## Rules
* Never mutate input buffers in `src/audio/**`. Add a case to the non-destructive test when adding a stage.
* No `innerHTML`/eval/network/new runtime deps (see MEMORY invariants).
* Strict TS (`noUncheckedIndexedAccess`): use `x[i]!` in hot loops only after bounds are guaranteed.
* Hot loops: plain `for`, typed arrays, hoisted locals. No closures/array methods per sample.
* UI text: plain language, no colour-only meaning, update the live region for important state changes.
* After behaviour changes, update `MEMORY.md` (decision log + status) and the relevant doc.

## Definition of done
`npm run verify` green · new behaviour has a test · docs/MEMORY updated · for UI changes, `e2e/` run with 0 axe violations.
