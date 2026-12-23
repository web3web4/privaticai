---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'Three states for a key code - arrives, media only, never - so the /ring wizard explains silence instead of repeating its ask.'
issue:
pr:
---

## Context

`profileWarnings()` (`packages/remote/src/profiles.ts`) already refuses to bind quietly a
held press, `quit`, the mic, or a media code on a surface that cannot see them. Two gaps
from the S22 analysis stay open.

- The wizard on **/ring** repeats "press the button you want to name" forever when nothing
  can ever arrive. A ring whose buttons are consumer-media keys sends no key to a page at
  all; `reask()` (`apps/web/src/components/remote-learn.ts`) never explains the silence,
  though `docs/archive/RING-S22.md` records exactly why.
- `isMediaCode()` (`packages/remote/src/codes.ts`) puts `VolumeUp`, `VolumeDown` and `Mute`
  in the same class as play/pause — but a volume key reaches no browser. A saved volume
  binding therefore passes validation in a page that will never see the press.

The `RemoteCapabilities.mediaKeys` docstring already describes the truth: play-class keys
reach a browser as media-session actions, a volume key reaches nothing
(`docs/archive/RING-S22.md` measured it: `keydown` never fires for volume or mute in any
browser). A code needs three states to match its own documentation: arrives; arrives only
as a media-session action, which a page cannot listen for; never arrives.

Low priority: the ring that is worn pairs as a keyboard and works. This serves the person
who sets up a different ring, so it should not delay anything on the walk.

## Plan

- [ ] `packages/remote/src/codes.ts`: one classifier answering the three states for a code
      and a surface; replace two-state `isMediaCode()` at the call sites that ask that
      question (grep its callers first and keep each answer honest).
- [ ] `profileWarnings()`: a never-arrives code warns on every surface; a media-session code
      keeps today's web warning and passes on the terminal, where a media key does land.
- [ ] `apps/web/src/components/remote-learn.ts`: the wizard cannot know a device's class
      when no event arrives, so do not branch on one. After a few silent re-asks, say what
      silence usually means — the ring may send media keys the page never sees — and the way
      out, in the words `docs/archive/RING-S22.md` already uses, instead of repeating the
      same ask.
- [ ] A never-arrives code in a map file (typed by hand, or saved before this change) warns
      when it is shown — a broken ring stays editable, `parseRemoteMap()` keeps the lines
      that parse. The wizard needs no refusal: a key that never arrives is never heard.
- [ ] Tests in `packages/remote/test` for the classifier and each warning; extend
      `apps/web/test/remote-learn.test.ts` for the silence message.
- [ ] The decision lives in `packages/remote`: zero new dependencies, no `node:*`, no DOM;
      every refusal says why in words.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
