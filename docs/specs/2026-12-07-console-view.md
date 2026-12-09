# Agent + Decision Console wiring

**Status:** reconciled with lab main and re-vendored from merged shared kit `7ef5533a29f9798fa8d3698edda88f6a36294c36` (AI-DEMO-Standalone #1195); final verification and exact-head review follow in the merge change. **Owner:** curtismu7

This file originally described data preparation while `ConsoleViews` was unpublished. It is updated to record the completed wiring. The owner's 2026-12-08 Agent + Decision standard supersedes the earlier four-column plan; AI-DEMO-Standalone `docs/specs/2026-12-08-agent-decision-console.md` at kit commit `3b34968d4b0b80ccd58d4d0addf20ab665eefc04` is the governing spec. Full Details and criteria 24–28 are unchanged.

## Goal

Open Agent run on the shared Agent + Decision `ConsoleViews`. Use the same persistent AgentColumn, run/reveal controller, decision record and grouped prompts as Details. Keep the existing Scenarios tab and all lab-owned protocol, form/URL response and Mock/local-SDK Real behavior.

## Acceptance criteria (each one a runnable check)

1. The five existing prompts remain verbatim, in their two groups; each maps only to its declared existing scenario. Unknown or ambiguous text sends no request.
2. The lab vendors the complete kit byte for byte from `7ef5533a29f9798fa8d3698edda88f6a36294c36`, including its required full story and updated TopMenu files. A pin test identifies that exact canonical commit.
3. Console is the default; `?details=1` opens unchanged Details, and the lab-keyed session remembers the choice. There is no new Classic view. Exactly one shared ShellBar appears in either view.
4. The one decision object supplied to Details EvidenceColumn is also `ConsoleViews.run.decision`. Before a run there is no verdict; allowed and refused outcomes retain their existing words and text.
5. Console/Details switches preserve the exact agent and draft and send no new run POST. Step calls only the existing reveal controller. Supporting prompts, trace, tokens and optional flow are collapsed.
6. The adapter derives all hops, trace and tokens from the recorded run. Missing tokens are explicit; parked runs have no completed reply; malformed terminal responses remain failures; Real evidence stays redacted in both views.
7. The complete suite, build, doctor, pins, standards and security checks pass. A fresh no-env Docker image boots Mock and the real browser is inspected at 1600px/375px in light/dark for empty, allowed, refused and long replies.
8. The exact diff receives independent opencode review and is pushed only to draft PR #43. No Claude review occurs. Nothing is merged and no pin PR is opened.

## Unhappy paths

- No run: honest Agent/Decision starters, no fabricated verdict or token.
- Refusal/error: existing refusal text and evidence remain visible in Console and Details.
- Parked/schema re-prompt: the real form remains usable; no completed decision appears early.
- Unknown/ambiguous prompt: the agent asks for clarification without starting a run.
- Long labels/JSON at 375px: supporting evidence is contained, not page-wide overflow.
- Start over/header Reset while mode selection, start or answer requests are unresolved: invalidate the old operation so it cannot restore or clear newer work. Regressions cover successful answers and late failures after newer work.
- The Decision appears only after the reveal controller has completed every recorded hop; an unrecorded transport error stays in chat and never invents a run Decision. A recorded malformed terminal response keeps its error Decision after reveal.

## Shared-kit findings and repair evidence (2026-12-08 independent review)

The original exact-diff reviewer returned REQUEST CHANGES for three findings in kit `9185a313`: no-Classic startup fallback, misleading partial-reveal token-empty wording, and a 375px parked form whose Submit/Decline/Cancel controls Decision intercepted. It found no additional concrete lab-owned regression.

The canonical repair on #1162 adds availability-aware startup selection, retains the reveal-state token wording, and gives Chat definite stacked rows and a scrollable agent dock. Review of that repair also identified a late-arriving Classic availability case; its follow-up keeps the current outer view and Story state consistent until the visitor explicitly chooses Classic. The final kit pin below records the reviewed result; no vendored file was edited only in this lab.

Fresh no-env Chromium checks verified the disproved blockers rather than relying on Details as alternate evidence:

- `?classic=1`, `?full=1`, `?consumer=1` and persisted `"classic"` open Console; `?details=1` retains Details; each route has one ShellBar.
- At 375px, Chat remains 520px high, the parked form's existing dock is its bounded vertical scrollport, and each real accept, decline and cancel button owns its pointer hit point before producing its existing terminal outcome.
- The 1600px/375px light/dark matrix passed **132/132 checks**: all five prompt routes, unchanged Details, shared draft/decision state, exact 80-character recorded note, no document overflow, browser errors or off-origin requests.
- Regression tests distinguish an unfinished token-free reveal (`No token has been revealed yet.`) from a completed token-free run (`This run carries no tokens.`).

## Out of scope

No lab-owned Console JSX/CSS or edit to a vendored file; no Details redesign; no protocol/back-end work; no live tenant/gateway, new credential, Privilege object, deploy, merge or submodule pin.

## Verification

Focused kit, Details, adapter and Console integration tests; then `npm test`, `npm run build`, `npm run doctor`, canonical pins/gitleaks/agent-standard checks. No-env OrbStack Docker Mock health/info checks and browser screenshots under `$TMPDIR`, followed by independent review of the saved exact diff. Air offload is unavailable; heavy commands run sequentially locally.
