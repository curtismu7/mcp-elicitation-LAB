# Agent + Evidence standards completion

**Date:** 2026-12-08  **Owner:** curtismu7  **Tier:** 2

## What and for whom

This change finishes `mcp-elicitation-LAB`'s existing Agent + Evidence **Show details** page for presenters and visitors. It keeps the lab's in-process real MCP client/server wire, makes the supplied shared controls functional, and brings the vendored packages and header into the current UI standard. The 2026-12-08 owner correction makes Console the landing UI and Agent + Evidence the details UI; **Console is waiting for the shared kit** and is not hand-built here. Existing Console code and PR #43 are untouched. It does not add Agent + Decision or a consumer view.

## Acceptance criteria

- The existing Agent + Evidence page remains available as Show details, with the introduction, shared `AgentColumn`, shared `EvidenceColumn`, step detail and explainer. All five evidence views remain available in their standard order; no `views` prop restricts them. The Console landing UI waits for the shared kit.
- Shared packages come byte-for-byte from AI-DEMO-Standalone `ae6cd2e77b0a3d2387af316bfaa48faf46d0c8b8`, including Story required by the current agent-run kit. Existing pins are refreshed; no vendored file is hand-edited.
- Start over clears the visible conversation, evidence and prompt history, resets the workspace server-side exactly once per completed or held Reset, returns focus to the composer, and denies an unanswered elicitation before clearing it. Desktop and phone-sheet Reset share the same shared-kit Start over path without duplicate event delivery. A later prompt starts a new run, never a resumed one. Reset also invalidates pending Real-mode and run-start operations; their late replies cannot restore an old run, replace the next run's form or change its busy state. A successful Real-mode reply remains the server's selected mode after Reset and must synchronize the badge, scenario list and diagram without continuing the old prompt. Workspace generations fence delayed pre-reset start and mode writes; a start already registered when Reset runs is cancelled and its Real wire closed, with no orphan visible through `GET /api/runs`.
- Shelf is provided through the shared header's `shelf` catalogue prop. The verification badge leaves the customer-facing bar, as required by criterion 28; its content remains available through the Shelf.
- Real accepted, refused and cancelled runs retain their recorded `source: real` hops and redacted evidence. Stubbed web tests prove Real rendering and prove that removing the Real run/evidence branch fails. Existing server tests continue to exercise the actual loopback MCP SDK wire without outside hosts.
- Full tests, build, doctor, content generation, standards, pins, stylesheet, mock-text and security checks pass on the candidate. A fresh Docker image is built and exercised in Mock with an isolated empty home.
- Browser proof covers the landing page, every evidence view and step detail at 1600 and 375 in light and dark, with diagram containment measured and screenshots inspected. Waiting, Start over and held-request behavior are exercised in a browser.
- The exact saved diff receives an independent reviewer verdict. One PR is opened from `feat/agent-evidence`; #43 and all other worktrees and branches remain untouched. Nothing is merged or deployed.

## Unhappy paths

- A prompt that switched the server to Real before Start over remains fenced after Reset and cannot
  create a run or evidence. Its successful acknowledgement nevertheless reconciles the badge,
  scenarios and diagram to the mode retained by Reset; a newer header choice keeps precedence.
- Idle/capacity eviction closes Real runs and unregisters every `/mcp/real/<runId>` handler. An old
  wire URL is not retained merely because the workspace itself can later be recreated.

- A failed start or answer shows an error and does not leave successful evidence from the failed/prior turn.
- Reset during a pending form or URL request returns `cancel`, not `accept`; reset failure is reported rather than presented as success. During an in-flight accept/decline it reports the shared busy state, sends no second response and clears no workspace; the original answer completes before a later Reset.
- Unrelated input creates no server run. Real reload/start-over does not silently replay a turn.
- Narrow layouts do not gain horizontal page scrolling or expose desktop float/pop-out controls.
- Missing shelf/verification metadata renders no broken link or invented mark.

## Out of scope

New tenant objects, credentials, live tenant/gateway calls, live Real runs, Privilege changes, hand-built Console or consumer layouts, shared-kit source changes, unrelated pre-existing advisories, deployments, Shelf changes, submodule pins and merges. No new dependency is introduced. The shared-Console wait does not change, close or remove existing Console work.
