---
id: "review-remaining-local-and-platform-gaps"
title: "Review remaining local boundaries and platform verification gaps"
status: "review"
type: "bug"
priority: "P1"
area: "platform"
owner: "codex"
source: "systematic-review"
evidence: "source-analysis"
created: "2026-11-21"
updated: "2026-11-21"
verification: "Reproduce local defects, run focused regressions and release gate, and document platform/live-service checks separately."
tags: ["review", "lifecycle", "packaging"]
---

## Context

Continue from merged main cbf1642 (PR #54) in the existing clean isolated
~/Dev/machinespirits/nightowl-codebase-review-20261117 checkout on
codex/nightowl-review-gaps-20261121. Preserve the previous review commits and
installed application. No live model calls or authenticated service mutation.

## Scope

- Inspect remaining lifecycle, credential/integration and asynchronous boundaries.
- Strengthen local packaged-artifact verification using the previous corrupt-ASAR evidence.
- Reproduce and fix locally demonstrable defects; run the required checks.
- Record precise platform and live-service scenarios that still need verification.


## Outcome

Fixed feed polling/initialization/scoring ownership, credential persistence and
identifier collisions, browser scripting/navigation, archive integrity checks and
terminal helper inventory. Full verification exposed and reproduced one further
presentation mount/content race, now covered by a held-callback regression.

Validation: 8/8 release stages; 164 suites / 1,640 tests; 32/32 required Electron;
9/9 focused repeated presentation checks; 7/7 freshly packaged workflows.

See [follow-up report](../../docs/development/CODEBASE_REVIEW_2026-11-21_FOLLOWUP.md)
for evidence, compatibility implications, local vendor inventory and the explicit
platform/live-service acceptance checklist. No remote push or installed-app update.
