# Using Cursor efficiently on this repo

## What's already configured
`.cursor/rules/` contains project rules that Cursor attaches automatically:

| Rule | Applies | Purpose |
|---|---|---|
| `00-project.mdc` | always | Stack, invariants, definition of done |
| `10-dsp.mdc` | `src/audio/**`, `src/worker/**` | Non-destructive, performance, validation, fuzzing |
| `20-ui-a11y.mdc` | `index.html`, `src/ui/**`, `styles.css` | Safe DOM, WCAG 2.2 AA, announcements |
| `30-tests.mdc` | `tests/**` | Deterministic signals, standards-based asserts |

Scoped rules load only when matching files are in context, so you aren't paying for DSP rules while editing CSS.

## Workflow tips
1. **Use `@` references, not open tabs.** `@MEMORY.md @src/audio/process.ts @tests/engine.test.ts` gives the agent exactly what it needs.
2. **Agent mode for multi-file features.** Paste the "New param" path from `CLAUDE.md` into the prompt, or reference `@CLAUDE.md`.
3. **Inline edit (Cmd/Ctrl+K) for local changes.** Tweaking a formula or a CSS rule doesn't need agent mode.
4. **Make the agent run tests.** End prompts with "then run `npx vitest run tests/engine.test.ts` and fix failures."
5. **Ignore build output.** `.cursorignore` excludes `dist/`, `node_modules/`, and test audio so indexing stays fast and relevant.
6. **Keep MEMORY.md current.** Ask the agent to append to the decision log after any behavioural change. Future sessions (yours or a teammate's) start with the right context.
7. **Review DSP diffs yourself.** For `limiter.ts`, `loudness.ts`, `truePeak.ts` and `process.ts`, read the diff and confirm the Tech 3341 and ffmpeg tests still pass before accepting.

## Prompt templates
**New preset**
> Add a delivery preset "BBC iPlayer: −23 LUFS / −1 dBTP" to `@src/audio/constants.ts` PRESETS, update the table in `@docs/HOW-TO.md` and `@docs/AUDIO-QUALITY.md`. No other changes.

**Bug**
> Repro: <steps>. Expected: <x>. Actual: <y>. Find the root cause in `@src/audio/…`, write a failing test first in `@tests/…`, then fix. Keep invariants in `@MEMORY.md`.

**Perf**
> Profile `render()` for a 5-min 48 kHz stereo signal (add a temporary test). Optimise the slowest stage without changing output bytes (assert hash equality before/after).
