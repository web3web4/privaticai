---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'Pause keeps the warm camera: fix the docstring that promises otherwise and lock the behaviour with a test.'
issue:
pr:
---

## Context

The docstring above `setRunning(false)` (`apps/web/src/server/session.ts`) promises that
stopping frees the camera for other apps. It does not: only the analysis timer stops,
`Engine.stop()` deliberately never touches the source ("the caller owns both sources"), and
the web host stops a source only on a source switch and on `close()`. Measured: a paused
page keeps its `ffmpeg -f avfoundation …` child running and the camera indicator stays lit.
The same behaviour is why "Describe now" still answers while paused.

Decision made on review: keep the warm camera. A paused page is paused, not gone, and an
instant one-shot ask while paused is worth more than a dark indicator. Closing the device
would pay a device open and a first frame on every resume. The card is now a docstring fix
plus a test.

## Plan

- [ ] Fix the `setRunning(false)` docstring and every sentence that promises the device is
      freed: the **/talk** wording and the status line, if either says so.
- [ ] Lock it with tests: pausing does not stop the source, and "Describe now" answers while
      paused.
- [ ] The AGENTS.md `ps` check after a paused-then-stopped run stays clean: shutdown still
      closes what startup opened.
- [ ] Say in `Outcome` that the CLI has no such question (it stops the source on exit), so
      nobody "fixes" a symmetry that is not broken.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
