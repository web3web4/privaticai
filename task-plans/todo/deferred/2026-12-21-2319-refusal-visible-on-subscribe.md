---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'The last discarded answer joins StateDto, so a tab opened after a refusal shows it instead of a clean page.'
issue:
pr:
---

## Context

A discarded answer — refused, wrong script, contaminated — reaches only a page that is
already open: `discarded` is an event with no place in `StateDto`. The engine emits one per
distinct raw answer per process, so the same bad answer never notifies twice, and a tab that
subscribes afterwards sees a clean page while the run is in fact failing. `session.ts`
already holds the last discarded answer to build the event; the state snapshot is where the
same value belongs, beside `caption`.

## Plan

- [ ] `apps/web/src/shared/protocol.ts`: the last discarded answer joins the state snapshot
      using the same `DiscardedDto` the event carries — declared once, never redeclared in a
      component.
- [ ] `session.ts` `state()`: fill it beside `caption`, and clear it when the next answer is
      accepted — a refusal is history, not a standing warning.
- [ ] `use-hud.ts`: fill the existing discarded card from the snapshot on subscribe; the
      event path stays as it is.
- [ ] Tests: `apps/web/test/session.test.ts` for present-after-refusal and cleared-after-the-
      next-sentence; the `/api/state` route test for the shape. Remember the settle() tick a
      background health check needs before last-event assertions.
- [ ] No new UI: the card already renders for events; this card only makes the state exist
      before the event.

## Rationale

Deferred on review. The box that shows a discarded answer is a debugging aid for a sighted
helper; a person who opens a tab after the event loses a diagnostic, not a sentence. The
"clear it when the next answer is accepted" rule already lives in the browser
(`spokenRetiresDiscarded()` in `apps/web/src/components/status.ts`, keyed by frame number),
so the card would copy that rule into the server and let the two drift. Take it up if the
walk test shows a helper joining late and missing a refusal that mattered.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
