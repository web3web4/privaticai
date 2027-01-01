---
created: 2026-12-30 12:32
created_by: 'Copilot SDK in VS Code'
summary: 'Ring presses say what they did, a clearer map, spoken status and spoken question.'
issue:
pr:
---

## Context

A blind wearer cannot tell the mode presses apart, and the map is hard to
remember. The user asked to implement the
[ring map proposal](../../review/analysis/2026-12-30-1215-ring-mapping-ux.md).

## Plan

- [x] Say the mode name on a ring mode press and look at once, without losing the look while the engine is busy.
- [x] Move Hazards to stick forward, Find door to stick right, Read people to top B.
- [x] Hold top D to hear mode, running or paused, and a fault.
- [x] Top C takes a spoken question on the page; the terminal keeps the typed question.
- [x] Keep core at one dependency, validate the new request body, speak only answers that were really produced.
- [x] Update tests and docs, then run the quality gates.

---

## Outcome

All four steps of the proposal work in code. The button table is in
[docs/RING-MAP.md](../../../docs/RING-MAP.md). The engine also waits for a running
analysis in `describeNow`, so a press is not dropped.

Verified on 2026-12-30 in a temporary copy of the repository. The copy used the
staged versions of the tashkeel files, because the working tree does not build:
`cattTashkeel.ts` and `kuwainTashkeel.ts` are deleted and still imported.

- Build, type check, lint, format check and Markdown lint pass.
- `actionlint`, `plans.mjs check` and the one-frame smoke run pass.
- Tests pass, except three core voweller tests in code this task did not change:
  `keeps the sentence when the voweller is not there`, and the two
  `a declared dialect is rewritten once for the room` tests.

### Notes

- Not tried with the ring, a real browser microphone or a blind user.
- The Arabic, German and Turkish spoken words need a check by a speaker.
