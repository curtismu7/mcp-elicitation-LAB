# Elicitation responsive release fixes

**Status:** draft  **Owner:** curtismu7

## Goal
Complete the production acceptance of the compact Elicitation Console by making independent evidence-panel collapse obey its 44px contract at phone widths and giving the introductory definition its intended teaching emphasis.

## Failing reproduction
At merge `c726b77dc7f7d56ad3a7a6af81d6bc92b4bd042a`, production Chromium at 375×812 measures `.console-trace` at 600px after “Collapse Agent activity,” while its sibling stays 600px. In the same deployed UI, `.console-summary` has computed `font-weight: 400` instead of the required 700.

## Acceptance criteria
1. At 375×812, collapsing either stacked evidence section produces a 44px-high section and leaves the other expanded evidence section at its prior height; expanding restores that height.
2. The introductory `.console-summary` computes to `font-weight: 700` without hiding or replacing its teaching copy.
3. Regression checks fail on `c726b77d` and pass with the smallest CSS-only correction.
4. Full affected tests/build, independent exact-diff review, exact-head and merged-main CI pass.
5. The exact merged image passes the production positive and negative Chromium matrices at 1600×1000 and 375×812 in light/dark, including restoration, presets, approvals, Reset, diagrams, Chat, and screenshot inspection.

## Unhappy paths
- No run / empty evidence: collapse remains available and does not create a run.
- Repeated collapse/expand: the two panels keep independent state and expanded sizing.
- Stacked phone widths: no horizontal page overflow; composer and Send remain reachable.

## Out of scope
No shared-kit redesign, run-lifecycle changes, API changes, hosted deployment, tenant/gateway access, credentials, or unrelated UI changes.

## Protected / must not break
Preserve `c726b77d` behavior for recorded-run restoration, run/approval fencing, 120–720px diagrams, desktop Chat floors, 200–320px stacked Chat, five Evidence views, and all teaching content.

## Verification plan
Add focused CSS-contract assertions, demonstrate their failure on the merge commit, apply only `console.css`, run full gates locally and in CI, obtain an independent exact-diff review, then deploy the exact new merge through local Compose/lab-proxy and rerun both production browser matrices before release.
