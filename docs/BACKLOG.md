# BACKLOG — suggested next work

Ordered by value for the actual goal: a blind person walking around with this.
Each item says _why_ and _where to start_, so you can pick one up cold.
Dated 2026-11-26, refreshed 2026-11-27. `Dn` refers to `DESIGN-DECISIONS.md`; `R#`/`B#`/`M#`/`S#` to
`REQUIREMENTS.md`.

## Already done — don't re-do these

_From the 2026-11-24 CLI refactor pass:_ dead code removed, mode metadata
single-sourced (D15), `--help` generated from the `FLAGS` table (D17), terminal
capability + ANSI in one module, repeated polling loops replaced by `waitFor()`,
dedup extracted to `pipeline/dedup.ts`, keyboard handling to
`cli/src/ui/keyboard.ts`, bounded first-frame wait in `spawnOnce()`, working
`bin` entry.

_From the 2026-11-26 monorepo split:_

- The library/host split itself (D19) — `@web3web4/privatic-core` + CLI + web.
- **T1 existed.** 294 unit/integration tests across the three packages
  (`pnpm test`), so "write a scripted version of VERIFICATION.md" is done except
  for the manual sections (webcam, real speech, real browser).
- Environment checking is a library call returning data (D20) — `pnpm run doctor`
  and the web Environment panel share it.
- A second `FrameSource` in a different runtime (`MemoryFrameSource`, web only).
- A second `SpeechEngine` (browser `SpeechSynthesis`).
- A streaming transport (SSE) and a non-terminal UI.
- Graceful SIGINT/SIGTERM shutdown in the web host, verified.
- `PRIVATIC_SPEAK`, one-shot (non-sticky) web `describe`, live source label,
  auto health check, React hydration warning — all fixed.

_From the 2026-11-27 org-standards adoption (D29):_

- **`dotenv-cli` env loading** — both hosts load a single root `.env.local`;
  shell env wins, missing file is fine; `.env.example` documents every variable.
