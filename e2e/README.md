# End-to-end + accessibility audit (optional)

Runs the full workflow in real Chrome **under the production CSP**: load → preview → play → A/B → preset change → undo → export → QC, then an axe-core WCAG 2.2 AA / Section 508 audit.

```bash
# 1. from the repo root
npm run build && npm run preview          # serves http://127.0.0.1:4173

# 2. in another terminal
cd e2e && npm install
# make a test file: 30 s stereo, left channel +3 dB
ffmpeg -f lavfi -i "anoisesrc=d=30:c=pink:r=48000:a=0.25" -af "aformat=channel_layouts=stereo,pan=stereo|c0=1.41*c0|c1=c1" -c:a pcm_s24le test_imbalanced.wav
CHROME_PATH="/path/to/chrome" node run.mjs http://127.0.0.1:4173/ test_imbalanced.wav
CHROME_PATH="/path/to/chrome" node dark.mjs test_imbalanced.wav    # dark theme + tab order
```

Expected: `QC SUMMARY: All delivery checks passed`, `"violations": []`, `CONSOLE PROBLEMS (app): []`.
