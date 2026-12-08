# Agent + Decision Console wiring

**Status:** wired for draft review against kit `9185a3135dfdb377d889dfed9cecb57831e2dbf7`; PR remains draft until AI-DEMO-Standalone #1162 merges and the kit is re-pinned. **Owner:** curtismu7

This file originally described data preparation while `ConsoleViews` was unpublished. It is updated to record the completed wiring. The owner's 2026-12-08 Agent + Decision standard supersedes the earlier four-column plan; AI-DEMO-Standalone `docs/specs/2026-12-08-agent-decision-console.md` at kit commit `9185a3135dfdb377d889dfed9cecb57831e2dbf7` is the governing spec. Full Details and criteria 24–28 are unchanged.

## Goal

Open Agent run on the shared Agent + Decision `ConsoleViews`. Use the same persistent AgentColumn, run/reveal controller, decision record and grouped prompts as Details. Keep the existing Scenarios tab and all lab-owned protocol, form/URL response and Mock/local-SDK Real behavior.

## Acceptance criteria (each one a runnable check)

1. The five existing prompts remain verbatim, in their two groups; each maps only to its declared existing scenario. Unknown or ambiguous text sends no request.
2. The lab vendors the complete kit byte for byte from `9185a3135dfdb377d889dfed9cecb57831e2dbf7`, including its required full story and updated TopMenu files. A pin test identifies that exact canonical commit.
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

## Shared-kit findings (2026-12-08 independent review)

- **BLOCKED: shared kit, no-Classic URL/session/environment startup values.** With `classic` omitted, `?classic=1`, `?full=1`, `?consumer=1`, stored `"classic"`, or `VITE_START_VIEW=classic` still enters the optional `ConsumerViews` route rather than Console. A no-Classic fallback and regression belong in `shared/agent-run/ConsoleViews.jsx` / `useStartView.js`; this lab must not edit its pin.
- **BLOCKED: shared kit, partial-reveal token-empty wording.** Canonical 9185a313 derives the empty-token message from the complete hop list, so a partially revealed run can prematurely say "This run carries no tokens." The newer uncommitted canonical worktree already has an honest "No token has been revealed yet." state and tests; the lab needs that committed and re-vendored rather than a local override.

- **BLOCKED: shared kit, 375px parked form is not contained in Console.** Fresh Chromium evidence at 375px: `.console-chat` is 520px high while `.agentcol__dock` is 916.656px; `.agentcol__beat` has no mobile overflow cap. Its form overflows onto the following `.console-decision`, which paints over Submit/Decline/Cancel and intercepts pointer input. The same parked form in unchanged Details accepts successfully at 375px. The owning fix is in shared `agent-run.css` / `console.css` (for example, mobile dock/beat scrolling), not a lab override.

The full exact-diff reviewer returned REQUEST CHANGES for all three shared-kit findings (P1 mobile containment; P2 no-Classic fallback and partial-reveal wording). It found no additional concrete lab-owned regression. The first two remain open at this pin; token wording has an uncommitted canonical solution. The mobile finding was reproduced in a fresh no-env browser at kit 9185a313. None authorizes either a vendored patch or a lab-specific substitute.

## Out of scope

No lab-owned Console JSX/CSS or edit to a vendored file; no Details redesign; no protocol/back-end work; no live tenant/gateway, new credential, Privilege object, deploy, merge or submodule pin.

## Verification

Focused kit, Details, adapter and Console integration tests; then `npm test`, `npm run build`, `npm run doctor`, canonical pins/gitleaks/agent-standard checks. No-env OrbStack Docker Mock health/info checks and browser screenshots under `$TMPDIR`, followed by independent review of the saved exact diff. Air offload is unavailable; heavy commands run sequentially locally.
