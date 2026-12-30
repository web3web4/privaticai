---
created: 2026-12-29 23:26
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Turn a dialect into its vowelled standard form before translating, and show that shared work once per row.'
issue:
pr:
---

## Context

The user wants a dialect room to be turned into a clean standard form first, and every
translation to be made from that form. For Egyptian Arabic the form is Standard Arabic **with
vowel marks**. The design must work for any language that has dialects. On the page, the shared
work is shown once per row, in the first column.

What is wrong today (`packages/core/src/conversation/session.ts`):

- **Bug.** When the rewrite is refused or fails, the Standard Arabic column (`ar!`) shows the
  Egyptian words as a normal `ok` caption, and a follower's browser reads them aloud. This
  breaks D49 and Non-negotiable 1. Reproduced with stub models:
  `ar! ok - انا رايح السوق دلوقتي`.
- Translations made after a refused rewrite do not say that they were made from the dialect.
- The shared rewrite is listed, and counted in the total, under every language.
  `columnSteps()` in `apps/web` guesses which steps are shared from their order.
- The rewrite runs even when only the room's own column is open.
- Translations read the standard sentence without vowel marks.

## Plan

### 1. Fix the refused rewrite (can ship alone)

- [x] A refused or failed standard form makes the `ar!` caption `source-only` with its rule, so
      it is never spoken.
- [x] Translations still come from the words heard, and carry a warning that names the rule.
- [x] Tests in `packages/core/test/session.test.ts` for refused, failed and no text model.

### 2. One standard form stage in core

- [x] One function makes the standard form once per segment: rewrite, `checkRewrite()`, then the
      language's finishing step. It replaces `rewriteSegment()`, `vowelRewrite()` and `shown()`.
- [x] Declare the finishing step as data in `variety.ts`, typed
      `Record<SpokenLanguage, ... | null>` (Arabic: vowel marks). A new language must then
      choose at compile time. A new dialect is one `VARIETIES` entry.
- [x] Translations and the context sentences (`recent`) read the finished form. The room's own
      column still shows the words as heard and waits for nothing.
- [x] Skip the stage when no channel other than the room's own is open.
- [x] Honour the vowel marks on/off setting through `SessionSettings`. The conference ignores it
      today.

### 3. Separate shared work from a channel's own work

- [x] In `packages/core/src/types.ts`, `CaptionRecord` gets `sharedSteps` (wait for quiet,
      queue, speech to text, standard form, vowel marks) and `standardRule`. `steps` holds only
      the channel's own work.
- [x] Delete `columnSteps()`, the `SHARED_STEPS` guess and `postTranscriptionMs`.
- [x] `packages/history` stores both new fields. No new dependency.

### 4. Conference page

- [x] Rename the first column "Time" to "Said" and give it more width. It holds the time, the
      audio length, the Standard Arabic sentence (only when that column is closed, with `lang`
      and `dir`), a refusal once per row, and one "shared" timing disclosure.
- [x] Each language column times only its own work. "Shown at" and "since start" stay as plain
      lines under the list.
- [x] Wording: room picker "translated through Standard Arabic"; column kind "standard form";
      step name "to standard form"; rules card "Rules for turning a dialect into its standard
      form"; replace the note "A standard variety is rewritten into nothing". Take variety
      names from data, never a fixed "Arabic".
- [x] Full-screen viewer: a refused `ar!` caption says it is not Standard Arabic.
- [x] Stays usable on a phone, and works with a keyboard and a screen reader.

```text
Said                      │ As the room said it │ English        │ German
22:18:05 · 3.1 s of audio │ انا رايح السوق…     │ I am going to… │ Ich gehe…
Standard Arabic:          │ 1.1 s ▸             │ 0.9 s ▸        │ 1.1 s ▸
أَنَا ذَاهِبٌ إِلَى السُّوقِ…       │                     │                │
shared 2.6 s ▾
 • wait for quiet 0.7 s
 • speech to text 0.4 s · model
 • to standard form 1.2 s · model
 • vowel marks 0.3 s · ichkil
```

### 5. Check the effect of the vowel marks

- [ ] Add `--no-tashkeel` to `tools/conference-eval/run.mjs`. On kept Egyptian audio with
      reference texts, compare translation score and time with and without marks. Report the
      result to the user; do not change the behaviour without asking.

### 6. Documents and gates

