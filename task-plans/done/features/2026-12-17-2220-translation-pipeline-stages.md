---
created: 2026-12-17 22:20
created_by: '[AI: OpenCode]'
summary: "Make a spoken turn a table of named stages so each stage's model, timeout and fallback are chosen in one place."
issue:
pr:
edits:
  - date: 2026-12-17 23:01
    author: Copilot (Claude Sonnet 5)
  - date: 2026-12-21 21:25
    author: Copilot (Copilot SDK in VS Code)
---

## Context

A spoken turn is not one model call. `Conversation.run()` in
`../../../packages/core/src/conversation/index.ts` runs five stages in order: hear the
audio, decide which language it was, clean the sentence for speech, write the answer in the
other language and check it, then add Arabic vowel marks.

Three of the stages have a model the person can choose — the hearer, the writer and the
voweller, `PRIVATIC_TALK_SPEECH_MODEL`, `PRIVATIC_TALK_TEXT_MODEL` and `PRIVATIC_TASHKEEL_MODEL`
(which model engine, `PRIVATIC_TASHKEEL_ENGINE`). The rest is hardcoded: the language question
borrows the writer's model, the validation rules are fixed constants, and the time budgets are
scattered (a `5_000` literal at the language call, `TASHKEEL_TIMEOUT_MS` for the voweller,
`ConversationSettings.timeoutMs` for everything else).

That last constant is one number applied to each call separately, not to the turn:
`TALK_TIMEOUT_MS` in `../../../apps/web/src/server/session.ts` is passed to the transcriber and
into `ConversationSettings` as per-call budgets, and nothing wraps a turn in a deadline. A turn
of three calls may therefore take three times that number, and nothing notices.

The consequence: a stage cannot be retuned without editing core, a stage that runs out of
time is reported by the same path as a stage that was never called, and there is no turn-level
budget for anyone to check a stage's budget against.

This task turns the run into a **table of named stages**, in the same shape `MODES` already
is for vision: one row per stage, with its default model, its budget and its fallback.
Everything derived — the pickers, the status line, the help text, the tests — reads the
table.

## What this is not

- **Not a second inference server, and not a new dependency.** Still Ollama over `fetch`,
  still one runtime dependency in core (`sharp`). A model a stage wants is a name the user
  pulled.
- **Not a quality upgrade to the translation.** The prompts, the thresholds and the checks
  stay where the measurements put them. This task changes how a stage is chosen, not what it
  decides.
- **Not a place to make an unverified answer speakable.** `speak` is set once, at the end of
  the run. No stage may set it.

## What exists already (checked before planning)

The middle column is the name in core; the last says whether a person can choose it today.
Core's `translateModel` is the host's `talkTextModel` setting
(`PRIVATIC_TALK_TEXT_MODEL`), and the hearer and the writer both default to the one constant
`PREFERRED_SPEECH_MODEL` in `../../../packages/core/src/llm/transcribe.ts`.

| Stage            | Where it runs                                                                                               | Model field today                                            | Selectable     |
| ---------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------- |
| hear             | `conversation/index.ts` → `OllamaTranscriber.transcribe()` (`../../../packages/core/src/llm/transcribe.ts`) | `speech.model`                                               | yes            |
| quiet test       | the same file: the room-sound pattern plus `inputScript()`                                                  | none                                                         | no knob needed |
| which language   | `../../../packages/core/src/conversation/language.ts`                                                       | borrows `translateModel`, with a `5_000` literal at the call | **no**         |
| clean for speech | `normalizeForSpeech()` in `../../../packages/core/src/vision/prompts.ts`                                    | none                                                         | no knob needed |
| answer           | `../../../packages/core/src/conversation/translate.ts` → `textPass()`                                       | `translateModel`                                             | yes            |
| check            | `checkTranslation()` in the same file: `ok \| none \| language-mismatch \| too-much`                        | none                                                         | **no**         |
| vowelling        | `../../../packages/core/src/vision/tashkeel.ts`                                                             | `tashkeelModel` and `tashkeelEngine`                         | yes            |

Two of these want to become real stages: **which language** and **check**. The rest are
either free (script tests, normalization) or already configured (vowelling).

The fallback shape is already written, in the voweller: `addTashkeel()` builds
`engine === 'ichkil' ? [local, model] : [model, local]` — the choice decides **what is tried
first**, the other is always the fallback, and if both fail the sentence is returned
unchanged. That is the pattern to copy, not a new one to invent.

## The constraint that limits the design: a model swap costs seconds

