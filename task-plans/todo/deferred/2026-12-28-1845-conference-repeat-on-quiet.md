---
created: 2026-12-28 18:45
created_by: 'copilot'
summary: 'A quiet room keeps repeating the last sentence out loud when "Say each sentence out loud" is on'
issue:
pr:
---

## Context

On `http://localhost:3000/conference`, once the room goes quiet the voice keeps reading the last sentence out loud while the "Say each sentence out loud" switch is on. The user confirmed the shape on one laptop: the same laptop's speakers and the same laptop's microphone, and each repeat appears on screen as a **new caption line**.

That combination is the whole finding. A new caption line can only come from the server, so the repeat is a genuine loop through the microphone, not the browser re-speaking an old caption:

```text
caption ──► this tab's voice (speechSynthesis)
                 │  the laptop's own speakers
                 ▼
             room microphone ──► POST /api/session/audio
                 ──► segmenter ──► speech model hears the sentence again
                 ──► translator answers it ──► a new caption ──► spoken again
```

The room going quiet is what lets the loop run: nothing competes with the tab's own voice, so every playback comes back through the microphone intact and the cycle never dies on its own.

What was ruled out, each with evidence:

- **The browser cannot repeat on its own.** The only conference speech trigger is `captionSpeech()` inside the `sessionCaption` case in `apps/web/src/components/use-hud.ts`; the `state` snapshot restores caption lines without speaking and `repeatLast()` is reachable only from the ring. No timer re-speaks.
- **The speech model does not invent speech from silence.** A synthetic 3 s pure-silence 16 kHz WAV posted to the running speech server returned `{"text":""}`, for both `language=auto` and `language=ar`.
- **A stalled or re-sent chunk is not the cause.** A capture stall is reported and nudged, never re-sent (`apps/web/src/components/room-audio-stall.ts`).
- **The session was not already filtering.** `ContinuousSession` has no repetition filter at all; `Deduper` and its `minSpeechGapMs` serve the camera engine only (`packages/core/src/pipeline/engine.ts`).

Why the browser's own echo cancellation does not stop it: `apps/web/src/components/use-room-audio.ts` requests `echoCancellation: true` in the `getUserMedia` constraints, but that processing is tuned for a handset held near the mouth in a WebRTC call. It does not reliably cancel loud laptop speakers feeding the same machine's microphone. Nothing ducks the voice either — no audio ducking exists anywhere in the project (already noted in `task-plans/todo/notes.md`).

No code changed. The user chose to leave the fix for later and keep the analysis.

## Plan

- [x] Map the conference speech path end to end and list every place a browser utterance can start.
- [x] Rule out browser-side re-delivery and re-speaking of an old caption.
- [x] Test the speech server with pure silence to see whether it can fabricate a sentence.
- [x] Confirm from the user whether the screen shows a new caption line per repeat, and whether the speakers and the microphone are the same machine.
- [x] Name the repeating stage and write the finding into this card.
- [ ] Decide the fix when the work is taken up. Two layers address it, and they are not interchangeable:
  1. Browser: stop sending the room's samples while this tab's own voice is speaking. The gate belongs in `apps/web/src/components/use-room-audio.ts`, driven by the speech state already exposed by `apps/web/src/components/speech.ts`. This removes this loop at its source, at the cost of the words other people say during those seconds.
  2. Session: a repetition guard in `ContinuousSession` reusing the rule in `packages/core/src/pipeline/dedup.ts` — the bag-of-words key and the content-word overlap, plus a gap so a speaker who genuinely repeats a line at a real pause still passes. This also catches the echo of a second device in the room, which the browser gate cannot see.
- [ ] Keep Requirement 20 when either layer drops something: the dropped repeat states its reason on screen, and is never swallowed silently.
- [ ] Re-check Requirement 17 and Requirement 18 hold after the change, then run every gate in `AGENTS.md`.

---

## Outcome

Root cause found; the fix was left for later by the user, so nothing was changed.

The repeat is the tab hearing its own voice. Its speech comes out of the laptop speakers, the same machine's microphone captures it, the speech model transcribes it, the translator answers it, and the answer is spoken — one new caption line per turn, with nothing in the pipeline to break the cycle. The room going quiet is what lets it run unbroken. Verified by eliminating every other candidate: the browser has no path that re-speaks a stored caption, the speech server returns empty text for silence, a stalled capture is never re-sent, and the session has no filter that could be misfiring.

The remaining decision is which of the two layers in the Plan to build, or both. Only the session-side guard also covers a phone or second device in the room replaying the caption.
