---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'One guard for an answer that repeats a fragment of itself, so a degenerate reply is discarded like a refused one - never spoken.'
issue:
pr:
---

## Context

Arabic `guide` once looped on one phrase until the token limit. `normalize()`
(`packages/core/src/vision/prompts.ts`) strips frame prefixes and cleans an answer for
speech — including dropping the contract silence words ("لا شيء", "nichts") — but nothing
guards an answer that repeats one fragment of itself. Such an answer would be spoken as if
it were an answer. Non-negotiable 1 covers both directions: nothing the model merely
"thinks" is spoken, and an answer that was not actually produced is never spoken as if it
were. A repeat-loop guard is the missing half of the silence-word contract.

There is no vision-side "too long" verdict to copy: the only length check is
`CANNOT_MAX_WORDS` (8) for refusals, and `num_predict` caps the model at 400 tokens, which
a loop fills. So the guard is a new verdict, not a copy of an old one. It should reach the
engine through the existing discard path (`retried` / `rejected` in `engine.ts`).

## Plan

- [ ] Trace first how the bare silence word is dropped today (the single-word answer path in
      `prompts.ts`) — the loop guard returns the same verdict it uses, so an empty result
      flows to the engine's existing discard, with a reason the HUD can show. No new event
      kind.
- [ ] Add the guard to core's normalisation: detect the shortest repeating fragment covering
      most of the answer (one threshold, written beside the check, not in a host); treat a
      hit like the existing wrong-script verdict, through the engine's discard path.
- [ ] One report per discarded answer: `engine.ts` already reports one per distinct raw
      answer, so a stuck scene repeating does not spam — confirm the new guard lands on that
      path, not beside it.
- [ ] Fixtures both ways: the recorded Arabic loop (discarded) and a legitimate repeated
      short answer — a corridor that keeps going (spoken). The guard must not eat honest
      repetition.
- [ ] Measure, do not guess the threshold: replay the saved frames through `prompt-lab` and
      count what the guard would discard; zero false drops on the fixture set before merge.
- [ ] Tests in `packages/core/test` for the detector per script (Arabic, German, English),
      the discard path through the engine, and the speech path proving the loop never
      reaches `normalizeForSpeech`'s output.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
