# Chat-first conversion spec

**Status:** draft   **Owner:** curtismu7 (picked "Full conversion, chat first" 2026-12-05, supersedes this lab's group-E row in docs/CHAT-DRIVER-SWEEP.md — that row update ships in this PR)

## Goal
The lab has a real agent on its own wire (PR #38's real SDK client + server). Give it the fleet's standard agent interface as the landing view: **"Agent run" opens first** — Emma Hartley's passenger-chat-agent over the real wire — and the 19 teaching scenarios move, unchanged, to a second tab ("Scenarios"). Criterion 21 applies now because an agent story exists: the person's answers drive a real `elicitation/create` exchange.

## Design
- Vendor `shared/agent-run` (+ evidence, diagram-kit, JsonPane, error-boundary, hopDetail) byte-identical, exactly as jit-lab-LAB PR #36 did; pin tests ride along in the folders.
- `web/src/AgentRunTab.jsx` (chat): five prompts in one **All prompts** menu map to **real-mode scenarios** — "Show my trip"→`form-accept-real` (book a flight), "Store my API key"→`url-create-real` (URL mode), "Replay that credential an hour later"→`bad-leaky-url-real`, plus the two stopping cases. A pick fills the editable draft and does not send; **Send** runs the **real wire** (`POST /api/runs` in the workspace's real mode). The turn's hops derive from the run's transcript (elicitation/create requests, the person's answer, the tool result). The person answers the *same* ClientDialog, surfaced inside the chat as a Beat-style card when the run parks `awaiting_user`. Supersedes the original chips/picker design; contract: `docs/specs/2026-12-08-prompt-picker-draft.md`.
- The park/respond flow: `respond()` resolves the real run; the chat turn completes when the run does. Findings ride the turn (`form-sensitive`, `url-sensitive`, `form-clickable`).
- Tabs: `Agent run` (default) | `Scenarios` (the current page, byte-for-byte, moved under a tab; old `#scenario-*` hashes still land there).
- Reset clears both tabs (turns, run, selection) — the same resetKey pattern jit-lab PR #36 shipped.
- The Mock|Real switch keeps today's behavior (per-workspace, no modal pop mid-demo, scenario list follows the mode). **In chat, prompts always run real-mode scenarios** — the chat IS the real wire; the switch changes the Scenarios tab's list. Chat shows a badge line "real SDK 2.4.0 wire on loopback" (criterion 17: the mode shown is the mode that runs).
- Typed text that maps to nothing gets the agent's question; two readings are never guessed (jit-lab's `caseFor` pattern).

## Acceptance criteria (runnable)
1. Empty hash opens "Agent run"; "Scenarios" opens the current page with all 19 scenarios; `#scenario-form-accept` lands on Scenarios with that scenario selected.
2. Chat greeting + multi-line composer + no Run button; the five prompts are only in the All prompts menu. A selection fills the draft and Send starts it.
3. "Show my trip" runs the real wire: turn parks at the real `elicitation/create` (form fields rendered in the chat), answering completes the turn; the reply derives from the run (tool result text, TTL/scope); hops count ticks in the evidence column during the park.
4. "Store my API key" shows the URL-consent card in the chat; accept completes, decline ends the run honestly.
5. A sloppy prompt produces its finding on the turn (`form-sensitive` etc.), from the real wire.
6. Unmappable text gets the agent's question; nothing is sent.
7. Reset (header) empties the chat and the Scenarios tab state.
8. All existing tests pass untouched (the Scenarios tab keeps its pins).

## Unhappy paths
- Run times out (person never answers): turn completes with the run's failure text, no spinner stuck (real lab has 10-min timeout; tests use a short one).
- Person declines/cancels: turn ends with the honest outcome text, never PERMIT.
- Double-submit while working: composer disabled (the shared column's busy rule).
- Reset while parked: turns cleared; the workspace reset fails the parked run server-side.
- Hostile typed text: safeText path; never rendered as HTML.

## Out of scope
- Changing the 19 scenarios, their findings, or the Scenarios tab's layout.
- The MEL_GW_ gateway surface (stays owner-gated as merged in #38).
- Chat in Mock mode (the chat is the real wire; Mock stays on the Scenarios tab).

## Protected / must not break
- The real-mode module's contract (PR #38, spec 2026-12-05-real-mode.md); the netguard zero-outbound guarantee; per-workspace mode; rule-19 `/api/info` shape; the mode-modal fix (no pop mid-demo); every criterion-21 pattern from the fleet guide (starter, chips, picker, composer history, smart scroll, governance line, accessible Send).

## Verification plan
- Tests first: criterion-21 tests (greeting, prompts, mapping, park-in-chat, decline honesty, findings on turns, Reset, hash routing) failing before the tab exists.
- Full suite green; doctor; browser pass through the lab-proxy at 1600×950 and 375 (guide §12), screenshots inspected.
- Draft PR; merge only on the owner's go; container rebuild after merge.
