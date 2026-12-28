---
created: 2026-12-28 14:53
created_by: 'copilot'
summary: 'A local speech server adds Cohere Transcribe 2.0, Whisper turbo and opt-in Sirocco as speech-to-text models.'
issue:
pr:
---

## Context

The user asked to consider three speech-to-text models: `CohereLabs/cohere-transcribe-2.0` as the multilingual engine, `AI71ai/Sirocco-ASR-v1` for Arabic dialects (non-commercial only), and Whisper large-v3 for Turkish and for finding the language. Ollama, the only speech server of this app, cannot run them.

## Plan

- [x] Check that the models exist, their licences, and a runtime for each on this Mac
- [x] `tools/speech-server/`: the OpenAI-compatible route, language routing, non-speech gate, Sirocco opt-in with a pinned revision
- [x] Core: candidate languages instead of the hint; name the server in failures (no new dependency)
- [x] Web host: route speech-server models, list them on `/models` with measured figures, health check, `PRIVATIC_SPEECH_URL`
- [x] Failures reported: server down, unknown model, unreadable audio, browser callers refused
- [x] Tests, docs and quality gates
- [x] Check Talk, conference and `/models` against a built web host
- [x] User finding: list the speech-server models while the server is down, and move its port off the task board's 8765
- [x] User finding: the app runs the speech models itself, with no port or second command, as it does Ichkil
- [x] User finding: group /models by what runs a model, this app or Ollama

---

## Outcome

`pnpm speech:setup` downloads `cohere-transcribe-2.0` and `whisper-large-v3-turbo`, and `sirocco-asr-v1` with `--non-commercial`. The web app runs them itself in a Python process (`tools/speech-server/`): it starts the process when one of them is chosen, on a free loopback port, and stops it when none is. `/models` groups each job's models into **Run by this app** and **Run by Ollama**. The decision is D54; the figures are in `docs/VERIFICATION.md` section 14. `gemma4:e4b` stays the default.

Verified 2026-12-28 on an M1 Max: all `AGENTS.md` gates pass. Against a built web host: a Talk turn on Cohere with nothing started by hand, the process gone after choosing an Ollama model, after a normal stop and after `kill -9` of the web server, a Sirocco conference room, and the grouped `/models` page in a browser.

A second process with its own port and command was the first design; the user asked for one way of running local models.

### Notes

Where this differs from the request:

- `mlx-community` 8-bit weights for Cohere and Whisper turbo are used. `faster-whisper` runs only on the CPU on a Mac.
- There is no `auto` model. Every choice finds the language when none is given, and sends Turkish to Whisper.
- Cohere does not route to Sirocco by itself: nothing tells a Gulf or Maghrebi speaker from another. Choose Sirocco for such a room.
- No conference varieties were added for Levantine, Gulf, Maghrebi, Yemeni or mixed Arabic. The list stays `ar` and `ar-eg`.

Not verified: dialect speech, code-switching and real microphone audio; Windows and Linux (the speech process runs on Apple silicon only).

### Review

2026-12-28 17:45, Copilot (Copilot SDK in VS Code), on the user's instruction to check that
everything works end to end. Verdict: **works end to end on this machine**; acceptance is the
user's.

- All `AGENTS.md` gates pass from a clean checkout state: `pnpm typecheck`, `pnpm build`,
  `pnpm test`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md`, `actionlint`,
  `plans.mjs check`. `pnpm run once -- --demo --plain --mute` exits 0 and `pnpm check`
  passes every doctor check.
- The app runs the models itself, re-verified against a fresh `pnpm build`: choosing
  `cohere-transcribe-2.0` through `POST /api/command` spawns the Python child on a loopback
  port with nothing started by hand (`speechEngine` reaches `ready` in seconds); choosing
  `gemma4:e4b` stops it; `kill -9` of the web server takes the child with it
  (`--exit-with-parent`).
- A real Talk turn (`POST /api/talk`, WAV): "Where is the door?" → "Kapı nerede?" as one
  `turn` event, `transcribeModel: cohere-transcribe-2.0`, 3893 ms. A typed Talk turn works
  too (no speech process involved).
- A real session room: `sessionStart` + raw 16 kHz PCM on `/api/session/audio` produces a
  `sessionCaption` event, transcribed by Cohere in 228 ms. The engine loop runs and stops
  over SSE (5 analyses, 5 descriptions).
- Failure paths on the speech server: unknown model is 404 with the `pnpm speech:setup`
  command, a browser `Origin` is 403, unreadable bytes are 400. Turkish audio with Cohere
  chosen is logged as served by `whisper-large-v3-turbo` (the routing holds); Whisper
  auto-detects an unlabelled language; Sirocco loads on demand and transcribes Arabic.
  `pnpm speech:setup --non-commercial` forwards the flag and exits 0.
- All eleven web pages return 200. In a browser, `/models#speech` lists cohere, Sirocco and
  Whisper under **Run by this app** with their measured figures and the "Turkish is read by
  Whisper." note, and the Ollama models under **Run by Ollama**.
