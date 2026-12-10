# Elicitation explanation and compact Console spec

**Status:** agreed  **Owner:** curtismu7

## Goal
Explain directly below the Console header what Elicitation means, and adopt the separately reviewed compact shared-kit diagram without changing this lab's one-run conversation or evidence behavior.

## Acceptance criteria (each one a runnable check)
1. The visible summary after the Console heading explicitly starts by defining **Elicitation** as a server pausing a tool call to request missing input or an out-of-band interaction, and explains Form mode, URL mode, accept/decline/cancel and returning the answer to that same call.
2. The shared diagram follows the finally merged AI-DEMO-Standalone#1304 compact defaults: 120px on desktop and phone. Its actors, run-derived request/response routes, legend, Reset positions and 120–720px resize control remain usable.
3. Console and Details retain one mounted agent, conversation, draft and run; the five Evidence views, five existing prompts and existing Mock controls are unchanged.
4. Desktop and phone browser checks inspect light and dark themes before and after a run, exercise diagram resizing, and confirm no first-load automatic scrolling or horizontal overflow.
5. The kit files and pin metadata match the reviewed shared-kit commit byte for byte. Tests, production build, independent exact-diff review and exact-head CI pass. Publication remains a draft and unmerged.

## Unhappy paths (each needs a check too)
- No run: do not add actors or evidence; keep the existing empty state.
- Parked elicitation: the same conversation receives the answer; do not create a second dialog or run.
- Small screen and expanded content: resizing and ordinary page scrolling remain available; no automatic scroll on load.

## Out of scope
No first-screen content removal or broader shared-kit redesign, no live/Real tenant or gateway activity, no credentials, deployment, merge or submodule changes. Other worktrees and their first-screen work remain untouched.
