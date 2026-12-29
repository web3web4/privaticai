---
created: 2026-12-28 22:19
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'How to show when each output appeared and how long each pipeline step took.'
issue:
pr:
---

## Context

The user wants to know how long each output took: when it appeared, and how long each step took
(speech to text, translation, vowel marks and any other step).

## Plan

- [x] Trace what is timed today in the vision, conversation and conference pipelines.
- [x] Find the waits that no number covers.
- [x] Recommend what to measure, where to show it and in which order to build it.

---

## Outcome

Assessment from reading the code. Nothing was measured by running it, and no code changed.

### What exists today

| Output             | Clock time on the page | Duration on the page                      |
| ------------------ | ---------------------- | ----------------------------------------- |
| Conversation turn  | yes, with seconds      | one total for all stages                  |
| Vision caption     | no                     | one total (model, repair and vowel marks) |
| Conference caption | yes                    | none per caption                          |
| Conference segment | no                     | one total, for the last segment only      |

No step inside a total is timed.

### What the totals leave out

A spoken turn, in order:

| Wait                                                   | In today's total |
| ------------------------------------------------------ | ---------------- |
| Browser waits for 0.7 seconds of quiet after the words | no               |
| Upload of the recording                                | no               |
| ffmpeg converts the recording                          | no               |
| Stages: hear, language, answer, check, vowel marks     | yes, as one sum  |
| Browser starts to speak                                | no               |

- **Conference:** `latencyMs` starts when a segment is picked up. It leaves out the silence that
  closes the segment and the wait in the queue. `acceptedAt` is stored in
  `conversation/session.ts` but never read. In a busy room the delay a listener feels is
  therefore longer than the number.
- **The transcription is not shown when it is ready.** `Conversation` sends one `turn` event at
  the end, so the heard words wait for translation and vowel marks.

### Recommendation

Measure in core, attach the result to the output itself, and show it on request.

**The data.** One type in `packages/core/src/types.ts`, carried by `ConversationTurn`,
`CaptionRecord` and `Description`:

```ts
interface StepTiming {
  step: PipelineStep; // hear, language, answer, vowelling, ...
  ms: number; // our own monotonic clock, performance.now()
  loadMs?: number; // part of ms that Ollama spent loading the model
  model?: string; // the model or engine that really answered
}
```

A step that did not run has no entry.

- **Model load time matters most.** A first call or a model switch can cost seconds. Without
  `loadMs`, a slow translation and a cold model look the same. Ollama's `/api/generate` returns
  `load_duration`; `GenerateResponse` in `vision/ollama.ts` drops it. Whether the transcription
  endpoint reports any timing is not checked.
- **Name the vowel engine.** `addTashkeel` falls back to a second engine and returns only text.
  A vowel time means little without the name of the engine, so it must return that name too.
- **Parallel channels overlap.** Conference times per channel do not add up to the total. Show
  each step and the total; never show a sum as the total.
- **Cost is small in the conversation:** every stage already runs in one loop,
  `Conversation.run()`. Vision and conference need a timer around each call.

**The page.** Keep the clock time and one total. Put the steps behind a closed "details" control.
The numbers below are invented:

```text
22:18:05 · 4.2 s  ▸ details
hear 1.1 · language 0.0 · translate 2.6 (model load 0.9) · vowel marks 0.5
```

The total should start when the person stops speaking, because that is the delay they feel. The
browser adds the quiet wait, the upload and the time until speech starts. The numbers are never
spoken and never sit in an `aria-live` region.

### Order

1. **Step times on each output**, conversation first, then vision and conference.
2. **The waits outside core:** browser, ffmpeg, conference queue, speech start.
3. **Show the heard words early**, before the translation. This makes the page feel faster and is
   the only item here that does. Nothing new is spoken.
4. **Save step times in the record**, to compare models over many runs. One JSON text column; the
   record already adds columns to an old file.

### Related work

- `todo/features/2026-12-23-0348-live-web-view-of-each-pipeline.md` shows each step while it
  runs. It should come after item 1 and reuse the same measurement, not add a second timer.
- `doing/features/2026-12-28-1852-multi-engine-tashkeel-selection.md` changes
  `vision/tashkeel.ts`. Returning the engine name should wait for it or be done inside it.

### Notes

Choices for the user, each with the proposed answer:

- Show the steps on the page only, or also save them? Proposed: page first (items 1 to 3), saving
  later.
- Show the steps by default? Proposed: no, behind "details".
- Terminal too? Proposed: only the total it prints today.
