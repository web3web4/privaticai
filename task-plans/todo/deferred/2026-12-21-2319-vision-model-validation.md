---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: "The web model command validates where it lands: a name that cannot see, or is not in Ollama's list, is refused with a reason."
issue:
pr:
---

## Context

The list trap is already closed: `/api/sources` reports a per-model `vision` flag and
**/setup** marks a model that cannot see and warns when one is chosen
(`apps/web/src/components/settings-cards.tsx`). What is open is the other half: the web
`model` command accepts any non-blank string (`server/http.ts` only trims it), so a typo or
a text-only name is stored and then produces one parked analysis whose silence is deliberate
— it reads exactly like a dead run. The cheap fix is validation where the command lands,
against the model list `/api/sources` already has. The traps on the development machine are
`gemma3:1b` and `aya-expanse:8b`.

## Plan

- [ ] Validate at the command's landing point in `apps/web/src/server/session.ts`, where the
      live model list is in reach: accept a name only when Ollama reports it and it can see;
      refuse with the reason and the nearest match in the list, in words the page speaks.
- [ ] Reuse the existing signal, do not write a second table: `server/health.ts` already
      answers the question per model (`model.vision ?? isVisionModel(name)`); call that, not
      a new name list.
- [ ] Ollama not answering: the switch is refused with that reason — an unknown model is not
      stored on faith.
- [ ] Scope is the web command. The CLI keeps its startup doctor as its check; whether the
      CLI should also validate a mid-run change is answered in `Outcome`, not silently
      changed here.
- [ ] Tests: route level (a refused name answers a reason, nothing stored), session level
      (a vision model accepted, a text-only model refused, an unknown name refused); keep
      the existing sources and config tests green.
- [ ] If **/setup** grows new visible wording for the refusal, the page help and README move
      with it in the same change.

## Rationale

Deferred on review: the problem it describes is mostly closed.

- A mistyped or missing model is not silent. The engine emits an `error` once for a model
  Ollama does not know, and the web host broadcasts it as a log line
  (`engine.on('error')` in `apps/web/src/server/session.ts`).
- A model that cannot read images emits `vision-unsupported`, which the web host shows as
  `Model "…" cannot read images`, and the loop parks on purpose.
- **/setup** already marks a text-only model in the list and warns when one is chosen.
- The card names `server/health.ts`; the signal is `modelSupportsVision()` in
  `packages/core/src/tools/health.ts`.
- Refusing the command when Ollama does not answer would stop a person from choosing a
  model before Ollama is up, and a tag typed without `:latest` would need matching rules.

What is left is a log line that may be easy to miss. If the walk test shows a helper missing
it, make that line more visible on **/setup** instead of adding a second validation path.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
