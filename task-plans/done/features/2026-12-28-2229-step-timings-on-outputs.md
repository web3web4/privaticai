---
created: 2026-12-28 22:29
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Show how long each pipeline step took on every output, show the heard words early, and save the step times.'
issue:
pr:
---

## Context

One total per output cannot say whether a slow answer was a cold model, the translation or the
vowel marks. The user asked to implement the recommendation of
`2026-12-28-2219-per-step-pipeline-timings.md`.

## Plan

- [x] `PipelineStep`, `StepTiming` and `HeardTurn` declared once in core types; `steps` on turns,
      captions, descriptions and analysis records.
- [x] Time the conversation, vision and conference steps, with model load time from Ollama.
- [x] Count the waits outside core: end of speech, upload, audio conversion, conference queue,
      voice start.
- [x] Show the total on each output with the steps behind a closed "details" control.
- [x] Show the heard words before the translation; never speak them.
- [x] Save the steps in the record, in all three tables, also in an older file.
- [x] Rules: no new dependency, no core process concern, boundary input validated, failures
      reported, numbers never spoken and outside `aria-live` text, usable on a phone.
- [x] Tests and docs.
- [x] Review: keep every turn in the record and in the /talk list across restarts and model or language changes.
- [x] Review: correct the README end-to-end figure and say what a total includes; make the conference 'Last part of the room' time agree.
- [x] Review: keep the previous translation visible on /translate and / while the next sentence is answered.
- [x] Conference: send the room's own words before the dialect rewrite; vowel the standard form only for the column that shows it.
- [x] Show the length of each audio slice, and of each Talk recording.
- [x] Show when each turn and caption was ready.
- [x] Load the local vowel engine for a conversation with Arabic.
- [x] Show the time once on /record, and drop the 1 ms queue entry.
- [x] Show only post-transcription steps in the Standard Arabic detail for a dialect room, while retaining the saved timings.
- [x] Measure the Standard Arabic total from transcription completion, without changing source and translation totals.
- [x] Each language column shows its total since its own work started, beside the step that closed it
- [x] The details list shows only each step's own time since the step before it
- [x] Every translation column, not only Standard Arabic, shows only the steps after speech to text
- [x] The wait for quiet, with its time, moved out of the columns into the row's Time column
- [x] Opened detail leads with the step total, lists the steps, and ends with the ready time and the time since the whole task started
- [x] Pass the stored end-to-end time to a conference column as its since-start figure, and show it only where it differs from the column's own total

---

## Outcome

**Built.** `packages/core/src/timing.ts` wraps the text client, so a step records the model and
its load time without each pass knowing it is timed. A step that asked nothing has no entry.
The design is D55.

**Changed meanings.** The total of an exchange and of a room caption now starts when the speaker
stopped, so it is larger than before.

**Verified.** Build, typecheck, tests, lint, format, Markdown lint, `actionlint` and the demo
smoke run pass. With a production server, real `gemma4:e4b` and a recording generated to a file:

| Step           | First (cold) | Second (warm) |
| -------------- | ------------ | ------------- |
| speech to text | 9.7 s        | 0.15 s        |
| translation    | 0.34 s       | 0.27 s        |
| vowel marks    | 0.66 s       | 0.30 s        |

In the browser at phone width: the early words appeared, "details" listed the steps, and the
voice start was added. `speechSynthesis` was replaced by a stub, so nothing was heard. Vision
steps and conference captions are covered by tests only, not by a run in the browser.

### Notes

- A cold speech model is inside "speech to text": the transcription call reports no load time.
- The full-screen `/conference/<channel>` view shows no step times; it is for an audience.
- The terminal prints only the total it printed before.
- Silent presses, failed turns and dropped segments have no step list.
- `addTashkeel` now takes an optional meter.
  `2026-12-28-1852-multi-engine-tashkeel-selection.md` changes the same function and must keep it.
- `2026-12-23-0348-live-web-view-of-each-pipeline.md` plans a type called `PipelineStep`. The
  name is now the step names in core; that card needs another name for its event.

### Self-review

2026-12-28, by Copilot (Copilot SDK in VS Code), the author, at the user's request. An author
cannot accept. **Verdict: return.**

The timing works in all three pipelines. Checked live with real models, which also covers the
vision and conference paths that the text above calls tested only:

- Vision: model 12.3 s, of which 10.0 s was loading; vowel marks 5 ms (`ichkil`); saved.
- Conversation on a cold `gemma3:1b`: translation 1.9 s, of which 1.3 s was loading.
- Conference with three channels: each caption listed its own steps.
- No live region holds the details, and the pages reported no errors.
- The gates passed after the last code change.

