# Monaco GPU text rendering in NightOwl

On an Apple M3 Max, Monaco 0.58.0's WebGPU renderer produced no measurable scrolling advantage over its DOM renderer in this workload. Chromium's keydown-to-next-paint median was 41.5 ms with GPU off and 44.1 ms with GPU on. The GPU canvas also displayed white text on NightOwl's cream background. Reapplying the dynamic theme after initialization reproduced the color problem. Keep the current renderer for this workload.

## Workload and evidence

The trial uses the NightOwl source for installed revision b7c9e88 and Electron 45.4.1. The fixture has 816,392 ASCII characters and 10,500 Markdown lines with wrapped paragraphs, emphasis, inline code, links, headings, and lists. The preview was populated through the last section. The trial editor had a 576 CSS pixel content width at device pixel ratio 2. The stock editor had a 575 pixel content width.

Ten disposable-profile runs used the order stock, off, on, on, off, off, on, on, off, stock. Stock used Monaco 0.52.2. The on/off comparison held Monaco at 0.58.0. Each run typed 50 keys in the middle of the document, excluded the first five samples, and scrolled for four seconds at 4,000 CSS pixels per second. The same-version GPU on/off runs recorded a median animation frame interval of 8.3 ms and p95 of 9.0 ms. These intervals measure animation callbacks. The GPU runs counted 1,918 nonempty draws in Monaco's text render pass, with zero fallback markers across 6,179 sampled visible-row observations.

Four supplemental runs used Chromium tracing and synthetic mouse wheel input in off/on then on/off order. Browser EventTiming keydown durations measure input through next paint and are distinct from the main runs' two-animation-frame timing proxy. The aggregate traced p95 was 51.0 ms off and 52.5 ms on. Wheel p95 frame intervals were 9.0–9.2 ms across the four runs. The first traced GPU run also reapplied the app theme before measurement. The small differences across this single machine and fixture do not establish a general typing penalty.

GPU initialization raised a texture-atlas error during theme changes. Two existing renderer exceptions also appeared with the stock and trial versions. The trial adapted the inline-completion provider disposal method for 0.58.0. The installed app uses its original build.

[Summary](summary.json) · [GPU off](02-off.png) · [GPU on](03-on.png) · [GPU after theme reapplication](wheel-on.png)

## Reproducing the experiment

Use the trial checkout with the installed build's Electron dependencies. Extract the official monaco-editor 0.58.0 npm package and copy its min/vs directory to dist/monaco-trial/vs. The npm tarball SHA-256 is 253af1cef64c21ada6743ab7b6786116fa00e30a0a42107f860e7a745d0ebfde. The vendored 0.52.2 assets stay available on the stock checkout.

Run each case sequentially on the same display, for example:

```sh
node scripts/trial-monaco-gpu.cjs "$PWD" off gpu-results/example-off.json
node scripts/trial-monaco-gpu.cjs "$PWD" on gpu-results/example-on.json
NIGHTOWL_TRIAL_TRACE=1 node scripts/trial-monaco-gpu.cjs "$PWD" on gpu-results/traced-example.json
```

For a stock run, pass the b7c9e88 checkout as the first argument and stock as the second. Set NIGHTOWL_TRIAL_THEME=1 for a delayed theme reapplication and screenshot. The trial harness checks document length, completed key events, scroll distance and GPU draws.