- **ESLint + Prettier** — root flat config (the org preset is unpublished, so
  this repo's config _is_ the shared config); the whole repo is Prettier-clean;
  `pnpm lint` / `pnpm format` / `pnpm format:check`.
- **markdownlint** — `.markdownlint-cli2.jsonc`, `pnpm lint:md`, CI-enforced.
- **CI quality gates** — `.github/workflows/ci.yml` runs build, typecheck, lint,
  format:check, lint:md and tests on push/PR; `standards.yml` checks the repo's
  own standards files and actionlint. (The two old "consider …" P3 items below
  are done.)
- **Zod** validation in both hosts (web `settings.ts`/`http.ts`, CLI `config.ts`
  env values); **Tailwind v4** in the web app. Both are host devDependencies —
  core stays at exactly one runtime dependency (`sharp`).
- **Root `doctor` fixed** — `pnpm run doctor` now runs the app check; bare
  `pnpm doctor` is still pnpm's built-in (unavoidable name collision).

## P0 — use it outside, with a blind user

Everything the code can prove about itself is proven (294 tests, plus the
end-to-end matrix in `VERIFICATION.md`, including a live internal-webcam run).
What is still unverified is the only thing that matters: whether the narration is
useful to the person it is for. The camera question is settled for now — the
sources are the ones this machine can reach directly (`webcam`, `file`, `demo`),
and R2/B1 in `REQUIREMENTS.md` is written accordingly.

1. Walk around with `pnpm start` (or the web HUD on a phone tethered to the
   laptop) for 20 minutes, with speech on, and take notes.
2. Tune from the notes, not from taste: cadence (`--interval`), the 2.5 s speech
   gap, and the `guide` / `find` / `hazard` prompt wording in
   `packages/core/src/vision/prompts.ts` are the three dials that decide whether
   the output is help or noise.
3. Ask specifically whether the clock-position language in `find` is actionable,
   and whether `hazard` interrupting mid-sentence is right or alarming (D10).

## P0.5 — the four core engine suspicions are fixed

`HANDOVER.md` used to list four pre-existing core defects that the refactor pass
deliberately left alone because fixing them changes narration behaviour. They are
now fixed, each with a regression test, so this item is closed; see
`DESIGN-DECISIONS.md` D27 for the reasoning and `VERIFICATION.md` §1 for the test
names. Two of them needed a second look after the first fix: the
"this model cannot see images" park had to be re-armed by a later success, and a
forced `describeNow()` now bypasses the hazard cooldown on purpose so a key-press
is never silently ignored.

## P1 — make it usable while walking

- **Ask a question at runtime.** `ask` mode + `--question` covers
  "start with a question"; the web HUD covers the same with one-shot modes, but
  the _CLI_ still needs a way to type a new question without restarting.
  `installKeyboard()` already has raw-mode key handling and `engine.setQuestion()`
  exists — it needs a line-read loop.
- **Voice activation** (wake word) via the Web Speech API in `apps/web` (it is
  browser-native, so it is free there and costs a native module in the CLI).
  Pairs with the push-to-talk button that already exists in the web HUD.
- **Wayfinding language.** `find` outputs clock positions; a walking user needs
  step/turn language ("two steps left, doorway ahead"). Cheap first step: widen
  the `find` prompt to include a distance guess + turn suggestion, and compare
  against `guide`. Start: `MODES.find` in
  `packages/core/src/vision/prompts.ts`.
- **Hazard confidence tiering.** Today the hazard model's word is final
  (`priority: high`, interrupt). Consider two tiers — "stop" (path blocked) vs
  "watch" (something near the feet) — with different cues. In the browser the
  cheap low-tier cue is an `AudioContext` beep; in the CLI `'\x07'` is free.
- **Hear it on headphones in the browser.** `SpeechSynthesis` has no output-device
  selection; if the phone/laptop routes narration to the wrong device, that is a
  real accessibility blocker. Investigate `setSinkId` on an `<audio>`-routed
  speech alternative.

## P2 — platform completion

- **Run `pnpm run doctor` on a real Windows and Linux box.** Capture formats and TTS
  tables are written per-OS but only macOS is executed (M5/M6). Expect to tune
  `platformCaptureFormat()` dshow naming and PowerShell SAPI quoting. The web
  Environment panel makes this a 30-second check on each OS.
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
  authentication, which is deliberately out of scope until the PoC needs it.

## P3 — engineering hygiene

- **E2E for the manual sections.** `VERIFICATION.md` §5 (webcam), §8 (real
  speakers) and §10f (real browser) are still hand-run. A Playwright +
  `--demo` CI job would close §10f; §5 can't be automated on shared hardware,
  and §9's folder replay is the closest automatable stand-in.
- **`--min-speech-gap <ms>` flag.** `minSpeechGapMs` (2500) is config/env only;
  add one row to the `FLAGS` table in `packages/cli/src/config.ts` (help text and
  validation come free; keep D8 semantics — the throttle runs before recording).
- **`--help` note for hazard dedup.** Hazard sentences are only suppressed on
  exact repeats (D6); the mode's help text doesn't say so.
- **Reasoning-vs-fast preference with the user.** `qwen3-vl:4b` describes more
  richly at ~25 s vs ~1.9 s. `pnpm run doctor` already hints when a reasoning model is
  selected; ask which the user wants outdoors.
- **Frame ring + `--save-frames` rotation** (currently unbounded if left running).
- **Audio ducking**: pause music while speaking (`osascript` in the CLI,
  MediaSession on the web/mobile side).
- **Web `--once` equivalent.** The web host always runs a loop; a
  "single description then stop" affordance would make it usable as a kiosk
  button. `WebSession.setRunning(false)` after the first `description` event is
  most of it.

## P4 — ideas noted but not committed

- Multi-frame questions ("what changed since I entered the room?") — keep the
  previous frame + description and prompt with both.
- Scene memory: summarise the last N descriptions into a room model.
- Haptics for hazards (phone vibration) — pairs with the two-tier cue idea.
- Multiple cameras in one web session (the singleton would become a map keyed by
  source; see D21).
