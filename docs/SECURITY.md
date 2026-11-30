# Security

## Threat model
| Asset | Threat | Control |
|---|---|---|
| Unreleased audio (high value, IP) | Exfiltration to a server/third party | **No upload, no network I/O.** `connect-src 'self'`, and the app makes zero fetches. Processing runs entirely in the browser. |
| User's machine | Malicious file exploiting parser | Magic-byte sniffing + extension cross-check; every read bounds-checked (`Reader.ensure`); chunk-loop guards; size/duration/channel/rate limits; NaN/Inf scrubbed; fuzz test (300 mutated files). |
| App integrity | XSS / script injection | No `innerHTML` anywhere (text via `textContent`); CSP `script-src 'self'`, no inline script, no eval; **Trusted Types** enforced with a default policy that blocks HTML/script sinks and only allows same-origin `.js` worker URLs. |
| App integrity | Supply-chain compromise | **Zero runtime dependencies.** Dev deps pinned to exact versions (`typescript`, `vite`, `vitest`, `@types/node`); `npm ci` + lockfile; `npm audit` in `npm run verify`. |
| Users | Clickjacking / embedding | `frame-ancestors 'none'`, `X-Frame-Options: DENY`. |
| Users | Cross-origin leaks | COOP/COEP/CORP same-origin; `Referrer-Policy: no-referrer`. |
| Users | Device-capability abuse | `Permissions-Policy` denies camera, mic, geolocation, USB, serial, Bluetooth, MIDI, payment. |
| Output files | Metadata injection / path traversal | Title/artist sanitised (NFC, control and bidi-override chars stripped, 120-char cap); bext is ASCII-only; download names reduced to `[\w\- .]`, no path parts. |
| Worker boundary | Malformed messages | Worker validates message shape and re-sanitises params (whitelisted enums, clamped numbers, unknown keys dropped). |
| Memory exhaustion | Huge/hostile files | 1 GiB file cap, ~15 min sample cap, 2 channels max, rate 8–192 kHz. Worker crash is surfaced as a friendly error. |
| Integrity of master | Silent corruption / accidental overwrite | Original file is never written. The file SHA-256 is taken at load, stored, used to seed dither, and written into the WAV comment. Export rechecks a SHA-256 of the audio buffers being held, not the original file bytes. The output SHA-256 is in the QC report. |

## Headers
Single source of truth: `security-headers.ts` (used by `vite dev`/`vite preview`), mirrored in `deploy/nginx.conf` and `deploy/_headers`. The production build also embeds the CSP as a `<meta>` fallback (minus `frame-ancestors`, which browsers ignore in meta).

Production CSP:
```
default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:;
font-src 'self'; media-src 'self' blob:; connect-src 'self'; manifest-src 'self'; base-uri 'none';
form-action 'none'; frame-ancestors 'none'; object-src 'none';
require-trusted-types-for 'script'; trusted-types default; upgrade-insecure-requests (HTTPS deploys)
```

## Secure development rules
1. Never use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, or string `setTimeout`.
2. Never add a runtime dependency without a security review. Prefer writing the 50 lines yourself.
3. Never add network calls (analytics, fonts, CDNs). That breaks the privacy guarantee and the CSP.
4. All parsing of untrusted bytes goes through a bounds-checked reader and gets a fuzz test.
5. Any value crossing UI → worker is re-validated in `params.ts`.
6. Run `npm run verify` before every merge. It includes `npm audit`.

## Reporting
Report vulnerabilities privately to the maintainer. Do not open public issues for security bugs.
