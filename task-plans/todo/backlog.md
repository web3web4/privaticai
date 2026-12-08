# Backlog

Next work, ordered by value for the actual goal: a blind person walking around
with this. Each item says _why_ and _where to start_, so you can pick one up
cold. `Dn` refers to `../../docs/DESIGN-DECISIONS.md`; `R#`/`B#`/`M#`/`S#` to
`../../docs/REQUIREMENTS.md`.

Live docs describe what the system **is**. Everything still to do is here; small
one-file changes and uncommitted ideas are in [scratch.md](./scratch.md).

This file also indexes the artifacts opened for tracked work. Index format:
`` `filename.md` [category] [priority] [status] — description ``

## Artifacts in `todo/`

`2026-12-07-1012-deploy-online-bring-your-own-local-ai.md` [analysis] [P1] [todo]
— how to deploy online so a user enters their own local AI connection: public
front end + engine on the user's machine, bring-your-own connection profile, one
session per viewer (supersedes D21/D25), per-machine bearer token, browser-only
secret storage, phone camera via PWA `getUserMedia` into a host `FrameSource`,
LAN HTTPS before any tunnel, provider abstraction beyond Ollama. Phase 0 decided;
starts at Phase 1.

## P0 — use it outside, with a blind user

Everything the code can prove about itself is proven (498 tests, plus the
end-to-end matrix in `VERIFICATION.md`, including a live internal-webcam run).
What is still unverified is the only thing that matters: whether the narration is
useful to the person it is for. An Arabic-speaking user now hears every sentence
with its short vowels
(`../done/fixes/2026-12-07-1429-arabic-speech-correctness.md`); whether that
voice is actually intelligible to an Arabic speaker is a walk question.

1. Walk around with `pnpm start` (or the web HUD on a phone tethered to the
   laptop) for 20 minutes, with speech on, and take notes.
2. Tune from the notes, not from taste: cadence (`--interval`), the 2.5 s speech
   gap, and the `guide` / `find` / `hazard` prompt wording in
   `packages/core/src/vision/prompts.ts` are the three dials that decide whether
   the output is help or noise.
3. Ask specifically whether the clock-position language in `find` is actionable,
   and whether `hazard` interrupting mid-sentence is right or alarming (D10).

## P1 — make it usable while walking

- **Ask a question at runtime.** `ask` mode + `--question` covers "start with a
  question"; the web HUD covers the same with one-shot modes, but the _CLI_ still
  needs a way to type a new question without restarting. `installKeyboard()`
  already has raw-mode key handling and `engine.setQuestion()` exists — it needs
  a line-read loop.
- **Voice activation** (wake word) via the Web Speech API in `apps/web` (it is
  browser-native, so it is free there and costs a native module in the CLI).
  Pairs with the push-to-talk button that already exists in the web HUD.
- **Wayfinding language.** `find` outputs clock positions; a walking user needs
  step/turn language ("two steps left, doorway ahead"). Cheap first step: widen
  the `find` prompt to include a distance guess + turn suggestion, and compare
  against `guide`. Start: `MODES.find` in `packages/core/src/vision/prompts.ts`.
- **Hazard confidence tiering.** Today the hazard model's word is final
  (`priority: high`, interrupt). Consider two tiers — "stop" (path blocked) vs
  "watch" (something near the feet) — with different cues. In the browser the
  cheap low-tier cue is an `AudioContext` beep; in the CLI `'\x07'` is free.
- **Hear it on headphones in the browser.** `SpeechSynthesis` has no
  output-device selection; if the phone/laptop routes narration to the wrong
  device, that is a real accessibility blocker. Investigate `setSinkId` on an
  `<audio>`-routed speech alternative.

## P2 — platform completion

- **Run `pnpm run doctor` on a real Windows and Linux box.** Capture formats and
  TTS tables are written per-OS but only macOS is executed (M5/M6). Expect to
  tune `platformCaptureFormat()` dshow naming and PowerShell SAPI quoting. The
  web Environment panel makes this a 30-second check on each OS.
- **iOS/Android `FrameSource`** (ARCHITECTURE §7): React Native + `VisionCamera`
  is the shortest path — implement `latest()` from frame events and do the
  platform resize _inside_ the source.
- **Mobile speech**: `expo-speech` implementing `SpeechEngine`.
- **On-device inference**: replace `OllamaVision` with an llama.cpp/MNN binding
  while keeping `describe()`'s deadline + reserve semantics (D3/D4 apply on
  device too).
- **Phone-browsable UI over the network.** The web app binds `127.0.0.1` on
  purpose (D25) and the phone's own camera is a mobile build, not a network
  stream. Serving the desktop's camera to a phone browser means HTTPS +
  authentication, which is out of scope while the app is single-user on one
  machine.

## P3 — engineering hygiene

- **E2E for the manual sections.** `VERIFICATION.md` §5 (webcam), §8 (real
  speakers) and §10f (real browser) are still hand-run. A Playwright + `--demo`
  CI job would close §10f; §5 can't be automated on shared hardware, and §9's
  folder replay is the closest automatable stand-in.
- **Reasoning-vs-fast preference with the user.** `qwen3-vl:4b` describes more
  richly at ~25 s vs ~1.9 s. `pnpm run doctor` already hints when a reasoning
  model is selected; ask which the user wants outdoors.
- **Put the domains into service.** `PrivaticEye.com` is the canonical product
  site and `PrivaticAI.com` redirects to it (`BRANDING.md` → Domains). Point DNS
  for both, then set the repo homepage to `https://privaticeye.com`.
