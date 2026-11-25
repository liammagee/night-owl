# NightOwl keystroke profile, 25 November 2026

The median Chromium keydown-to-next-paint duration fell from 40.48 ms to 21.73 ms on a wrapped 816,392-character, 10,500-line Markdown manuscript. The 95th percentile fell from 45.34 ms to 29.40 ms. Both signed arm64 builds used Monaco 0.52.2 with GPU text rendering off. The baseline was the installed NightOwl executable with app.asar SHA-256 4c8dbc6e2d5f7b2ac13bbcfb8fbad1243cf84b272690d970afd4b8eabbeefad8.

| Mean stage duration, ms | Installed | Candidate |
|---|---:|---:|
| Input timestamp to keydown processing start | 0.19 | 0.19 |
| Keydown start through last associated input handler | 22.07 | 3.65 |
| Last handler through render commit | 2.89 | 3.31 |
| Render commit through Chromium's presentation endpoint | 15.05 | 14.90 |
| Total | 40.19 | 22.05 |

CPU sampling in a separate 50-key installed-app run attributed approximately 491 ms cumulatively to writing companion insertion handling and 519 ms to gamification activity handling. The companion hashed, split, and compared the whole document. Editing and cursor updates both entered gamification, and the manager and writing session each independently scanned the text. The candidate buffers insertions immediately, coalesces eligibility checks on a two-second timer, and counts words once per model revision. Ordinary single-line edits replace the counts for the touched lines. Model switches, multiline edits and missed revisions rebuild the counts from the model.

## Measurement

Three fresh temporary profiles per packaged executable, run sequentially on an Apple M3 Max in installed/candidate/candidate/installed/installed/candidate order. Each run opened the same synthetic local Markdown file, waited for the populated preview, enabled wrapping and typed 50 x characters in the middle of the document. Timings exclude five warm-up keys per run. All six included runs passed checks on the insertion, final length, wrap and GPU settings, and produced a presented keydown for every injected key. One preliminary trace included an extra keydown record. The final harness matches trace events to captured x-key timestamps. One final candidate attempt failed fixture validation and was discarded and repeated. CPU sampling was disabled for the timing comparison. Chromium EventTiming describes the browser's presentation timing for the input. The post-commit interval includes compositor and display scheduling.

[Per-run results and pooled stage statistics](summary.json). The local directory also contains individual traces and diagnostic CPU profiles. The benchmark harness accepts an app bundle or source checkout path followed by the result filename. Pass a third argument to enable CPU sampling. The candidate was tested with 1,685 Jest tests and all 10 packaged editor-stability cases.
