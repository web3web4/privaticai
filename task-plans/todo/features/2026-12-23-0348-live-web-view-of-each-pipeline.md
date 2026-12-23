---
created: 2026-12-23 03:48
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Live web view of each pipeline step (camera to speech, conversation, conference): its state, time and why nothing was spoken.'
issue:
pr:
---

## Context

A sighted helper or a demo audience cannot see where a sentence is, how long each step takes,
or why nothing was spoken. The view shows every step as it runs, with its state (waiting,
running, done, skipped, failed) and its time, in three pipelines:

| Pipeline     | Steps                                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------------------------- |
| Vision       | take frame → vision model → script repair → vowel marks → repeat guard → speech                                 |
| Conversation | record → the stages of `TRANSLATE_STAGES` (`packages/core/src/conversation/stages.ts`) → speech                 |
| Conference   | cut segment → hear → dialect rewrite, once per segment → per language: translate → check → vowel marks → speech |

What exists today:

- `Engine`, `Conversation` and `ContinuousSession` report results (`analysis`, `description`,
  `silent`, `turn`, `segment`, `caption`, `gap`, `error`). No event says that a step started.
- Recording and speech happen in the browser tab. Core never sees them.
- The conversation already walks one table of stages in one loop (`Conversation.run()`).

## Plan

- [ ] Declare `PipelineStep` in `packages/core/src/types.ts`: pipeline, run number, step,
      language channel (conference only), state, reason, duration. It carries no sentence and
      no model output. `waiting` is never sent: the view derives it from the list of steps.
- [ ] Declare the steps and labels of each pipeline once in core. The conversation list comes
      from `STAGE_ORDER` and `TRANSLATE_STAGES`, not from a second copy. No host branches on a
      step name.
- [ ] `Conversation` emits `step` from the `run()` loop. A stage with no work reports
      `skipped` with a reason (typed words are not heard; a German answer gets no vowel marks).
- [ ] `Engine` emits `step` for each vision step. The extra hazard pass is its own run.
- [ ] `ContinuousSession` emits `step` per segment and per language. A dropped segment shows
      as a run that was skipped, with the reason.
- [ ] Reporting adds no model call and no wait, and a failing listener never stops a run. The
      history record does not change. No new dependency; no output or process handling in core.
- [ ] Core tests with fake clients: step order and end state for success, nothing to say,
      repeat, refused answer, failure and timeout.
- [ ] The web server relays `step` over SSE. `StateDto` carries the step lists and the newest
      run of each pipeline, so a page that opens in the middle of a run is correct. Test it.
- [ ] A pure, tested function folds the events into the view. It never mixes two runs or two
      languages.
- [ ] One `PipelineView` component on `/`, `/talk`, `/translate` and `/conference`.
- [ ] The tab adds its own steps: recording, and speech from the start, end and error events
      of `speechSynthesis`. Speech that is off shows as skipped; an interrupted sentence says so.
- [ ] No `aria-live` on the view, so a screen reader does not talk over the sentence. State is
      shown in words, not only by colour. Usable on a phone.
- [ ] Docs: `docs/ARCHITECTURE.md` (events and protocol), a new entry in
      `docs/DESIGN-DECISIONS.md`, and the page descriptions in `README.md`.
- [ ] Gates from `AGENTS.md` → `Commands`. In the browser: vision with the demo source,
      conversation and conference with real models. Stop every process started.

## Rationale

- **Core reports the steps.** A browser that guesses them from result events cannot show what
  is running now or which step failed.
- **The view sits on the page that owns the function**, not on a new page. The microphone and
  speech belong to one tab, so a separate page could not show them.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]

### Notes

Choices to confirm before the work starts; the plan assumes each proposed answer.

- Should the view be open by default? Proposed: closed, with one button, and the browser
  remembers the choice.
- Should the terminal HUD show the steps too? Proposed: no. Only vision runs in the terminal,
  and the request is about seeing all three.
