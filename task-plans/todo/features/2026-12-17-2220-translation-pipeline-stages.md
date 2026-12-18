---
created: 2026-12-17 22:20
created_by: '[AI: OpenCode]'
summary: "Make a spoken turn a table of named stages so each stage's model, timeout and fallback are chosen in one place."
issue:
pr:
edits:
  - date: 2026-12-17 23:01
    author: Copilot (Claude Sonnet 5)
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

- [ ] Add one `TRANSLATE_STAGES` table in `../../../packages/core/src/conversation/`,
      typed like `MODES` in `../../../packages/core/src/vision/prompts.ts`: key, label, the
      model it defaults to, its budget, and what it returns. One row per stage in the table
      above, including the stages with no model, because the list is also the order.
- [ ] Rewrite `Conversation.run()` (it is `private` today) to walk the table instead of
      running numbered inline steps. No `if (stage === …)` branch anywhere: the row carries
      the behaviour.
- [ ] Export the table from the package root (`packages/core/src/index.ts`), which is where
      `Conversation`, `checkTranslation` and `detectLanguage` are already exported. The
      `./types` subpath carries types only (`dist/types.d.ts`), so it is the wrong home for a
      value. A host must not redeclare the shape.
- [ ] Keep the run's observable behaviour identical: the same `ConversationTurn` fields, the
      same events, the same order of `turn` / `silent` / `error`.

### B — Name the two stages that are hidden today

- [ ] **Which language** gets its own model field, defaulting to the writer's model. Its
      free answers stay in front of any model call: the script settles a pair that includes
      Arabic without asking anything, and a letterless input keeps the page's order. A `null`
      answer stays a failure — never a guess, and never a language outside the pair.
- [ ] **Check** returns which rule rejected the answer, not only the outcome. Today
      `checkTranslation()` answers `ok | none | language-mismatch | too-much` and the caller
      only reads "is it ok", so a person is told the turn failed and not how.
- [ ] Keep every threshold exactly where the measurement put it — the size ratio and its
      reasoning, the minimum letter count, the label prefixes, and the three-part refusal
      detector. A comment in that file explains why the ratio is generous: unvowelised
      Arabic is often shorter than the English it came from.
- [ ] Keep `outcome` in `ConversationTurn` with its **existing** values, because it is what
      `../../../packages/history` writes and what `turnOutcomeLabel()` renders
      (`../../../apps/web/src/components/labels.ts`). The rule name is a new field, not a new
      vocabulary. Writing it to the record would be a schema change to the `turns` table,
      which is a separate decision.

### C — Budgets and fallbacks

- [ ] Move each stage's time budget into its row, and make the row the only place a budget is
      written. Then state the turn rule in one place, because there is none today:
      `TALK_TIMEOUT_MS` reaches core twice as a **per-call** budget (the transcriber's
      `timeoutMs` and `ConversationSettings.timeoutMs`), and no deadline wraps the turn — a
      three-call turn can already take three times 20 s and nothing notices. Choose one and
      record it: either a real per-turn deadline in the host that every stage's budget must
      fit inside, or an explicit statement that the budgets are per call and the turn is
      unbounded. Only the first allows the test this artifact originally asked for.
- [ ] Give every model-backed stage an explicit fallback, in the voweller's shape: one
      preferred attempt, one fallback, and a third option of **no result from this stage** —
      never "speak it anyway". Copy the voweller's semantics exactly: its `engine` setting
      picks which of the two is tried first, so the configured thing is not always first
      (`TASHKEEL_ENGINE = 'ichkil'` means the local voweller runs before the model), and a
      stage that fails leaves the text unchanged.
- [ ] Report failure with the stage that failed, the way the run already does for
      `transcribe` and `translate`, so a timeout and an uncalled stage are not the same
      message.

### D — One new knob at a time

- [ ] Land A–C with **no change** to what a person can select: the hearer, the writer and the
      voweller's model and engine, as today.
- [ ] Then, as a follow-up within this artifact, add the stage-model fields to the setup: a
      key in `../../../packages/settings/src/store.ts`, an environment default in
      `../../../apps/web/src/server/settings.ts`, a field in `RuntimeDto.talk`
      (`../../../apps/web/src/shared/protocol.ts`), a `ClientCommand` and its schema in
      `../../../apps/web/src/server/http.ts`, and the `.env.example` plus README section 1
      lines. One knob is that whole list; budget it.
- [ ] Cap the number of distinct models a conversation may name, and say why in the UI where
      the choice is made. The cap is what limits the cold loads inside one turn.

### E — Quality bar for this task

- [ ] **Boundary validation** — a stage model name arriving from a request is validated where
      every other body field is (`server/http.ts`), and an unknown name produces an error the
      page can show.
- [ ] **Type safety** — the table's row type is the only declaration of a stage; no cast, no
      stringly-typed stage key at a call site.
- [ ] **Failure handling** — a stage that fails names itself, leaves the previous state
      intact, and never resolves a turn halfway. A refused answer is recorded and not spoken.
- [ ] **Interface quality** — the page that shows the conversation still shows one sentence
      and its translation, and explains a failed turn in words a person can act on.
- [ ] **Code organization** — domain logic stays in core; the host only renders. No endpoint,
      no DOM, no `node:*` in anything a browser imports.
- [ ] **Comment hygiene** — keep the comments that record WHY a threshold has its value; add
      none that restate the code.
- [ ] **Testing** — the existing conversation, transcribe and translation tests keep their
      expectations unchanged: an edit there is a product decision, not a refactor. Add one
      test per stage default (with no override, the stage calls the model it calls today) and
      one per fallback (a missing model produces the same turn shape with `speak` still
      correct).

### F — Verification

- [ ] `pnpm --filter @web3web4/privatic-core test`, then the full `pnpm test`.
- [ ] Measure and record, in this file, one cold and one warm turn before and after: a typed
      sentence through `POST /api/talk` as `multipart/form-data` with a `text` field, so no
      microphone is needed.
- [ ] A turn in each pair direction for Arabic, to confirm the voweller still runs after the
      answer and its fallback still fires when its model is unloaded.
- [ ] `pnpm typecheck && pnpm build && pnpm lint && pnpm format && pnpm lint:md` and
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

[Filled when the work moves to done/]

### Notes

Reviewed against the code on 2026-12-17. Corrected: `Conversation.run()` is `private`;
`TALK_TIMEOUT_MS` is a **per-call** budget injected twice and no deadline wraps a turn, so
"the sum of the budgets is below the host's turn ceiling" described a ceiling that does not
exist — section C now states the choice instead; the voweller tries the local `ichkil` engine
first by default (`TASHKEEL_ENGINE`), so "the configured model is tried first" was wrong;
three stages already have a model knob (hearer, writer, voweller) plus the vowelling engine,
not two; `TRANSLATE_STAGES` is a value and cannot ship through the types-only `./types`
subpath; `TURN_OUTCOME_LABEL` is private, the host reads it through `turnOutcomeLabel()`.
