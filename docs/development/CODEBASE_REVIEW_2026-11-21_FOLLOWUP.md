# Review continuation from merged main — 2026-11-21

Base: `cbf1642120b40427df682f1a3b27dfd9296ad514`, the verified merge of PR #54.
Branch: `codex/nightowl-review-gaps-20261121`. Work continued in the clean stable
`~/Dev/machinespirits/nightowl-codebase-review-20261117` checkout; no installed
application or other worktree was modified.

This extends [the preceding coverage ledger](CODEBASE_REVIEW_2026-11-21.md).
The purpose is to close locally testable gaps, not to relabel mocked service
contracts as successful live integrations or macOS tests as cross-platform proof.

## Confirmed local defects and repairs

| Priority | Reproduction / failure | Repair |
| --- | --- | --- |
| P1 | After recovery/remount, delayed initialization overwrote a newer deck. The full suite observed old content; a held 100ms callback reproduced Newest deck reverting to Original mount deck. | Content revisions invalidate the initial mount callback when a live update or file load wins first. Real Electron regression verifies the ordering. |
| P1 | Automatic feed polling called the Chrome-tabs adapter for a never-fetched source, despite its manual-import contract. A one-year interval did not prevent the first read. | Explicitly exclude Chrome-tabs sources from automatic polling. Manual import/refresh remains available. Adapter is mocked in regression; no real tabs read. |
| P2 | Two overlapping refreshes fetched and inserted the same source twice. | Share the in-flight operation by source ID; release only that operation's ownership. |
| P1 | An adapter completing after cleanup wrote old results into the replacement store. | Capture store and registration generation; discard late results/errors and stop stale polling batches. Already-dispatched network requests are not actively aborted. |
| P1 | Early IPC skipped an in-progress store initialization and read before readiness. Cleanup during initialization still opened subsequent services. | One initialization promise, locally owned service instances, publish only after all services are ready, generation checks between initialization stages, cleanup on cancellation/failure. |
| P1 | Concurrent scoring sent two model requests because the in-flight flag was set after asynchronous preparation; a response after cleanup could still write relevance. | Acquire ownership before awaiting preparation, retain the originating store/provider and generation, and release only the owning operation. All provider calls in tests are mocks. |
| P2 | Model output could score IDs not included in the submitted batch. | Accept each requested integer ID at most once, reject unrelated/invalid entries, retain score bounds, and constrain reason values to text. |
| P1 | Credential identifiers were lossy-normalized, permitting collisions; writes directly replaced live bytes and created permissive files. | Reject ambiguous identifiers, stage encrypted bytes through the atomic-write service, and create files with POSIX mode 0600 and new credential directories with 0700. Fault injection preserves the original ciphertext. Missing-file read/delete races now handle ENOENT. |
| P1 | Browser application names were interpolated as AppleScript source. | Reject quotes, backslashes, control characters and invalid/oversized names before spawning; literal callback replacement prevents replacement-string expansion. The test never runs osascript. |
| P2 | X browser navigation ignored rejected loadURL promises, treated subframe failures as top-level failures, and left listeners until timeout when the window closed. | One settlement/cleanup path handles promise rejection, main-frame failure, window close and timeout. Login navigation now awaits its load promise. Tested with event emitters and fake timers, not X. |
| P1 | Packaged verifier accepted corrupted ASAR payloads and malformed headers as long as files existed. | Parse the manifest and main entry point, verify every packed file's size and SHA-256 against archive metadata, and require unpacked files to exist. Unpacked native byte hashes are deliberately not enforced because signing changes them. |
| P2 | Packaged runtime inventory omitted terminal helper programs. | Check Unix spawn-helper and Windows ConPTY/console-list/legacy WinPTY helper files, based on the installed node-pty loader/build contract. Synthetic Windows inventory tests do not prove Windows execution. |

Thirteen focused tests failed before their fixes: seven initial boundary tests,
four initialization/scoring tests, and two archive-corruption tests. Two additional
browser-navigation regressions also failed before repair. The requested-ID check
is included in the concurrent scoring regression; additional archive tests cover
signed/unpacked fixtures and Windows helper inventory.