#### High level

1. **Priority 1. Turns are lost, so models cannot be compared.** `turns.seq` is the primary key,
   and a new `Conversation` starts at 1 after a restart or a model or language change.
   `recordTurn()` fails and the web host ignores the result. Reproduced: two turns around a model
   change, one stored. `/talk` also drops the older exchange from its list. The bug predates this
   work, but the saved step times depend on it, and I did not test a model change.
2. **The clock time does not say when the text appeared.** A turn shows when the server started
   it, a vision sentence when it was ready, a room caption when the speaker began. The user asked
   when each transcription was presented. Proposed: show when the output was ready, everywhere.
3. **Saved times have no view.** `/record` shows frames only. Turn and caption steps are read
   through the API or SQLite.
4. **Totals changed meaning and do not all agree.** Exchanges and captions now include the waits;
   older rows do not. "Last part of the room" on `/conference` still excludes them. Only the
   speaking tab counts the voice start, so another tab and the record show less.

#### Details

1. `README.md` still says a spoken sentence takes about 0.9 s end to end. The card shows the same
   warm turn as about 1.5 s, because of the 0.7 s wait for quiet.
2. `/translate` and `/` replace the previous exchange with the early words. The other person can
   lose the translation they are still reading, and "swap languages" still names the previous
   speaker.
3. The conference table has a "details" line in every cell. It is noise on a projected screen and
   for a screen reader that reads the table.
4. `/record` shows the total twice ("252 ms" and "0.3 s · details"). The history lists use
   milliseconds and the cards use seconds.
5. A 1 ms queue is listed as "wait in line". The conversation gives `addTashkeel` a client that
   is already timed, and it wraps it again: harmless, but confusing.
6. No test covers the conversion wait, the voice start or the transcript update.

### After the review

- **The room's own column** is sent before the dialect rewrite, so it lists and waits for
  nothing else. Vowel marks of the standard form are made only for the column that shows it.
- **Audio length** is shown per conference row and per Talk recording; the ready time is shown
  on a turn and under "details" of a room caption. Both are saved.
- **Lost turns** are fixed: a turn number comes from the clock. A refused write now warns.
- **Talk** loads the local vowel engine when the pair has Arabic.
- High level 2 and details 1, 2 and 4 are fixed. A conference row keeps the time it was said.
- Left as they are: saved times have no comparison view (high level 3), the voice start is known
  only to the speaking tab, the conference table has "details" in every cell, and finding 6.

Checked live with real models: an Egyptian room with three columns (the room's column listed
only the quiet wait and speech to text), and Talk turns kept across a model change and a server
restart, with `ichkil` at 4 ms. The gates pass.

### Two steps of the design, kept for the record

Both were built and tested, then replaced by the two sections below: listing only
the steps after transcription in a dialect room's Standard Arabic column, and
measuring that column's total from the end of transcription. The rule is now the
same for every translation column, and the record kept both numbers, so the
storage and upgrade tests written then still apply.

### Column totals and the shared wait

Every conference column now shows its own total beside the step that closed it,
and its **details** list only the time of each step since the step before it. The
filter that used to apply only to a dialect room's Standard Arabic column applies
to every translation column: a translation shows the work that started when the
words were known. The room's own column keeps its recording steps. The wait for
quiet, which every column shares, left the columns and is printed once in the
row's `Time` column, under the clock and the length of the audio.

A column's total is the sum of the steps it lists. The number the engine stored
starts at the speaker's pause, so it counts the shared silence and the shared
transcription — the two things the row now shows. A record that carries no steps
falls back on the number that always meant its own span: the end-to-end one in the
room's column, the post-transcription one in a translation, and nothing where
neither exists.

`columnSteps`, `rowWaitQuiet` and `columnTiming` are pure and live in
[caption-lines.ts](../../apps/web/src/components/caption-lines.ts) so the node test
environment can cover them; `stepTimeLabel` in
[labels.ts](../../apps/web/src/components/labels.ts) is the short step name a
summary uses, without the model. `README.md` and D55 in
[docs/DESIGN-DECISIONS.md](../../../docs/DESIGN-DECISIONS.md) were rewritten for
the new split; the old "Standard Arabic only" wording is gone.

Verified: build, typecheck, tests, lint, format check, Markdown lint,
`actionlint` and the plan check pass, and the demo smoke command exits 0 (it
reports nothing to report, so it does not verify a spoken sentence). The rendered
summary and detail list were checked through `react-dom/server` for a source
column, a translation column and a record with no steps. The live page was not
checked: a dev server the person owns is running on port 3000, and it was left
alone.

### The opened detail

