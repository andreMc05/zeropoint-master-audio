# Audio quality: standards, algorithms, evidence

## Standards implemented
| Standard | Where |
|---|---|
| ITU-R BS.1770-4 (K-weighting, gating, true-peak Annex 2) | `loudness.ts`, `truePeak.ts` |
| EBU R128, Tech 3341 (meter), Tech 3342 (LRA) | `loudness.ts` |
| EBU Tech 3285 v2 (Broadcast Wave `bext` with loudness) | `wavEncode.ts` |
| ATSC A/85 target | preset |
| Microsoft WAVE_FORMAT_EXTENSIBLE | `wavEncode.ts`, `pcmDecode.ts` |

## Signal-path guarantees
* **Precision:** float32 samples, float64 accumulators and filter state everywhere.
* **Lossless in, lossless through:** WAV/AIFF decoded by our bit-exact parser at the native rate (the browser decoder would resample). FLAC is decoded by the browser at its native rate (sniffed from STREAMINFO).
* **No hidden resampling:** preview and export use the source rate unless you choose a delivery rate.
* **SRC (when chosen):** exact rational polyphase, Kaiser-windowed sinc, ≥ 100 dB stopband, transition band of 4.5 % of the lower rate ending at its Nyquist (44.1 k: flat to ~20 kHz). Tests confirm 1 kHz level within 0.01 dB and a 23 kHz tone rejected > 90 dB at 48→44.1 k.
* **True-peak limiter:** linked stereo (no image shift), 1.5 ms look-ahead, smooth two-stage attack, programme-safe release. Internal ceiling 0.2 dB under target, so independent meters with different interpolators also read ≤ ceiling. The output is verified after limiting.
* **Loudness lock:** secant iteration so the final file lands within ±0.05 LU of target even when limiting compresses loudness growth.
* **Zero balance:** per-channel *gated K-weighted* loudness, so it matches perceived level and ignores silence. Plain RMS would be skewed by sub-bass and quiet passages.
* **Dither:** TPDF ±1 LSB, applied only when quantising to integer. Seeded, so renders are reproducible.
* **QC on the real file:** the WAV bytes are decoded back and re-measured. What QC reports is exactly what you deliver.

## Verification evidence (automated, `npm test`)
| Test | Result |
|---|---|
| Tech 3341 stereo 1 kHz @ −23 dBFS at 44.1/48/96 kHz | −23.0 LUFS (±0.1); momentary and short-term within 0.1 |
| −33 dBFS vector | −33.0 LUFS |
| Relative-gate vector (−36/−23/−36) | −23.0 ±0.1 |
| fs/4 sine at 45° (sample peak −3.01 dB) | true peak ≈ 0.0 dBTP |
| 3 dB left-heavy programme → streaming preset | balance < 0.1 LU, −14.0 ±0.1 LUFS, ≤ −1 dBTP |
| Radio preset −10 LUFS | on target ±0.1, ≤ −1 dBTP |
| **ffmpeg `ebur128` independent meter**, presets −14/−10/−23 | integrated within 0.2 LU of target; true peak ≤ ceiling |
| Browser e2e: 3 dB left-heavy WAV | ffmpeg reads output L = R = −17.0 LUFS, I = −14.0 LUFS |

## Known limits
* Mono and stereo only (surround needs BS.1770 channel weights; see ARCHITECTURE §7).
* WAV output ≤ 4 GB (no RF64). No FLAC/MP3 output; deliver WAV and let the platform encode.
* Mono sources are measured per BS.1770 as a single channel (no +3 dB "dual-mono" adjustment), matching how streaming platforms measure.
* Dither is flat TPDF (no noise shaping). This is deliberate: noise-shaped dither can misbehave when stations re-process.