## Compatibility and residual local limits

- Credential identifiers now require 1–128 letters, digits, underscores or hyphens,
  with no double underscore (the legacy separator). Existing valid filenames stay
  unchanged. Previously ambiguous/unsafe identifiers are rejected, not silently
  mapped to another credential. Existing such source IDs need a reviewed rename
  and credential re-entry; no user credentials were read or migrated in this task.
- The credential regression uses a deterministic fake encryption backend and real
  temporary files. It establishes file integrity and POSIX permissions, not real
  encryption strength, keychain access, Windows ACLs or Linux secret-store behavior.
- Feed generation checks prevent new writes after late completion; they cannot
  undo a database operation already submitted before cleanup or cancel a provider
  request already dispatched. Refresh coalescing uses the first request's source
  configuration until that request finishes. SQLite cross-process behavior remains
  outside these in-process ownership guarantees.
- Archive hashes detect accidental corruption against metadata, not authenticity
  against an attacker who can rewrite both metadata and contents. Native signatures,
  ABI compatibility and helper execution require platform testing.
- No dependency versions changed in this continuation. The earlier atomic-write,
  multi-file replacement, symlink-race, external-writer and export-style limitations
  remain as documented in the preceding report.
- Reviewed additional source boundaries: research-feed adapters and polling,
  credential storage, browser scripting/navigation, lifecycle registry, packaging
  verifier and release workflow. Terminal shell execution is an intentional terminal
  capability; the browser-name field is not. Ancillary renderer features and vendored
  libraries still do not have equivalent line-by-line manual coverage.

## Validation

- Final release gate: **8/8 stages passed** (`nightowl-gaps-accepted-gate.log`).
- Unit/integration/behavioral: **164 suites / 1,640 tests**, zero skipped on this macOS run.
- Required Electron: **32/32**, zero skipped.
- Held-initialization, recovery and presenter matrix: **9/9 over three repetitions**.
- Frozen-input macOS arm64 build and packaged workflows: **7/7**, zero skipped.
- Strengthened archive/native verification passed on that freshly built package.
- Workplan and whitespace checks passed. No model/provider calls, real credentials,
  browser-tab reads, remote publication, installed-app replacement or signing identity used.
- Editor and optional performance suites were not rerun in this continuation: their
  prior results remain historical evidence, not new measurements for this branch.

The first aggregate run passed 1,639/1,640 tests and all 31 required Electron
workflows. Its one failure was a new ASAR test fixture reading before the returned
write stream finished. The fixture now awaits stream completion; this intermediate
run is not counted as a passing release gate. The next aggregate run passed all
1,640 unit/integration tests but exposed the additional presentation remount race;
that failure led to the held-initialization regression and content-revision fix.

## Checked-in vendor inventory (local markers only)

This closes the inventory gap, not provenance, licensing or advisory review.
Version markers are read from local bundles, not inferred from package-lock.json.
SHA-256 prefixes identify the inspected bytes; no bundles were changed.

| Bundle | Observed marker | SHA-256 prefix |
| --- | --- | --- |
| lib/d3.min.js | 7.8.5 | d6b03aefc9f6c44c |
| lib/html2canvas.min.js | 1.4.1 | e87e550794322e57 |
| lib/marked.min.js | 16.2.0 | a1cdbda7995ef93b |
| lib/react.production.min.js | 18.3.1 | d949f1c3687aedad |
| lib/react-dom.production.min.js | 18.3.1-next-f1338f8080-20240426 | 35f4f974f4b2bcd4 |
| lib/pdf-lib.min.js | No explicit version found in the bounded marker search | 0f9a5cad07941f08 |
| lib/tex-svg.js | Multiple embedded VERSION markers (3.2.2 and 4.0.6); top-level provenance still needs confirmation | d4295dc337448369 |
| vs/editor/editor.main.js | Monaco 0.52.2, commit marker 404545bded1df6ffa41ea0af4e8ddb219018c6c | 90b588bc0b624e24 |

