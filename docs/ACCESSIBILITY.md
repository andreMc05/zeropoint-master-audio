# Accessibility: WCAG 2.2 AA / Section 508

Section 508 (revised, 2018) incorporates WCAG 2.0 AA. ZeroPoint targets WCAG 2.2 AA, which is a superset.

## Automated results
axe-core 4 (rule tags `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, section508, best-practice`), run in headless Chrome after loading audio, rendering, and exporting (QC visible):
* **Light theme: 0 violations, 53 rules passed**
* **Dark theme: 0 violations**

Run it yourself: see `e2e/README.md`.

## Conformance notes (key criteria)
| Criterion | How it's met |
|---|---|
| 1.1.1 Non-text content | Waveform canvas has `role="img"` + descriptive label; every value it shows is also in the measurements table. Decorative SVG is `aria-hidden`. |
| 1.3.1 Info & relationships | Real `<label>`s, `<fieldset>/<legend>` groups, table with `<caption>` and `scope`, heading hierarchy h1→h3, landmarks (header/main/footer). |
| 1.4.1 Use of colour | Status uses icon + word ("Pass/Warning/Fail") + colour. Balance dots differ in shape (circle vs square). Ceiling uses a dashed pattern. |
| 1.4.3 / 1.4.11 Contrast | All text ≥ 4.5:1, UI components ≥ 3:1, in both themes. |
| 1.4.4 / 1.4.10 Resize & reflow | rem units, fluid grid, single column at 320 px, no horizontal scroll except the data table container. |
| 1.4.12 Text spacing | No fixed heights on text containers. |
| 2.1.1 Keyboard | Everything is operable by keyboard. File chooser is a real button. Seek is a native range slider. Waveform zoom has buttons + scroll slider. |
| 2.1.4 Character key shortcuts | Single-key shortcuts (Space, A) can be **turned off**, are inactive while typing, and never fire on buttons. |
| 2.2.2 Pause/stop | Audio never autoplays; Play/Pause/Stop always available. |
| 2.4.1 Bypass blocks | "Skip to main content" link. |
| 2.4.3 / 2.4.7 Focus order & visible | DOM order = visual order; 3 px high-contrast focus ring. After export, focus moves to the QC heading. |
| 2.5.7 Dragging | Waveform drag-to-seek has single-pointer alternatives (click, slider). |
| 2.5.8 Target size | Controls ≥ 40 px tall (minimum 24 px). |
| 3.3.1 / 3.3.3 Error identification | Load/export errors are announced via `role="alert"` with a plain-language fix. Invalid number input reverts. |
| 4.1.2 Name, role, value | Native controls; A/B uses `aria-pressed`; sliders expose `aria-valuetext` ("1:23 of 3:45", "80 percent"); progress uses `<progress>`. |
| 4.1.3 Status messages | Polite live region announces analysis, preview and export results, debounced to avoid flooding. |

## Preferences honoured
* `prefers-color-scheme` (light/dark), `prefers-reduced-motion` (all transitions off), `forced-colors` (Windows High Contrast: system colours, borders kept).

## Manual test checklist (run before release)
- [ ] NVDA + Firefox and VoiceOver + Safari: load a file, hear the analysis summary, change preset, hear "Preview ready…", export, hear the QC summary.
- [ ] Keyboard only: complete the full workflow without a mouse.
- [ ] 200 % and 400 % zoom: no loss of content or function.
- [ ] Windows High Contrast mode: all controls visible.
- [ ] Re-run `e2e` axe audit after any UI change.
