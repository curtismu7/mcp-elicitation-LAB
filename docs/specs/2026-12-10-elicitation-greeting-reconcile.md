# Elicitation greeting reconciliation spec

**Status:** failing reproduction on deployed `873c7c5b`; final acceptance pending  **Owner:** curtismu7

## Goal
Restore the required empty-chat greeting in mcp-elicitation-LAB without dropping the merged stacked-phone Conversation/approval-dock repair or unrelated canonical Console/Story behavior.

## Failing reproduction
On the exact deployed `873c7c5b` at 375×812 with a new workspace, the Console has its lab heading but zero exact matches for **“Welcome to Ping Air Agent, how can I help?”**. The required canonical change exists only in the isolated startup-greeting worktree, not canonical main `6b7291dc`.

## Acceptance criteria
1. A new empty Console and a Reset show exactly **“Welcome to Ping Air Agent, how can I help?”**; the task-specific explanation remains in Agent + Evidence. Greeting and stacked-phone regressions pass together.
2. The exact merged canonical Agent/Console/Consumer greeting behavior is re-vendored byte-for-byte with all required files and regenerated hashes; the lab application keeps its existing input, prompt, approval, evidence and Mock-only API behavior.
3. At 1600×1000 and 375×812 in light/dark, empty chat has the greeting, usable composer/Send and no horizontal overflow. After two turns and a tall third approval, Conversation keeps 96px client / 76px content excluding padding, approval controls and Send remain usable, and delayed-reply/Jump-to-latest works.
4. Canonical and lab receive independent exact-diff approval, exact-head and merged-main CI. Only the final exact lab merge is redeployed through the required lab-proxy hostname and both positive and negative matrices pass before acceptance.

## Unhappy paths
- Reset and an empty workspace must not produce an invented transcript turn or drop the explanation in Details.
- Existing phone Conversation must not again collapse below 76px because a starter is rendered.
- A tall same-dock approval, polling/Reset fencing and a delayed reply retain the earlier negative behavior; greetings never create runs or replay evidence.

## Out of scope
No startup-greeting base-branch rewrite, canonical unrelated mock/Story change, chat-agent rollout, run/API/protocol change, hosted deployment, tenant/gateway/credential action, unrelated container or submodule pin. Unrelated startup-worktree changes to empty-diagram sizing, consumer phone-panel placement and brand/mock rewrites are excluded here.

## Protected / must not break
The approved `#1312` stacked Conversation, natural bounded dock and mutation remeasure; 120–720px diagrams; run-derived evidence; 600ms presets; approval identity/resume; desktop Chat 300/340px, stacked Chat 200–320px, collapsed 44px panels, five Evidence views, four MCP terms and teaching copy. Existing updated labs and the scoped Mock-only A2A Console/Diagram/Talk-track candidate are untouched.

## Verification plan
Run the greeting regression against the deployed pre-change code (red), the reconciled canonical suite and lab full isolated gate (green), followed by independent review of each exact patch, both CI stages, exact local image/proxy asset comparison, and both inspected production browser matrices on the final merge.
