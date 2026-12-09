# PR #43 merged-kit reconciliation

**Status:** Tier 2 merge candidate; owner authorized push and merge on 2026-12-08. **Owner:** curtismu7

## Goal

Reconcile PR #43 with current lab `main` using the current published Console kit, without losing the run-backed adapter, post-#43 prompt picker/composer work, or later airline behavior. The authoritative user-interface split is AI-DEMO-Standalone `docs/specs/2026-12-08-console-then-details.md` and standalone rulebook rule 32.

## Interpretation of published behavior

- **Console:** request-flow diagram; presets, chat including Step, agent activity and active tokens.
- **Details:** unchanged Agent + Evidence, with all five evidence views and the Decision. The older Console-local Decision banner was retired by the published standard; the same run and reveal-gated decision object is supplied to Details.
- **Console presets:** the lab supplies `onFill(text)` to make the choice visible in the controlled composer before the kit calls `onAsk(text)` to run it immediately; used presets remain highlighted. They are not the dropdown's fill-only behavior.
- **All prompts picker:** the lab adapts its five grouped prompts to the kit's visible composer suggestion select (the Console CSS hides the lower picker). Selection fills a single editable multiline composer and sends no request until the visitor presses Send.
- **Proxy branding:** the lab HTML declares `<base href="/">`, so the same kit logo (`./branding/ping-identity.svg`) resolves to the root SVG rather than HTML at the required trailing-slash proxy path. The kit overwrites a caller's optional logo, so the fix belongs in the lab HTML; pinned kit files remain untouched.
- These choices come from the published implementation and its passing consumer suite, not a lab-specific override. Canonical files remain byte-identical to shared `main` commit `008fc8cadc89b176d019bdecf0924ee0d7c76e40`, including the published picker fill-only fix from AI-DEMO-Standalone #1206, Console integration contracts, generic compact-caption fixes #1210, the standalone-portable tests and optional external-shell API through #1214, and the shared Reset correction from #1216. This lab uses the kit's built-in single header, not the optional external header. Unrelated submodule pins in shared history are deliberately not carried into this lab PR. The older `3b34968d` kit reference is superseded. Non-pinned standalone kit documentation and the page-scroll cursor companion are retained; only the retired Console-owned `Decision` is removed.

## Acceptance criteria

1. Current lab `main` merges without losing #44/#45 behavior. The run/reveal/Decision controller and Details remain common to both views; Console does not render a retired second Decision banner.
2. Required agent-run, evidence, TopMenu, diagram, Story and hop-detail copies and their pin files are byte-identical to the named shared commit; `node --test scripts/kit-pins.test.mjs` passes.
3. The five dropdown routes each fill exactly the declared prompt and send only their declared scenario. Console presets run immediately. Both preserve the editable multiline composer and unknown/ambiguous prompt protection.
4. Step calls only the existing reveal controller when a real partial run has another non-skipped entry; it never issues a run/answer request. The shared Top Menu Reset invalidates pending work and clears the same run in both views.
5. Protocol and Real behavior, reveal ordering, redaction, exact 80-character note, no-Classic/token/mobile behavior pass the complete lab gate. Build, doctor, content, UI/attribution and Gitleaks checks pass.
6. Fresh no-env OrbStack Docker and Chromium at 1600px/375px in light/dark verify Console, Details, shared state and actual parked-form accept/decline/cancel; screenshots are inspected.
7. An independent reviewer accepts the exact reconciliation diff before it is pushed to #43. Exact-head CI must run and pass before normal merge. No force-push, deployment, live tenant/gateway, credential or submodule-pin action is included.

## Unhappy paths

- Legacy Classic startup inputs fall back to Console; a partial reveal does not claim the run has no tokens.
- Unknown or ambiguous prompts send no run; unresolved starts/answers cannot restore or clear newer work after Reset.
- The real parked form remains operable on a phone without borrowing Details as evidence.
- Disagreements between earlier #43 code, the published kit, and #44/#45 are resolved by recorded published behavior, never by weakening a failing assertion without identifying the changed contract.
- Reset with no turns clears an ordinary or controlled composer draft and the stored chat; desktop and phone Reset both dispatch the one shared Start-over bridge. Edited prompts retain their exact submitted text, while unknown or combined form/URL readings stay protected rather than silently choosing a scenario.
- App awaits the single in-flight server reset shared with Start over. Success is announced only when the request resolves; an HTTP or network failure is visibly reported, with the local page already cleared. Neither Start-over success announcements nor a failed request produce a second call. Run, Send, presets and repeated Reset wait for that same request to settle; a refusal cannot race a replacement run against it.
- Reset clears runs but preserves the server's selected mode. A late successful mode reply reconciles the header and current-generation scenario/diagram data to that truthful server state without continuing the old Agent prompt. Once its acknowledged reply has started a dependent reload, a newer Reset or mode choice invalidates that reload's results; late starts and answers likewise cannot restore cleared work.
- The two fresh/mobile Start-over defects are canonical-kit behavior, so their fix is published from a dedicated shared worktree and re-vendored byte-identically with a new commit pin; the lab copy is never edited directly.

## Protected / out of scope

Do not alter lab-owned vendored bytes. No unrelated changes, live access, deployment or meta pin. Preserve pre-existing work in the original `console-view` worktree by doing all reconciliation only in `console-merge-43`.