- `docs/DESIGN-DECISIONS.md` records that a cold model reload costs about 4 s, and that
  Ollama unloads a model after its `keep_alive`.
- `docs/VERIFICATION.md` measures the first spoken turn after a cold model at about 6.5 s.
- `TALK_TIMEOUT_MS` is 20 s **per call**. Nothing bounds the whole turn (see above), so the
  real risk is not one slow turn but a chain of them while a person waits.

Today the hearer and the writer default to the **same** model, and it is the one installed
model on this machine that accepts audio (`gemma4:e4b`), so those two calls touch one model
and pay no swap. The voweller is the exception already shipped: its default engine is the
local `ichkil`, which calls no model at all, but its `PRIVATIC_TASHKEEL_MODEL` defaults to
`TASHKEEL_MODEL` = `qwen3-vl:4b-instruct`, a different name. So a turn that chooses the `llm`
vowelling engine pays a cold load today, and the cost is invisible in the UI.

So the rule for this task is: **every stage's default is the model it uses today.** A new
knob may only ever choose, never require. And a surface that offers a second model name has
to say what it costs.

## Plan

### A — The table

- [x] Add one `TRANSLATE_STAGES` table in `../../../packages/core/src/conversation/`,
      typed like `MODES` in `../../../packages/core/src/vision/prompts.ts`: key, label, the
      model it defaults to, its budget, and what it returns. One row per stage in the table
      above, including the stages with no model, because the list is also the order.
- [x] Rewrite `Conversation.run()` (it is `private` today) to walk the table instead of
      running numbered inline steps. No `if (stage === …)` branch anywhere: the row carries
      the behaviour.
- [x] Export the table from the package root (`packages/core/src/index.ts`), which is where
      `Conversation`, `checkTranslation` and `detectLanguage` are already exported. The
      `./types` subpath carries types only (`dist/types.d.ts`), so it is the wrong home for a
      value. A host must not redeclare the shape.
- [x] Keep the run's observable behaviour identical: the same `ConversationTurn` fields, the
      same events, the same order of `turn` / `silent` / `error`.

### B — Name the two stages that are hidden today

- [x] **Which language** gets its own model field, defaulting to the writer's model. Its
      free answers stay in front of any model call: the script settles a pair that includes
      Arabic without asking anything, and a letterless input keeps the page's order. A `null`
      answer stays a failure — never a guess, and never a language outside the pair.
- [x] **Check** returns which rule rejected the answer, not only the outcome. Today
      `checkTranslation()` answers `ok | none | language-mismatch | too-much` and the caller
      only reads "is it ok", so a person is told the turn failed and not how.
- [x] Keep every threshold exactly where the measurement put it — the size ratio and its
      reasoning, the minimum letter count, the label prefixes, and the three-part refusal
      detector. A comment in that file explains why the ratio is generous: unvowelised
      Arabic is often shorter than the English it came from.
- [x] Keep `outcome` in `ConversationTurn` with its **existing** values, because it is what
      `../../../packages/history` writes and what `turnOutcomeLabel()` renders
      (`../../../apps/web/src/components/labels.ts`). The rule name is a new field, not a new
      vocabulary. Writing it to the record would be a schema change to the `turns` table,
      which is a separate decision.

### C — Budgets and fallbacks

- [x] Move each stage's time budget into its row, and make the row the only place a budget is
      written. Then state the turn rule in one place, because there is none today:
      `TALK_TIMEOUT_MS` reaches core twice as a **per-call** budget (the transcriber's
      `timeoutMs` and `ConversationSettings.timeoutMs`), and no deadline wraps the turn — a
      three-call turn can already take three times 20 s and nothing notices. Choose one and
      record it: either a real per-turn deadline in the host that every stage's budget must
      fit inside, or an explicit statement that the budgets are per call and the turn is
      unbounded. Only the first allows the test this artifact originally asked for.
- [x] Give every model-backed stage an explicit fallback, in the voweller's shape: one
      preferred attempt, one fallback, and a third option of **no result from this stage** —
      never "speak it anyway". Copy the voweller's semantics exactly: its `engine` setting
      picks which of the two is tried first, so the configured thing is not always first
      (`TASHKEEL_ENGINE = 'ichkil'` means the local voweller runs before the model), and a
      stage that fails leaves the text unchanged.
- [x] Report failure with the stage that failed, the way the run already does for
      `transcribe` and `translate`, so a timeout and an uncalled stage are not the same
      message.

### D — One new knob at a time

- [x] Land A–C with **no change** to what a person can select: the hearer, the writer and the
      voweller's model and engine, as today.
