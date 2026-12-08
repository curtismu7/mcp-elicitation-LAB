# Console data preparation spec

**Status:** blocked before UI wiring  **Owner:** curtismu7

## Goal
Prepare one run-backed data adapter for the future shared `ConsoleViews`, without losing the existing Agent + Evidence Details page or changing the lab's safety or Real-mode behavior. The shared component is not committed on AI-DEMO-Standalone `main` or an origin `feat/console-views` branch, so no Console UI is built.

## Acceptance criteria (each one a runnable check)
1. The five existing prompts remain verbatim, in their two existing groups; each maps only to its declared existing scenario. Unknown or ambiguous text sends no request.
2. One adapter exports the existing grouped prompts and derives hops, trace and token state from the same run used by Details. Finished and parked Mock/local-SDK Real runs preserve their provenance and redacted evidence.
3. Missing tokens produce an explicit no-token state rather than fabricated claims or tokens. A parked run has only its recorded hops; malformed terminal responses remain failures, never successes.
4. The lab no longer renders ConsumerViews and carries no Consumer-only vendored UI files, `site.js`, or Consumer-only test exclusions. Vendored files still in use stay byte-identical.
5. Existing Details UI, the five prompt-to-scenario mappings and the loopback SDK Real path pass their existing tests. Added adapter tests cover Mock and Real and fail without the corresponding source behavior.
6. The full suite, build, doctor, pin checks and independent review run before a draft PR. `BLOCKED: kit, ConsoleViews not published` is reported; nothing is merged.

## Unhappy paths (each needs a check too)
- Empty/no run: prompts remain usable and tokens explicitly empty.
- Malformed or missing terminal response: outcome remains an error.
- Uncorrelated transcript entries: no token or terminal response is invented.
- Parked/awaiting input: no completed reply is added.
- Unknown and ambiguous prompts: no new run.

## Out of scope
No lab-owned Console JSX/CSS; no Show-details rewiring; no agent/protocol engine changes; no new live gateway, tenant, credential or Privilege work; no edits to vendored files retained in the lab; no merge or submodule pin.

## Protected / must not break
The exact Details UI, shared kit pins, current run/response/reset behavior, redaction and data provenance, per-workspace isolation, and loopback-only MCP SDK exchange. No gateway doors are used or changed.

## Verification plan
Adapter and Consumer-removal tests first, full `npm test`, `npm run build`, `npm run doctor`, standards/pin/security checks, independent review of the saved exact diff, then a draft PR. Browser verification of the unchanged Details page in Mock at desktop and phone sizes; Console criteria 29.1 through 29.9 remain blocked pending the shared component.