React and React DOM have different release markers. The local integration tests
pass, but that does not establish official pairing/provenance. Compare these files
to upstream release artifacts, inspect accompanying license notices and perform
an advisory review before replacing any bundle. No security or licensing verdict
is implied by this inventory.

## Platform and live-service verification checklist

These checks remain open. Use isolated profiles and test accounts/data; preserve
logs and exact package hashes. None was silently inferred from mocks.

| Environment / area | Required exercise | Evidence needed to close |
| --- | --- | --- |
| Windows x64/arm64 | Build on the target architecture; launch packaged SQLite/tutor storage; open ConPTY, resize, send Unicode/input, terminate and reopen; verify helper inventory and credential file ACLs. | Passing native and packaged workflows, terminal interaction log and ACL inspection. The POSIX mode-bit test is explicitly inapplicable on Windows. |
| Linux supported distributions | Build/run on the actual minimum glibc target; test X11/Wayland, PTY helper execution, sandbox startup and file dialogs. | Packaged workflow results per distribution/session. A runner label alone is not compatibility evidence. |
| Linux secret stores | Test libsecret/KWallet available, locked/unavailable and basic_text fallback; save/restart/delete a disposable secret and verify the reported protection state. | Backend identity, UI behavior and restart round-trip; never record secret bytes in logs. |
| macOS release distribution | Developer ID signing, hardened runtime, notarization/stapling, fresh-machine Gatekeeper launch, installer/update flow and Intel/arm64 coverage. | Signature/notary results and actual launch/install records for the distributed artifact. Local unsigned packaging is insufficient. |
| macOS Keychain / browser Automation | Round-trip a disposable key across restart, deny/allow keychain access, deny/allow Chrome Automation, confirm explicit import only and browser-not-running behavior. | OS prompt outcomes and restored state. The current tests use fake safeStorage and child_process. |
| X session adapter | Log in/out, expired cookies, changed DOM, redirects, rate limits, concurrent status/fetch and clear-session behavior against the real SPA. | Visible state/error handling, listener/window cleanup and no lost navigation. Local emitter tests cover failure settlement only. |
| Feed services | arXiv, Reddit, Bluesky, Mastodon, Google Custom Search and SerpAPI: valid/invalid credentials, missing quota, 429/5xx/timeouts and real response normalization. | Captured redacted responses and resulting item/error state, with explicit paid-service authorization and ceilings. No calls made here. |
| Model providers and tab relevance | Provider cancellation/timeouts, malformed/partial scores, billing/attempt accounting and user-facing relevance behavior. | Authorized bounded provider run; local mocks prove ownership and ID validation, not response quality or privacy of a remote provider. |
| Recording and speech | Deny/grant OS media permissions, start/stop repeatedly, exit presentation during speech/recording, and verify output and late callbacks with real backends. | Permission-state and output/playback evidence. |
| Remote publishing / Git / collaboration | Test remote credentials, denied writes, interrupted uploads/pushes, conflict recovery and release publication using a disposable remote. | Authorized remote execution evidence. Local bare-remote tests do not close deployment/authentication gaps; retired collaboration remains unsupported. |
| Export conformance | Representative long, multilingual, image/table/code/citation-heavy documents through EPUB readers, LaTeX engines and PDF/PPTX clients on each platform. | Rendered artifacts and format validators. Structural smoke does not establish all-style compatibility. |
| Durability / hostile concurrency | Cross-process writers, power-loss recovery, network filesystems, extended attributes/hardlinks and concurrent symlink swaps. | Dedicated filesystem fault/attack tests and an agreed stronger persistence contract if required. Atomic rename alone does not close these gaps. |
| Vendored and remaining feature code | Inventory checked-in vendor versions and licenses; prioritize graph, spelling/writing and gamification modules for deeper manual review. | A separate file-level coverage record and component-specific regressions. npm audit covers installed packages, not checked-in bundles. |

Local evidence logs: `/private/tmp/nightowl-gaps-*`,
`/private/tmp/nightowl-feed-init-before.log`, `/private/tmp/nightowl-browser-before.log`,
and `/private/tmp/nightowl-archive-before.log`. Temporary logs may expire; this
report and regression tests preserve the findings and verification boundaries.
