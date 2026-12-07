# Evidence-truthfulness follow-up spec

**Status:** agreed **Owner:** curtismu7

## Goal
Make every chat verdict and evidence hop describe the completed MCP outcome, and re-vendor the shared UI kits without modifying them. Keep the local in-process MCP SDK wire as Real; Gateway Check stays closed by design.

## Acceptance criteria
1. One exported outcome function decides chat text and every evidence hop status. Successful tool completion is distinct from elicitation accept; decline/cancel/item `result.isError`/JSON-RPC error are not `ok` or implicitly completed.
2. Tests for each outcome prove chat and hops agree. Rendered declined evidence explicitly has zero allowed verdicts; no vacuous string or HTTP `200 OK` assertion substitutes for it.
3. `web/src/agent-run/` and `web/src/evidence/` match AI-DEMO-Standalone `7fe957cb1799d3d7820b40aebede2123ba62fba9`, byte for byte, including tested pins and `branding/ping-logo.png`. The independent Consumer-first conversion is out of this follow-up: its required `shared/story` dependency conflicts with the handoff's explicit exclusion, so the existing Agent + Evidence adapter stays. No `shared/recordings` or `shared/story` implementation is copied. The kit's unused Consumer files stay byte-identical; `consumerStory.test.jsx` is excluded because it requires Story, and a test-only throw-on-use Story alias protects the ordinary component tests. The required current TopMenu siblings and diagram-kit are re-vendored at the same commit, contrary to the earlier draft's narrower scope. Hop-detail is pinned with its tests.
4. MCP client/server hops use the existing `agent`/`mcp` evidence lane ids and documented `enrichHop` step-text `names`; no `Object.assign(ACTORS, ...)`, no vendored edits and no direct retired-brand scan using a trivial identifier for the regex. The handoff documents `names` for **step text**, not as a view-label API: the shared actor cards keep their canonical `Agent` / `MCP tool` labels, and the hop-detail adapter names the sender/receiver MCP client/server in `title` (with the protocol method retained as `narrative`), `fact` and the prose spec explanation; the recorded response title is `The MCP server answers the MCP client`. The final answer retains its explicit title and outcome text. A test recording a rendered ActorCard proves that this does not imply a Ping gateway ran.
5. Full isolated tests, build, pin/drift/CSS/UI/attribution/conformance checks and a browser run with stubbed Mock/Real responses pass with exact counts and screenshots. Real paths are stubbed and retain tests that fail when their wiring is removed. Chat-and-evidence agreement is also rendered through the actual `AgentRunTab`, not only through pure helpers. Canonical hop-detail Node tests are part of `npm test`, rather than only a separately remembered check; the all-kit re-vendor includes canonical top-menu siblings and their pin, not a five-file subset.

## Unhappy paths
- Decline, cancellation, tool-level error, JSON-RPC failure, malformed/nil responses and an API transport failure receive truthful failed/blocked/changed status, never success.
- No server elicitation is dropped by UI kit changes; no network or tenant request occurs.

## Out of scope
- A live gateway, new tenant objects, credentials, deployments, gateway policy checking, meta-repo submodule pins or merges.
- Adding a login flow or changing the accepted local in-process wire's architecture.

## Protected / must not break
Scenario teaching content, protocol schemas, live refusal, same-origin writes, per-workspace state and shared brand pins. Existing Real mode behavior and its no-tenant guarantee remain covered by server/web tests.

## Verification plan
Focused regressions red against untouched origin/main, complete isolated suite/build on Air (or a reported local credential/port-dependent fallback), local Node/browser checks only for port-bound UI proof, and independent review of the exact saved diff. Report Real test count and test-disabled mutation evidence. This PR is not done until the owner completes or explicitly waives the live Real check; no merge.