The detail list now reads as an answer rather than a dump. It leads with the total
of the steps it lists, on its own line, then the steps, then when the caption was
ready, then how long the whole task took:

```text
step total 1.0 s
vowel marks under 0.1 s
dialect rewrite 0.9 s · gemma4:e4b
vowel marks under 0.1 s · ichkil
shown at 11:20:28
1.3 s since start
```

The two totals answer different questions and are both named, so neither reads as
a mistake in the other: "step total" is the delay this language caused, "since
start" is the delay the listener felt, from the speaker's pause. `columnTiming`
gains `sinceStartMs`, which is the end-to-end time the record already kept, and
[conference.tsx](../../apps/web/src/components/boards/conference.tsx) passes it to
every column. `StepTimes` prints that line only when it differs from the number it
already shows, so a page with one caption, where the two are the same span, still
shows one figure. Core was left alone: the stored latency is the span the listener
waits through, which is what this line means.

Verified: build, typecheck, tests, lint, format check, Markdown lint, `actionlint`
and the plan check pass, and the demo smoke command exits 0. The detail list was
rendered through `react-dom/server` for a conference column with both totals, a
column with no separate since-start figure, a record with no steps, and a caption
with no timings at all. The live page was not checked: the port 3000 dev server
belongs to the person and was left alone.

### Review

2026-12-29, by reviewer-1 (Copilot SDK in VS Code), at the user's request. **Verdict: accept,
with the two scope strays below to drop before the commit.**

Read from the problem, not from the diff: a slow answer has to be explainable as one of a few
named waits, without a second tool. The delivered design answers that, and the split it ended in
is the right one — a column shows only the work its own language caused, the row shows the wait
every column shares, and the number the record kept is still there under "details" as the delay
the listener felt. Keeping that second number instead of correcting the first is the right call.

**Verified by running, not by reading.**

- Every gate re-run on the final tree: typecheck, build, test, lint, format check, Markdown lint,
  `actionlint` and the plan check all pass.
- The record path was reproduced from scratch: a fresh database, `--demo --language en --record`
  produced a sentence and stored `steps` as `[{"step":"look","ms":1937,"loadMs":2,"model":"…"}]`.
  The demo's "nothing to report" with the default language is the one-word Arabic rule meeting a
  synthetic scene, not a fault here; that caveat can be retired.
- The disclosure really is a disclosure: the built CSS keeps Tailwind's `summary` list-item
  marker and `globals.css` overrides nothing, so the screen-reader-only "details" costs no
  affordance.
- Dependency counts and core hygiene held: core still has `sharp` alone, history and settings
  still have none, and `timing.ts` writes nothing to the process. `vision/prompts.ts` is
  untouched, so nothing new can carry model reasoning toward speech.
- The old API left nothing behind: `captionDetailSteps`, `detailNote` and `afterTranscription`
  have no references. The dialect rule now lives once, in core.

**Fixed during the review.** The module map in `docs/ARCHITECTURE.md` still described
`caption-lines.ts` as grouping only, though it now also answers what one column waited for; and
the row for `labels.ts` did not name the step-time labels. Both rows updated, which re-pads the
whole module-map table — the diff there is wider than the two sentences. The two superseded
Outcome sections ("Standard Arabic detail", "Standard Arabic time") contradicted the two that
replaced them; condensed into one short note above.

**Left alone on purpose, and I agree:** saved times still have no comparison view, the voice
start stays in the speaking tab and out of the record, and the conversion and voice-start waits
have no tests. The rendered detail is covered through `react-dom/server` rather than a browser;
that matches every other component in the repo, which has no component tests at all.

**To the user, as your decisions rather than my edits:** saving step times before any view
compares them is defensible because the columns cost no display space, but the value stays
locked until `/record` can aggregate them; and a "details" control in every cell of a projected
conference table is a choice a reviewer without your screen cannot settle — it needs you.

**Two things must not ride in this commit** (yours to run; I did not touch the index):
`apps/web/next-env.d.ts` is regenerated churn from a build started against a running dev server,
`git restore --staged apps/web/next-env.d.ts`; and the `suppressHydrationWarning` edit in
`apps/web/src/app/layout.tsx` belongs to no card. The line-count stripping in
`docs/ARCHITECTURE.md` and `README.md` is card
`2026-12-22-1008-architecture-doc-line-counts`, now also in review.

**Two live collisions for whoever takes the next card,** already in Notes: `addTashkeel` now
takes an optional meter and `2026-12-28-1852-multi-engine-tashkeel-selection.md` wants to route
the same function through an engine registry; and `2026-12-23-0348-live-web-view-of-each-pipeline.md`
plans a type named `PipelineStep`, which this change's step names now occupy.
