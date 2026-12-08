# Dropdown-only prompt draft spec

**Status:** agreed **Owner:** curtismu7

## Goal

In MCP Elicitation LAB's Agent chat, remove the duplicated prompt buttons and headings. A canned prompt selected from **All prompts** fills the message field like typed text, without starting a run until Send is pressed.

## Acceptance criteria

1. Initially and after runs, the chat shows one canned-prompt control: All prompts. No What to type, Try next, Try a case that stops, Show all or prompt buttons.
2. Selecting a prompt puts its text in the focused message field, resets the dropdown, and sends no API request or chat turn.
3. Send submits the populated text through the existing real-SDK flow. The dropdown retains all five choices.

## Unhappy paths

- Repeated selection must work and replace the current draft.
- Keyboard selection still requires Enter and must also fill rather than send.
- A picker without a fill handler keeps its existing callback behavior.

## Out of scope

- Changes to scenarios, the real wire, evidence or other labs.

## Protected / must not break

- Free typing, Send and the existing elicitation flow.
- Shared component behavior unless the new opt-in fill mode is supplied; the vendored shared copy must match its canonical pin.

## Verification plan

- Verify the changed chat test fails before implementation and passes afterward.
- Run all lab tests and the production build.
- Browser-check the dropdown-only initial and post-run UI through `https://local.ping-devops.com:8443/mcp-elicitation-lab/`.
- Independent diff review before merge; merge and deploy only after the owner's approval in conversation.