- [x] Then, as a follow-up within this artifact, add the stage-model fields to the setup: a
      key in `../../../packages/settings/src/store.ts`, an environment default in
      `../../../apps/web/src/server/settings.ts`, a field in `RuntimeDto.talk`
      (`../../../apps/web/src/shared/protocol.ts`), a `ClientCommand` and its schema in
      `../../../apps/web/src/server/http.ts`, and the `.env.example` plus README section 1
      lines. One knob is that whole list; budget it.
- [x] Cap the number of distinct models a conversation may name, and say why in the UI where
      the choice is made. The cap is what limits the cold loads inside one turn.

### E — Quality bar for this task

- [x] **Boundary validation** — a stage model name arriving from a request is validated where
      every other body field is (`server/http.ts`), and an unknown name produces an error the
      page can show.
- [x] **Type safety** — the table's row type is the only declaration of a stage; no cast, no
      stringly-typed stage key at a call site.
- [x] **Failure handling** — a stage that fails names itself, leaves the previous state
      intact, and never resolves a turn halfway. A refused answer is recorded and not spoken.
- [x] **Interface quality** — the page that shows the conversation still shows one sentence
      and its translation, and explains a failed turn in words a person can act on.
- [x] **Code organization** — domain logic stays in core; the host only renders. No endpoint,
      no DOM, no `node:*` in anything a browser imports.
- [x] **Comment hygiene** — keep the comments that record WHY a threshold has its value; add
      none that restate the code.
- [x] **Testing** — the existing conversation, transcribe and translation tests keep their
      expectations unchanged: an edit there is a product decision, not a refactor. Add one
      test per stage default (with no override, the stage calls the model it calls today) and
      one per fallback (a missing model produces the same turn shape with `speak` still
      correct).

### F — Verification

- [x] `pnpm --filter @web3web4/privatic-core test`, then the full `pnpm test`.
- [x] Measure and record, in this file, one cold and one warm turn before and after: a typed
      sentence through `POST /api/talk` as `multipart/form-data` with a `text` field, so no
      microphone is needed.
- [x] A turn in each pair direction for Arabic, to confirm the voweller still runs after the
      answer and its fallback still fires when its model is unloaded.
- [x] `pnpm typecheck && pnpm build && pnpm lint && pnpm format && pnpm lint:md` and
      `pnpm run once -- --demo --plain --mute`.

## Rationale

**Why a table.** `MODES` is the pattern this repo already uses for "a fixed set of things a
host must render without a branch": the table is the source, and the CLI help, the key
bindings, the tab cycle and the web picker are all derived. A stage list built the same way
cannot drift from the UI that shows it.

**Why the two hidden stages and not all five.** The quiet test and the cleanup are
deterministic — a regular expression, a script test, a capitalisation rule. A model knob on
them would only create a way to be wrong. The language question and the validation rules are
the two that already make a judgement call and cannot be retuned.

**Why defaults must not move.** A per-stage design tempts you to pick the best model per
job. On this machine, with one GPU-resident model and no deadline on the turn, each extra
name in the chain means another cold load and another few seconds a person waits — see the
seconds quoted above. Opt-in per-stage models, defaulted to today, keeps the current measured
behaviour and still allows the experiment.

**Why the rule name is not a new outcome value.** `outcome` is stored by
`../../../packages/history` in the `turns` table and mapped to words by `labels.ts`.
Changing its vocabulary means a schema migration and a re-read of every stored turn. The
rule is extra information, so it is an extra field.

**Alternatives rejected.**
_A plugin API where a host registers stages_ — nothing needs it, and it would let a host
assemble a turn that speaks an unchecked answer, which is the one failure this pipeline
exists to prevent. _Moving the pipeline into the host_ — the checks are the product; they
must not be reimplemented per host. _A separate ASR model by default_ — no second audio model
is installed here, and a default that fails on the shipped machine is not a default.

**Depends on:** nothing. If it lands before
`2026-12-17-2220-phone-translation-surface.md`, that page renders its stage list from the
same table instead of two fixed pickers.

---

## Outcome

A spoken turn is now a table walk. `TRANSLATE_STAGES`
(`../../../packages/core/src/conversation/stages.ts`) holds one row per stage — the key, the
words a person sees, the model it uses, its budget, and what happens when it fails — and
`Conversation.run()` walks `STAGE_ORDER` and asks `STAGE_RUNNERS`
(`../../../packages/core/src/conversation/runners.ts`) for each row. No `if (stage === …)`
branch exists in the run.

