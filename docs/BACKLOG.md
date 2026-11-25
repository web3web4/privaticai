# BACKLOG

Suggested next work, ordered by value for the user's goal (a blind person walking
around with this). Each item says *why* and *where to start* so a new agent can
pick one up cold.

## Completed by the 2026-11-24 refactor pass (was in this list / implied by it)

* Dead code removed (`Hud.transcriptLines`, `JpegStreamParser.framesSeen`,
  `emitAsync`, `cfg.demo`, `saveFrame()`'s sync variant, `hud.warn()`,
  `HudStatus.note`/`.voices`, `stripAnsi()`, the `RESET` export,
  `Speech.setVoice()`/`voice`/`voices`).
* Mode metadata single-sourced (D15): adding a mode is now two places, and the
  `--mode` choices / banner hint / tab cycle are derived, so the "a mode you
  cannot switch to by key" failure is gone.
* `--help` is generated from the `FLAGS` table (D17) — the "add the flag to
  `config.ts` **and** `helpText()`" step in the `--min-speech-gap` item below is
  now one place.
* Terminal capability + ANSI in one module, colour correct when piped (D17).
* Repeated polling loops replaced by `events.ts waitFor()`; dedup extracted to
  `pipeline/dedup.ts`; keyboard handling extracted to `ui/keyboard.ts`.
* Snapshot URLs with embedded credentials fixed (D18).
* `spawnOnce()` has a bounded first-frame wait, so a silent ffmpeg can no longer
  hang startup forever.
* `package.json`'s `bin` entry works: `src/index.ts` has a shebang and `dist/`
  is executable (see `VERIFICATION.md` 8c and `HANDOVER.md` "Audit pass").

## P0 — make the real camera work (the one unfinished requirement)

The V720/"Naxclow" camera never answered on the LAN during development, so R2 is
unproven. Steps:

1. In the phone app (Naxclow / "Smart Life" / "Tuya Smart"), enable local
   streaming / "Local Area Network" access. These cameras deliberately expose no
   LAN port until you do.
2. Re-scan: `ping <camera-ip>`, then `nc -vz <ip> 554 80 8080`, then try the
   surfaces listed in README section 2 (`rtsp://IP:554/stream1|stream2|md0|onvif1`,
   `http://IP:8080/snapshot.jpg`, `http://IP:8080/videofeed`).
3. `node dist/index.js --device "http://IP:8080/snapshot.jpg" --interval 5 --plain`
   first (no ffmpeg needed), then RTSP for smoother frames.
4. If only the Tuya cloud protocol is available: ONVIF-firmware upgrade, or fall
   back to exporting clips and `--source file`.
5. When it works, record the exact working URL format here and in README §2 —
   that is the knowledge a future agent cannot re-derive.

## P1 — make it usable while walking

* **"Hold to ask" / push-to-talk.** Constant narration is exhausting. A
  single-press-to-describe, release-to-stop model (keyboard `space` already
  forces an analysis; needs a phone button or headphone-button binding). Start:
  `ui/keyboard.ts installKeyboard()` + engine `describeNow()`.
  *Partly done 2026-11-24:* the `ask` mode + `--question` (D16) is the
  question-answering half of this. What is missing is *asking at runtime*: type
  (or dictate) a new question without restarting - raw-mode keys are already in
  `installKeyboard()`, so it needs a small line-read loop that sets
  `cfg.question`/engine mode, plus `--voice-activation` to capture the question
  by speech.
* **Voice activation** (wake word) via `SpeechRecognition`/whisper.cpp — same
  trigger point as above, plus a `--wake-word` flag.
* **Wayfinding language.** `find` mode outputs clock positions; a walking user
  needs step/turn language ("two steps left, doorway ahead"). Cheap first step:
  widen the `find` prompt to include distance guess + turn suggestion; compare
  against `guide`. Start: `prompts.ts MODES.find`.
* **Hazard confidence tiering.** Currently the hazard model's word is final
  (`priority: high`, interrupt). Consider two tiers: "stop" (blocked path) vs
  "watch" (something near feet), with different audio cues (a beep via
  `process.stdout.write('\x07')` for the low tier is free).

## P2 — platform completion

* **Run `npm run doctor` on a real Windows and Linux box.** Capture formats and
  TTS tables are written per-OS but only macOS is executed. Expect to tune
  `platformCaptureFormat()` dshow naming and PowerShell SAPI quoting.
* **iOS/Android FrameSource** (README §5 map): React Native + `VisionCamera` is
  the shortest path; implement `Frame.latest()` from frame events; replace
  `sharp` resize with the platform scaler *inside* the source.
* **Mobile speech**: `expo-speech` engine implementing `SpeechEngine`.
* **On-device inference** for phone use: replace `OllamaVision` with an
  llama.cpp/MNN binding while keeping `describe()`'s deadline + reserve
  semantics (D3/D4 apply on-device too).

## P3 — engineering hygiene

* **T1: scripted version of `VERIFICATION.md`.** A `test/e2e.mjs` that starts
  the demo/file/snapshot-stub paths, asserts exit codes and HUD line counts, and
  kills its children (`--duration` makes this easy). The webcam and speech parts
  stay manual. Cheapest useful first cut: `node:test` (no new dependency) over
  `Deduper`, `terminal.ts`, `credentials.ts` and `config.ts` — the refactor left
  all four pure and trivially testable. Sections 8b and 8c's six probes (help
  byte-diff, CLI matrix, ffmpeg argv, pty keyboard, `bin` exec, dead-export
  sweep) are the other half.
* **`--min-speech-gap <ms>` flag.** `minSpeechGapMs` (2500) is config/env only;
  add one row to the `FLAGS` table in `config.ts` (help text and validation come
  free; keep D8 semantics: throttle is checked before recording).
* **`--help` note for hazard dedup.** Hazard sentences are only suppressed on
  exact repeats (D6); the `--help` description of the mode doesn't say so.
* **Decide reasoning-vs-fast narration preference** with the user:
  `qwen3-vl:4b` describes more richly at ~10x latency. `--doctor` already hints
  when a reasoning model is selected; ask which the user prefers for outdoor use.
* **Frame ring + `--save-frames` rotation** (currently unbounded if left running).
* **Audio ducking**: pause music (`osascript` / MediaSession on mobile) while
  speaking.

## P4 — ideas noted but not committed

* Multi-frame questions ("what changed since I entered the room?") — keep one
  previous frame + description, prompt with both.
* Scene memory: summarise the last N descriptions into a room model.
* Haptics for hazards (phone vibration) — pairs with the two-tier cue idea.
* ONVIF discovery (WS-Discovery) to find the camera automatically.