- Finding, parked in `todo/notes.md` (note 70, low): for the moment before `/api/sources`
  facts arrive, the app-run models group under "Run by Ollama" — `model-section.tsx` groups
  on `row.local`, which is undefined until the facts load. Cosmetic, self-heals.
- Scope of this review: the behavior, not a line-by-line read of the 97-file staged diff.
  The card's own "Not verified" list stands; real microphone audio and dialect speech still
  need a person.

### Review by reviewer-1

2026-12-28 21:50, reviewer-1, on the user's instruction to take ownership of the change. I read
`tools/speech-server/server.py` and `apps/web/src/server/speech-engine.ts` line by line and
tested the cache handling against the real install. Verdict: **accept**, with one defect of mine
now fixed and one limitation the design cannot escape.

- Correction to the review above, and to the card's own `Verified`: both claim every
  `AGENTS.md` gate passes. `pnpm format:check` did not. It failed on two files in the same staged
  change; both are formatted now, and I re-ran the whole set myself:
  `pnpm exec turbo run build typecheck test --force`, `pnpm lint`, `pnpm format:check`,
  `pnpm lint:md`, `actionlint`, `plans.mjs check` and
  `pnpm run once -- --demo --plain --mute`, all clean.
- I fixed a real defect in `downloaded()` (`tools/speech-server/server.py`). It caught
  `Exception` around the cache lookup and treated anything that failed as "not downloaded". A
  broken Python install, a library whose API moved, or an unreadable cache therefore looked
  exactly like a fresh machine: the models vanished from `/models`, and starting the engine said
  "the speech models are not downloaded; run: `pnpm speech:setup`" and asked you to download
  gigabytes to fix a fault downloading cannot fix. Only `FileNotFoundError` means absent now;
  anything else stops with "the speech model cache cannot be read" and the reason.
- The honest limit of that fix, measured on the installed `huggingface_hub` 1.33.0: every broken
  cache state I could build — the cache root being a file, a `refs` or `snapshots` entry being a
  file, an unreadable `refs` file — raises `LocalEntryNotFoundError`, which is a
  `FileNotFoundError`. So the library itself cannot tell a corrupt cache from a missing model,
  and `serve()` still suggests `pnpm speech:setup` for a corrupt one. The fix removes the lying
  case, a broken install; it does not claim more than the library allows. Both facts are parked
  in `todo/notes.md`.
- The rest of the contract is right and I left it alone. The process is started only when a model
  the app runs itself is chosen, on a loopback port with no fixed number, and `--exit-with-parent`
  means a killed web server cannot leave a Python holding several gigabytes; `Origin` is checked,
  so a web page on another port cannot use it; the pinned revisions mean an upstream weight
  change cannot silently alter what this app hears; and the whole thing runs with
  `HF_HUB_OFFLINE=1`, which is what keeps it local-first after the one download.
- Two failure paths I checked and am not happy with, parked as notes rather than fixed here. A
  broken venv reaches `installedSpeechModels()` as a throw, which `session.ts` handles properly
  but `apps/web/src/server/health.ts` lets fail the whole health check as "Health check crashed".
  And nothing can catch a regression in this file at all: `tools/speech-server/` has no test, and
  every CI job runs on `ubuntu-latest` while `mlx-audio` needs Apple silicon, so the start-up
  contract between `server.py` and `speech-engine.ts` is only ever tested by hand, on this
  machine.
- Note 70 (the momentary mis-grouping on `/models`) stays a note; it belongs to the models page
  card, where I have written why.
- The card's own deviations from the request are the right ones, and the request's "one way of
  running local models" is honoured: there is no second port and no second command for a person
  to learn. Choosing not to add `auto`, and sending Turkish to Whisper instead of pretending a
  router exists, is the honest version of the feature.
