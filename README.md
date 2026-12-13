# vapidity._.drab: on-device text-to-speech

A free, installable web app (PWA) for Mac and iPhone. Neural voices run in the browser, so there are no accounts, API keys or character limits, and it works offline once a voice has downloaded.

## Voice engines
- **Kokoro-82M**: 28 high-quality US/UK English voices, plus a Voice lab that blends up to three into a new speaker. Runs on the GPU (WebGPU) when available, otherwise the CPU.
- **Piper**: 124 models, 34 languages, 2,617 speakers (LibriTTS-R alone has 904). Small and fast, good on phones.
- **System**: the device's built-in voices. Instant, but browsers can't record them, so no export.

## Deploy (free, no Terminal)
**Cloudflare Pages (recommended: the `_headers` file turns on multi-threaded speech):**
1. dash.cloudflare.com → Workers & Pages → Create → Pages → *Upload assets*.
2. Name it (e.g. `vdrab`), then drag in this whole folder. You'll get `https://vapidity-drab.pages.dev`.

**Or GitHub Pages:** make a repo, upload these files in the browser, then Settings → Pages → Deploy from branch `main` / root. It works the same, just single-threaded.

Then on iPhone: open the URL in Safari → Share → *Add to Home Screen*. On Mac: Chrome → ⋮ → Cast, save and share → *Install page as app*.

## Files
`index.html` (UI and styles) · `app.js` (reader, player, import, export) · `worker.js` (synthesis engines) · `vendor/kokoro.js` (kokoro-js 1.2.1, patched to export its phonemizer and voice loader for blending) · `vendor/piper-phonemize.js` (espeak-ng phonemizer glue) · `vendor/piper-voices.json` (voice catalog) · `sw.js` (offline shell) · `_headers` (cross-origin isolation for threads).

Licenses: Kokoro is Apache-2.0, Piper is MIT (each voice's dataset has its own license, some non-commercial), and Transformers.js / ONNX Runtime are Apache-2.0 / MIT.
