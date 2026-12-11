# Elicitation Console diagram-fit repair

**Status:** source gates and isolated built-image browser verification passed; final exact-diff review, matching-head CI and publication approval pending. Uncommitted and undeployed.  **Owner:** curtismu7
Canonical spec: `AI-DEMO-Standalone/docs/specs/2026-12-10-console-generated-fit-placeholders.md` (this branch's canonical PR).

## Goal

Give the generated request flow its measured full-route height and retain short Agent activity and Token chain panels saying **No content**, while Show details keeps the complete evidence.

## Acceptance and protected behavior

1. Unsaved diagrams use measured complete route bounds; existing saved/manual 120–720px sizes, controls, Reset positions, pan/zoom, numbered routes and the optional steps strip remain.
2. Only this lab's adapter sets `consoleEvidence="placeholder"`; canonical defaults and Details are unchanged.
3. Exact startup/Reset **“Welcome to Ping Air Agent, how can I help?”**, tall approvals (76px Conversation content + 20px padding), delayed replies, one reveal engine, no network or live access remain.
4. Vendored files are byte-identical to the canonical change under review, their SHA-256 pins are regenerated, and no shared file is hand-edited.
5. Exact-size Chromium checks pass at 1600×1000 and 375×812, light/dark, including controls, no horizontal overflow, tall approval/delayed replies, saved/fitted diagram restoration and Details evidence. The completed run uses its settled actor/route/full-caption bounds, rather than the superseded fixed **410px** estimate; phone reflow may settle at a different height after restoration. Settled labels retain at least **1px** screen-space clearance from actors, adjacent actors do not overlap, and moving an actor updates its caption geometry before Reset positions restores both. Placeholder mode uses a **322px** desktop Chat row (45px header + 96px transcript + 179px dock + 2px border) with a locally scrolling transcript that cannot enter the dock. The complete composer and Send remain reachable below the diagram. Full-evidence Consoles keep their established Chat sizing. Independent review and CI precede owner-approved deployment.

## Out of scope

No redesign of diagram routes/labels/actors, removal of evidence panels, lab engine/reset changes, live tenant calls, or deployment without approval. This supersedes only the older 120px automatic-height decision; its resize range stays protected.

## Review follow-up

An independent canonical exact-patch review found a post-drag same-cast width-reflow hook-order crash. The shared repair removes the early return and reconciles changed descriptors only after all later hooks commit, preserving existing dragged positions. The regression failed on the old guard and passes with the repair; direct Chromium changed the real viewport from **1600→1560px** and **375→335px**, kept the cast and every dragged graph position, and reported no hook/page errors. A frozen pre-repair lab patch was independently accepted with no P0–P3 findings, but that historical verdict does not accept this repaired tree; both complete final patches require fresh acceptance.

The independent complete 19-file lab-patch review **ACCEPTED with no P0–P3 correctness or regression findings**, including post-drag hook ordering, generated geometry, scoped placeholders, complete Details, held Story reachability and saved sizing. It was a static review and did not reproduce runtime evidence. The accepted lab patch SHA-256 is `f63403804fa4f6b0872f04a8c049d4c87916b81060a35eb3f7c03e83eae7f0f8`; canonical acceptance, matching-head CI and owner approval still do not follow automatically.

Repaired candidate image `sha256:e59a6e1d3749e574208a796d559c9e1075eeec61d8024af4269fe6e13f34f782` remains loopback-only on 6848/proxy 6849. Canonical/mock **49 files / 1,346 tests**, lab **103 server + 1,382 web PASS / 1 intentional SKIP + 105 native checks**, both builds, doctor **13/13**, smoke **27/27**, agent criteria **24–29** and unchanged **4/4 positive + 7/7 negative browser groups** PASS. Agent criteria have two advisory 28.extra notes; generic pinned CSS checks remain non-green as recorded in the conversion document. Production 6800 is untouched. Final exact-diff acceptance, matching-head CI and explicit owner approval remain pending.
