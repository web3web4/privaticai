---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: 'An ffmpeg microphone recorder for the CLI, so listen-or-send works in the terminal: one contract, a second implementation.'
issue:
pr:
---

## Context

Spoken questions are web-only. `listen` and `send` are `RemoteCommand`s, the ring's one
mic button is the composite `listen-or-send`, and the terminal refuses them all because
`mic: false` (`packages/cli/src/remote.ts`): recording a sentence needs a browser today.
That is the last surface gap — the ring and keyboard path stops at the terminal door.

The missing piece is one implementation of the contract the browser already fills: record,
encode 16 kHz mono WAV, send it to the transcription endpoint, answer through `ask` mode.
D14 names this pattern — one contract, a second implementation per host — and the CLI
already depends on ffmpeg for video, while `packages/core/src/audio/pcm.ts` already spawns
ffmpeg for audio. The `notes.md` voice-libs survey (Hex, sherpa-onnx-node, vosk) is the
input on alternatives: a native binding stays out of core (D14), so the ffmpeg route —
zero new dependencies, the same transport the browser path already proved — is the first
choice.

`pcm.ts` only decodes audio (`decodeToWav16kMono`); it does not capture, so capture is new
work, not a reuse. The terminal is the walking surface that the ring pairs with, so the gap
is real. But a walker may not want to speak questions at all: this card is gated on question
1 of the walk test (`user-walk-test`) and should wait for that answer.

## Plan

- [ ] Wait for the walk-test answer; if walkers do not want spoken questions, defer this card.
- [ ] Decide the recorder's owner first. Recommended: a small `captureMic()` beside
      `pcm.ts` in core's audio layer — ffmpeg spawning is already core's craft, and both
      hosts will want the device list later. The alternative is a private recorder in
      `packages/cli`. Either way: no new dependency, and if core owns it, its runtime
      dependency count stays at one.
- [ ] Record to a bounded buffer (a hard ceiling, the same order as the browser path),
      16 kHz mono, matching what `packages/core/src/audio/pcm.ts` produces for the
      transcriber.
- [ ] `packages/cli/src/remote.ts`: `mic: true` and both commands carried — `listen` opens
      the recorder, `send` closes it, transcribes through core's `OllamaTranscriber`, sets
      the question and answers it now through `ask`. The composite `listen-or-send` falls
      out of the two.
- [ ] The keyboard gets the same pair (`,` start, `.` send) so a run without a ring can use
      it; the hint line says so.
- [ ] Every step reports in words — listening, transcribing, answered, refused — and every
      failure names what to check, the contract the remote commands already state. There is
      no CLI level meter today; a word line is enough for this version, a meter is
      follow-up.
- [ ] The refusal rule survives: no working microphone input means the command is refused
      with that reason at press time, the way `speechPause` is refused where it cannot run.
- [ ] Tests: the recorder against a stubbed ffmpeg child (spawn arguments and WAV bytes, no
      real device); the command flow with a stubbed transcriber. A real-microphone test is
      skipped explicitly if the machine cannot run it, never quietly passed.
- [ ] The transcript type crosses the core ↔ host boundary once, in
      `packages/core/src/types.ts`. Shutdown kills what the recorder started — the ps check
      in AGENTS.md must come back clean after a spoken-question run.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
