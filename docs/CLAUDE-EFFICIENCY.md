# Using Claude efficiently on this repo

These are habits that cut tokens, time and rework when working with Claude (Claude Code, claude.ai, or the API).

## 1. Let the repo carry the context
* `CLAUDE.md` loads automatically in Claude Code: commands, file map, rules, definition of done.
* `MEMORY.md` holds the *why*. Point Claude at it ("read MEMORY.md first") instead of re-explaining decisions.
* Keep both short. Long context files cost tokens on every turn.

## 2. Ask precisely
Good:
> In `src/audio/limiter.ts`, add a `lookaheadMs` param (1–5 ms) through `EditParams` → `sanitizeParams` → UI slider. Follow the "New param" path in CLAUDE.md. Add a test that 5 ms still holds the ceiling.

Weak:
> Make the limiter better.

Name the files, the acceptance test, and the constraint. Claude then reads 3 files instead of 30.

## 3. Scope the reads
* Prefer `npx vitest run <file> -t "<name>"` over the full suite while iterating.
* Ask for diffs/edits, not whole-file rewrites.
* For big questions ("how does export work?"), start with `docs/ARCHITECTURE.md §4–6`, which is cheaper than reading code.

## 4. Use plan → implement → verify
1. *Plan:* "Propose the change and list files touched; don't edit yet." Do this for anything touching `process.ts` or the protocol.
2. *Implement:* approve or adjust, then let it edit.
3. *Verify:* "Run `npm run verify` and fix failures." Claude Code can run it itself.

## 5. Guard the invariants in the prompt
For DSP work, append: *"Keep src/audio pure and non-destructive; add a non-destructive test case."* This prevents the most expensive class of regressions.

## 6. Session hygiene
* One task per session. Use `/clear` between unrelated tasks to stop stale context costing tokens.
* Use `/compact` on long sessions and ask Claude to update MEMORY.md before ending, so the next session starts warm.
* Put reusable prompts in `.claude/commands/` (e.g. a `/verify` or `/new-preset` command).

## 7. Model choice
* Fast/cheap model: docs, CSS tweaks, test scaffolding, renames.
* Strongest model: DSP algorithms, limiter/loudness logic, security review, performance work.

## 8. Permissions
`.claude/settings.json` pre-allows the safe, frequent commands (test, typecheck, build) and denies network-y or destructive ones. That reduces approval prompts without widening risk.