- [x] Update D49 and D55 in `docs/DESIGN-DECISIONS.md`, `docs/ARCHITECTURE.md`, X5 and A19 in
      `docs/REQUIREMENTS.md`, and the dialect section of `README.md`.
- [x] Run the quality gates from `AGENTS.md`, then check one Egyptian room in the browser.
- [x] User review (2026-12-30): "Said" holds only the time, the audio length and the wait for quiet. Each time sits in the column whose stage did the work, and the standard form has its own column even when that channel is closed.
- [x] User review (2026-12-30): a cell's timing label shows one total and repeats no step. Rewrite the wording and the order of everything in the label and the opened details.

## Rationale

- **Fields on the caption, not a new event.** A page that joins mid-talk and the record both
  receive captions only. Each caption stays complete without a join, at the price of repeated
  values.
- **Surfaces left unchanged.** Talk and Translate have no dialect choice, the Live page shows
  vision captions, and no page lists stored conference captions.
- **Risk accepted by the user's choice.** Translations will wait for the vowel marks. Nothing
  shows that marks help a small local model translate, and a wrong mark can mislead it. D49
  keeps them out today. Step 5 measures this.
- **Related cards.** The multi-engine vowel card changes `vision/tashkeel.ts`; this plan uses
  `addTashkeel()` unchanged. `translate-from-audio` should take the standard form as its text.

---

## Outcome

A dialect room now makes its standard form once per segment (rewrite, check, vowel marks),
and every translation and context sentence reads that finished form. A refused or failed
rewrite is `source-only` in the standard column and is named in `standardRule` on the
translations. Captions carry `sharedSteps` and their own `steps`. The page shows each time
under the stage that spent it: **Said** (time, audio length, wait for quiet), the room's words
(queue, speech to text), the standard form (rewrite, vowel marks) and each translation. The
standard form has a column even when its channel is closed, and a follower's single column
lists every stage.

A second pass replaced the first implementation, which had these defects: the shared list
dropped the rewrite and vowel-mark steps and all model names; the room and standard columns
had no details; the closed-column standard sentence could never appear; a refused translation
was labelled "not Standard Arabic" on the full screen; translations read the unmarked text;
a room-column-only session emitted no `segment` event; and switching vowel marks off did not
reach Arabic translations or a running session.

Verified by the quality gates and by a browser check of an Egyptian room with `gemma4:e4b`
and synthesized speech: standard channel closed, open and refused; follow mode; both
full-screen viewers; a phone width; and the keyboard. The one `format:check` warning is in an
unrelated file in `done/` that fails at `HEAD` too.

### Notes

Deviations from the plan:

- The user replaced the first-column design of plan item 4 on 2026-12-30 (last plan item).
- A translation made after a refused rewrite carries the rule in `standardRule`, not also in
  `warning`. One field per fact: the page prints it once per row, the full screen per caption.
- With the room's channel closed, its speech-to-text time moves to the next column.

Step 5 is unticked: the kept Egyptian audio has no `.ref.txt` files, so no translation score
could be measured. Measured on its 11 segments, warm, `gemma4:e4b`:

| Vowel marks | English s/caption | German s/caption | German refused |
| ----------- | ----------------- | ---------------- | -------------- |
| on          | 0.8               | 1.0              | 1              |
| off         | 0.8               | 0.9              | 0              |

Not tested: a real screen reader.

Choices still open, each with the proposed answer:

- Should translations keep reading the vowelled form? Proposed: yes, until reference texts
  give a score.
- Should a room that already speaks Standard Arabic also get vowel marks before translation?
  Proposed: no. Only dialect rooms, until a score shows that marks help.
- Should Talk and Translate offer dialects too? Proposed: not in this card.

### Review

2026-12-30, Copilot (review agent). **Accepted.** No blocking finding.

Checked: the staged diff; `typecheck`, `build`, `test`, `lint`, `lint:md`, `actionlint` and the
demo run pass; an Egyptian room on an isolated host with `gemma4:e4b` and synthesized speech,
both with a good rewrite and with one refused for its script, in the table, at phone width and
on the full-screen pages. A refused standard form is labelled everywhere it appears.

Findings, none returned:

- Step 5 stays unmeasured, as the Notes say. It is parked in `todo/notes.md`.
- `format:check` still flags one file in `done/` that this card does not touch.
- `plans.mjs check` failed on a `done/` card that named the multi-engine card under `doing/`.
  The reviewer corrected that path.
- A real screen reader is still untested.
