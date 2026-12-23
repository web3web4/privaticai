---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: "Keep the model's raw text beside the cleaned sentence in the record, so 'the model said something we threw away' is answerable."
issue:
pr:
---

## Context

`AnalysisRecord.text` is post-normalisation output, so an answer that normalisation or the
dedup threw away is recorded only as its processed result — "the model said something we
threw away" is not answerable from the record, and `tools/prompt-lab/` cannot answer it
either because it only sees frames saved earlier. The record is the one place the question
can be answered, because it already stores the exact input.

The event path already has the raw text for a discarded answer (`DiscardedInfo.raw`); only
the stored record lacks it. The history schema is versioned (`PRAGMA user_version = 2`,
`CREATE TABLE IF NOT EXISTS` in `packages/history/src/recorder.ts`), so a new column needs a
version bump and an `ALTER`, not only `ADD COLUMN` on open. Store the raw text only when it
differs from `text`, so the file does not hold every answer twice.

Low priority: it serves debugging a model, and the record is opt-in.

## Plan

- [ ] `packages/core/src/types.ts`: the record the `analysis` event carries gains the raw
      model text beside `text` — both `null` until the call resolves; core still only emits,
      `packages/history` stays the only writer of the SQLite file.
- [ ] `packages/history`: a nullable raw column on the analyses table, filled only when the
      raw text differs from `text`; bump `user_version` and `ALTER` an existing file on open; zero runtime dependencies stay —
      `node:sqlite` only, no migration library. Retention and the image path do not move.
- [ ] Refused and discarded answers must store their raw text too — that row is the reason
      this card exists. Check that those answers reach the recorder at all.
- [ ] The record stays the record: the list endpoints do not grow the raw text; one entry's
      detail view shows what the model said and what was kept, using the card that already
      shows what happened to an answer.
- [ ] Privacy does not move: same local file, same opt-in, nothing synced; a raw column is
      not a reason to widen any route's payload.
- [ ] Tests: opening an old database file gains the column, a row carries both texts, a
      refusal row keeps its raw text; the history route tests for the list staying as it is.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