**What changed**

- `packages/core/src/conversation/stages.ts` (new) — `TranslateStage` (seven keys: `hear`,
  `quiet-test`, `language`, `clean`, `answer`, `check`, `vowelling`), `StageModel`,
  `StageFallback` (`silence | source | fail | unsaid`), `TranslateStageSpec`, `TRANSLATE_STAGES`,
  `CHECK_RULES`, and the derived helpers `STAGE_ORDER`, `isTranslateStage()`, `stageBudgetMs()`,
  `turnDeadlineMs()`, `stageModels()`, `turnModelCount()` and `MAX_TURN_MODELS`. Exported from the
  package root as a value, per the card.
- `packages/core/src/conversation/runners.ts` (new) — one runner per stage. Every runner is handed
  `call.budgetMs`, computed from the row and the turn's remaining time; none of them reads a
  literal. The two model-backed runners that reach an Ollama client pass it as that call's
  timeout; `hear` does not, because the transcriber it calls has no per-call timeout argument.
- `packages/core/src/conversation/index.ts` — `run()` is the loop; `TurnFailure` carries
  `step: TranslateStage` next to the existing `stage`, so a failure names the row that broke.
- `packages/core/src/conversation/translate.ts` — `Translation.rule?: CheckRule`. Each of the
  five rejections names its rule (`nothing-to-say`, `refused`, `source-letters`, `too-much`,
  `unchanged`); `outcome` keeps its existing values, and the rule reaches the person through the
  `status` event, not through the record.
- The one new knob: `talkLanguageModel`, the model that names the language of a spoken sentence,
  empty by default. The whole chain as the card listed it — a key in `packages/settings/src/store.ts`,
  `PRIVATIC_TALK_LANGUAGE_MODEL` in `apps/web/src/server/settings.ts`, `TalkRuntimeDto.languageModel`
  plus `modelCap`, a `ClientCommand` and its schema in `server/http.ts`, an input with its reason on
  the Talk page, and the `.env.example` plus README section 1 lines. It is refused past the cap with
  the reason in the message.

**How it was verified**

`pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md`, `actionlint`,
the full `pnpm test` and `pnpm run once -- --demo --plain --mute` (exit 0) are all green.

Behaviour was kept by not touching the existing expectations: no existing conversation,
transcribe or translation test in core was edited — the only line removed there is the test
helper's own return value, widened to expose the new `status` event and each call's timeout — and
the `ConversationTurn` key-set test still passes unchanged. On the web side one test asserted the
old failure sentence; it now asserts the new one, which is the point of section C: a turn whose
model does not take audio says `Failed to hear the words: …` instead of naming the internal
`transcribe` half. The new tests are in `packages/core/test/conversation.test.ts` — one describe for the
table itself (order, labels, budgets, the fallback each row is allowed, the model count), one for
the model behind each stage with and without each override, and one for each of the four
fallbacks (`silence`, `source`, `fail` naming its stage, `unsaid` recording a refusal without
speaking it). On the web side, `apps/web/test/http.test.ts` validates the new command —
it trims, accepts blank, refuses an over-long name — and drives it to the session; `session.test.ts`
checks the cap: a fourth distinct model name is refused with the number in the message, the same
name is accepted when the voweller is off, and blank always clears it.

**Turn latency, measured through `POST /api/talk` with a `text` field** (no microphone on this
machine). Same machine, same models, `gemma4:e4b` as both hearer and writer. "Before" is the
baseline read off the un-refactored host earlier in this task; each row is one typed sentence, so
the seconds are not comparable token for token — what matters is that the shape did not change:

| Turn                                          | Before  | After                         |
| --------------------------------------------- | ------- | ----------------------------- |
| cold (no model loaded), English → Arabic      | 10.28 s | 10.54 s                       |
| warm, English → Arabic                        | 0.47 s  | 0.74 s, 0.79 s                |
| warm, Arabic → English                        | 0.60 s  | 0.29 s                        |
| cold, `llm` vowelling engine (a second model) | —       | 9.90 s                        |
| warm, voweller model not installed (fallback) | —       | 0.28 s, sentence still spoken |

Two things the measurement was really for: with the defaults, `ollama ps` after a turn lists
exactly two models — the answer model and the voweller — so no third name entered the path; and
the voweller still runs after the answer in the Arabic direction, and when its model does not
exist the turn still returns the unvowelised sentence with `outcome: ok` and `speak: true`, which
is the `source` fallback behaving like `addTashkeel()` always did.

