# Console-first reconciliation for PR #46

**Status:** draft  **Owner:** curtismu7  **Tier:** 2

## Goal

Merge `origin/main` (`8060345d`), including merged Console PR #43, into `feat/agent-evidence` without rebasing or force-pushing. Preserve one run and one conversation across Console and Agent + Evidence, retain the branch's Reset/Story/race fixes, and re-vendor every carried shared kit from AI-DEMO-Standalone `origin/main` byte for byte.

## Acceptance criteria

1. Console is the landing UI; Show details preserves the existing Agent + Evidence page with all five evidence views, step detail, Decision, Story and functional Start over. Presets publish their visible fill and submit exactly once; typed prompts wait for Send.
2. All vendored kit files and pins match current AI-DEMO-Standalone `origin/main`; ConsoleViews is included. No vendored file is hand-edited to resolve conflicts. `elkjs` is exactly `0.12.2`, its lockfile and EPL-2.0 notice remain present, and the production build emits its separate chunk.
3. Required gates pass on the reconciled branch: full tests, build, doctor, agent-standard checks with `--enforce` (or disclose a checker defect with exact evidence), Gitleaks and Mock Docker startup.
4. Production Chromium exercises Console and Show details at 1600×1000 and 375×812 in light and dark. Measure diagram nodes against panels, first-screen chat/Send visibility and diagram height on initial load and after Reset; inspect screenshots. Preset immediate-send and empty-draft Reset are included.
5. Existing in-process MCP SDK Real tests and stubbed rendering pass. No tenant, gateway or credential is contacted.
6. A separate reviewer receives the exact complete merge diff with no implementing-session summary substituted for it. PR #46 is marked ready only after no P0–P3 correctness findings and exact-head CI success; it is never merged by this work.

## Unhappy paths

- Merge conflicts: keep main's Console composition and combine only compatible branch run/Reset/Story fixes; vendor conflicts resolve by copying canonical bytes, not editing conflict markers into kits.
- Reset before the first turn clears the draft without remounting the agent; stale mode/run replies cannot revive abandoned work.
- Presets use the immediate-send API, not an additional synthetic click; rapid/double requests remain protected by existing busy handling.
- Narrow layout keeps diagram nodes within panels and chat controls accessible; no page-wide horizontal overflow.
- Missing pending shared first-screen kit work is measured and reported, not patched locally or falsely claimed fixed.

## Out of scope

Shared-kit source edits, live Real/tenant/gateway calls, new credentials, deployments, Shelf/proxy changes, submodule pins, PR #43 changes, rebase/force-push and merge. No unrelated bug fixes or polish.

## Protected / must not break

Workspace generation/incarnation fences, delayed Real-mode reconciliation, pending elicitation denial before Reset, per-visitor isolation, evidence truthfulness/redaction, all five evidence views, Story, no-external-network Mock and existing production containers.

## Verification plan

Record baseline and final canonical byte comparisons and pins; run complete tests/build/doctor/standard/security gates; create an isolated no-env Docker Mock container with loopback-only publishing, verify `/api/info` and `/api/health`; save and inspect the required browser matrix and geometry; provide the frozen diff to an independent reviewer; push normally and verify each CI check's API `head_sha` before marking PR #46 ready. No deployment or owner merge.
