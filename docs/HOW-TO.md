# How to use ZeroPoint Audio

## The 60-second version
1. **Load:** click **Choose audio file…** (or drag one in). Use your lossless master (WAV/AIFF/FLAC) for best results.
2. **Analyze:** read the measurements table and the **Stereo balance** meter. A dot left of centre means the left channel is louder.
3. **Adjust:** leave **Auto zero** on. Pick a **Delivery target** (e.g. *Radio-ready master* or *Streaming*).
4. **Preview:** press **Play**, then **A/B** to compare. *Level-matched A/B* plays both at the same loudness so you hear balance and tone, not volume.
5. **Save:** choose **24-bit**, keep **Broadcast Wave metadata** on, and press **Save new master (WAV)**. Check the **Delivery quality check**: all green ✓ means ready.

Your original file is never changed. Every save creates a new file named like `Song_ZP_radio_24bit_48k.wav`.

## Choosing a delivery target

| Target | Integrated | True-peak ceiling | Use for |
|---|---|---|---|
| Radio-ready master (loud) | −10 LUFS | −1 dBTP | Sending a single to radio, DJs, promo pools |
| Streaming | −14 LUFS | −1 dBTP | Spotify, YouTube, Tidal, Amazon |
| Apple Music | −16 LUFS | −1 dBTP | Apple Music / Sound Check |
| Podcast | −16 LUFS | −1 dBTP | Spoken word |
| EBU R128 | −23 LUFS | −1 dBTP | European TV/radio broadcast |
| ATSC A/85 | −24 LKFS | −2 dBTP | US TV broadcast |
| Custom | your choice | your choice | Label/station-specific spec |
| No loudness change | — | safety only | Fix balance/DC only, keep level |

> Station and platform specs change. If a broadcaster gives you a spec sheet, choose **Custom** and enter their numbers.

**Tip:** if the QC says the limiter reduced peaks by more than 6 dB, the mix is being pushed hard. Use a lower target (e.g. −11 instead of −10) or master the mix louder first.

## Controls explained

**Balance correction**
* *Auto zero:* matches the perceived loudness of L and R. It refuses if the difference is over 12 LU or a channel is silent, because that's a broken channel, not a balance problem.
* *Manual trim:* positive values move the image right. Half goes to each side.
* *Off:* no balance change.

**Cleanup**
* *Remove DC offset:* recommended on. It removes the constant voltage bias that wastes headroom and causes clicks.
* *Channel fix:* repairs files where one side is dead or noisy (copy the good side to both), swapped channels, or need mono.
* *Invert right-channel polarity:* only if **Phase correlation** is negative (QC will warn). Out-of-phase material cancels on mono radio.

**Loudness & peak safety**
* *True-peak limiter:* keep on for delivery. It catches inter-sample peaks that would distort after MP3/AAC encoding or broadcast processing.
* *Limiter release:* 100 ms is a transparent default. Longer is smoother, shorter is louder but can pump.
* *Fades:* equal-power fades in milliseconds.

**Saving**
* *24-bit PCM:* the professional default for radio and mastering. *16-bit* is for CD/legacy (keep dither on). *32-bit float* is for further processing.
* *Sample rate:* keep the source unless the recipient specifies one. 48 kHz is the broadcast standard, and 44.1 kHz is CD/streaming.
* *Broadcast Wave metadata:* embeds a `bext` chunk with loudness values (EBU Tech 3285 v2) and a coding history that radio automation systems read.
* *QC report (.json):* full before/after measurements, settings, and SHA-256 of source and output, for your records or a client.

## Waveform
* **Before + after / Original / Processed:** pick which layers to show.
* Dashed amber lines = true-peak ceiling. Red ticks = clipped samples in the original.
* Click or drag on the waveform to seek. **+ / − / Fit** zooms, and a scroll slider appears when zoomed.

## Keyboard
Every control works from the keyboard (Tab / Shift+Tab, arrows on sliders and radio groups, Space/Enter on buttons).
* `Space`: play/pause (when focus isn't on a control)
* `A`: toggle original/processed
* `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`: undo/redo

You can turn off single-key shortcuts under **Keyboard shortcuts & accessibility options**.

## Troubleshooting

| Message | Fix |
|---|---|
| "File contents do not match its extension" | The file is mislabelled (e.g. an MP3 renamed .wav). Re-export it from your DAW. |
| "RF64 is not supported" | The file is over 4 GB. Split it or export a standard WAV. |
| "Audio is too long" | Over ~15 min of 48 kHz stereo. Process in sections. |
| "One channel is silent…" | Use *Channel fix → Copy left/right to both*. |
| "Target loudness could not be reached" | The mix can't get that loud under the ceiling. Lower the target. |
| Lossless source warning | You loaded an MP3/AAC/OGG. Use the original WAV/AIFF/FLAC for delivery. |
| No sound on Play | Check the monitor volume and system output. Some browsers need a click on the page first. |