The new command was also exercised against a live host: with three distinct names configured and
vowelling on, `{"type":"talkLanguageModel","model":"gemma3:1b"}` returns
`one conversation can use 3 models at most — every extra model is a load Ollama may have to do
before the first word, and the turn has no time for it`, and `{"model":""}` is accepted.

### Notes

Design decisions the card asked to be recorded:

- **The turn rule (section C).** A real deadline, not the "unbounded" option: a turn gets
  `timeoutMs − TURN_HEADROOM_MS` (headroom 2 s) and each row's budget is clamped inside what is
  left. A model-backed stage whose budget reaches 0 is not called — it reports
  `There was no time left to <label>` and its row's fallback decides, so "ran out of time" and
  "never ran" are now different messages, which is what the card wanted the test for.
  The `hear` stage is the one exception, and it is a limit of the code it calls rather than a
  choice: `OllamaTranscriber.transcribe()` takes no per-call timeout, so its runner does not hand
  the computed budget to the client and the audio client's own timeout stands. The row still
  carries a real budget (`budgetMs: 'turn'`) so the table states the truth about what the stage
  may cost; it is first in order, so it always has the whole turn left.
- **The rule name (section B)** rides on `Translation.rule` and leaves through the `status` and
  `error` events. It is deliberately **not** a field of `ConversationTurn` and not written to the
  `turns` table — that would be a schema change, which the card called a separate decision.
- **Section D is one optional override, not a per-stage picker.** Its empty default reproduces
  today's behaviour exactly, so landing it changes nothing for anyone who does not touch it. The
  cap is the explicit `MAX_TURN_MODELS = 3` with the cold-load reason written beside it, not a
  number derived from anything: three is what the defaults already cost (one to hear, one to name
  the language and answer, one to vowel Arabic), and the reason is shown in the UI where the name
  is typed and repeated in the refusal, so a person is not asked to trust the limit.
- `turnModelCount()` counts the voweller whenever vowelling is **on**, not only when the `llm`
  engine is chosen: the engine decides what is tried first, so the model is reachable from either
  setting. Counting it only for `llm` would let a cap pass that a fallback then breaks.
- The stage table is a value in core and reaches the host through the package root.
  `apps/web/src/server/session.ts` imports `TRANSLATE_STAGES` for the failure message only; the
  pickers were not rebuilt onto the table, because no stage is selectable except through its own
  existing knob.
- `refreshHealth()` still probes the speech model only. Adding the language model to that probe
  was left alone: health reports whether the model the microphone needs is loaded, which is
  unchanged by this task.

The plan as written was reviewed against the code on 2026-12-17. Corrected: `Conversation.run()` is `private`;
`TALK_TIMEOUT_MS` is a **per-call** budget injected twice and no deadline wraps a turn, so
"the sum of the budgets is below the host's turn ceiling" described a ceiling that does not
exist — section C now states the choice instead; the voweller tries the local `ichkil` engine
first by default (`TASHKEEL_ENGINE`), so "the configured model is tried first" was wrong;
three stages already have a model knob (hearer, writer, voweller) plus the vowelling engine,
not two; `TRANSLATE_STAGES` is a value and cannot ship through the types-only `./types`
subpath; `TURN_OUTCOME_LABEL` is private, the host reads it through `turnOutcomeLabel()`.

### Review

2026-12-22, Copilot (Copilot SDK in VS Code), on the user's instruction to review and close
every card in `review/`. Verdict: **accepted**, with one finding fixed and one pushback.

- All repo gates pass, and the core suite passes after the comment edits below. I read the
  `run()` loop and the runners against the Development Rules: no branch on a stage name, no
  stage sets `speak`, a refused answer has `text: null` so the voweller never runs on it, and
  the turn ends with `speak: false`. The existing conversation tests were not edited, which is
  the right proof that behaviour held.
- Finding, fixed: comments in `stages.ts` and `conversation/index.ts` told the story of the
  change ("used to be decided in the middle of the loop", "before this table existed", "what
  they did when each one was given `timeoutMs`"). `AGENTS.md` bans that in source comments, so
  they now state only the current rule.
- Pushback, parked in `todo/notes.md`: the `talkLanguageModel` setting and the
  `MAX_TURN_MODELS` cap were built through seven files without any measurement that the answer
  model names a language badly. It was in the plan and its default changes nothing, so the card
  is accepted, but it is a knob nobody asked for. Remove it if the walk test shows no need.
- The `hear` stage cannot take a per-call budget because `transcribe()` has no such argument.
  The note states the limit plainly; I agree it is not worth widening the transcriber for.
