# Dropdown-only prompt draft spec

**Status:** agreed **Owner:** curtismu7

## Goal

In MCP Elicitation LAB's Agent chat, remove the duplicated prompt buttons and headings. A canned prompt selected from the visible **All prompts** composer select fills the message field like typed text, without starting a run until Send is pressed. On Console, the preset panel remains a separate immediate-run control.

## Acceptance criteria

1. Initially and after runs, the chat shows one canned-prompt control: the visible All prompts composer select. The lab does not supply a second internal picker. Console keeps the published immediate-run preset buttons; Details has none of the legacy What to type, Try next, Try a case that stops, Show all or prompt buttons. A short **How elicitation works** section above the Agent chat (not in the header) explains form mode, URL mode, the three responses, and continuation of the same tool call.
2. Selecting a prompt puts its text in the focused message field, resets the dropdown, and sends no API request or chat turn.
3. Send submits the populated text through the existing real-SDK flow. The dropdown retains all five choices.
4. Every choice maps to a real scenario; in particular, the fifth sends `form-only-refusal-real`, never the unknown-question reply. The form-only routing restoration is a narrow bug fix within this change.
5. The old booking form keeps its existing renderer and controls but uses airline booking content: traveller count (labelled **Travelers**), departure date, in-flight preferences and notes for the airline. Mock and real SDK outcomes describe the flight booking.
6. The lab opts into the shared multi-line composer: a three-row prompt field gives drafts room while Send remains beside the field, visible without scrolling the prompt control. Enter sends; Shift+Enter adds a newline.

## Unhappy paths

- Repeated selection must work and replace the current draft.
- Keyboard selection still requires Enter and must also fill rather than send.
- A picker without a fill handler keeps its existing callback behavior.

## Out of scope

- New protocol behavior, scenario ids, form controls, evidence or other labs. The airline wording may change the existing booking tool's data and outcomes, not the wire contract.

## Protected / must not break

- Free typing, Send and the existing elicitation flow.
- Shared component behavior unless the new opt-in fill mode is supplied; the vendored shared copy must match its canonical pin.

## Verification plan

- Verify the changed chat test fails before implementation and passes afterward.
- Run all lab tests and the production build.
- Browser-check the dropdown-only initial and post-run UI through the shared lab proxy, and complete the airline form in both themes at desktop and phone widths.
- Independent diff review before merge; merge and deploy only after the owner's approval in conversation.
