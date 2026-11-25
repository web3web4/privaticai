# ARCHITECTURE

How the POC is built. Read `REQUIREMENTS.md` for *why* these pieces exist,
`DESIGN-DECISIONS.md` for the reasoning inside them, and `HANDOVER.md` for the
traps.

## 1. Data flow

```mermaid
flowchart LR
  subgraph Sources["FrameSource implementations"]
    W[webcamSource\nffmpeg avfoundation/dshow/v4l2]
    R[rtspSource\nffmpeg rtsp]
    S[snapshotSource\nHTTP JPEG / MJPEG]
    F[fileSource\nfolder replay]
    D[demoSource\nsynthetic PNG scenes]
  end
  Sources -->|Frame{ jpeg, seq, capturedAt, source }| E[Engine\nnewest-frame single-flight loop]
  O[(Ollama\n/api/generate)] <--> E
  E -->|Description| SP[Speech\nFIFO queue + high-priority interrupt]
  E -->|text / silence / errors| H[HUD or --plain lines]
  K[ui/keyboard.ts\nkey bindings] -.-> E & SP
  CFG[config.ts\nFLAGS table, generated helpText] -.-> Sources & E & SP
  DOC[tools/doctor.ts] -.checks.-> W & O & SP
  T[terminal.ts\nANSI + NO_COLOR] -.-> H & DOC
```

One sentence per analysed frame. The engine never queues frames: it always
analysers the **newest** available frame, so a slow model produces fewer
sentences rather than a growing backlog of stale ones (D1).

## 2. The two portability contracts

Everything device-specific hides behind these. They live in `src/types.ts`
(62 lines) and are the seam a mobile or desktop-native port implements.

```ts
export interface Frame {
  jpeg: Buffer;         // already decoded/normalised JPEG
  capturedAt: number;   // ms epoch
  source: string;       // e.g. "webcam:0", "demo:synthetic"
  seq: number;          // monotonically increasing, for staleness checks
}

export interface FrameSource {
  readonly id: string;
  start(): Promise<void> | void;
  latest(): Frame | null;                   // non-blocking, newest only
  waitForFirstFrame(timeoutMs?: number): Promise<Frame | null>;
  lastErrorMessage?: string;                // surfaced by the HUD / exit path
  stop(): Promise<void> | void;
}
```

The speech side is the same idea: `SpeechEngine` in `src/audio/speech.ts` is
`{ id, label, voices, speak(text, {voice, rate}): ChildProcess }`. The
`Speech` wrapper owns the queue, muting and interruption; adding a platform
means adding one engine factory to the detection chain, not editing the engine.

## 3. Module map

Line counts as measured on 2026-11-24 after the audit pass (3467 lines of
TypeScript across 25 files; the count went up because behaviour was moved into
named modules with their own documentation, while `index.ts` and `engine.ts`
shrank).

| File | Lines | Responsibility |
|---|---|---|
| `src/index.ts` | 222 | CLI entry / composition root: resolve log level, build the chosen source, wire engine+speech+HUD+keyboard, exit codes, shutdown summary. Contains no policy of its own — everything notable lives behind it |
| `src/config.ts` | 624 | Declarative `FLAGS` table + `HELP_SECTIONS`; `helpText()` and the `--mode` choices are **generated** from them. All flags, env vars and defaults live here. Unknown flag throws (exit 2). argv numbers are strictly range-checked (`takeNum`, exit 2); env numbers stay lenient (fall back to default). `explicit` set records what the user typed so auto-tuning never overrides it |
| `src/types.ts` | 62 | `Frame`, `FrameSource`, `AssistMode`, `Priority`, `Description` |
| `src/terminal.ts` | 50 | **Single source of terminal capability and colour.** `colorsEnabled()` (TTY and not `NO_COLOR`), `paint()`, `createAnsi()`. logger, HUD, doctor and the banner all consume it — never inline an escape sequence |
| `src/events.ts` | 28 | `waitFor(ready, timeoutMs, pollMs)` — the one "poll until a condition" helper every `FrameSource` uses for `waitForFirstFrame()` |
| `src/logger.ts` | 33 | Level-gated timestamped logger; `LOG_LEVEL` env; colour via `terminal.ts` |
| `src/errors.ts` | 17 | `explainError()`: unwraps undici's `.cause` so a `fetch failed` names the real reason (D12). Use it for every fetch error path |
| `src/pipeline/engine.ts` | 236 | Behavioural core: analysis loop, hazard interleaving, back-off, silence accounting, `--save-frames`. De-duplication is delegated to `dedup.ts` |
| `src/pipeline/dedup.ts` | 108 | `Deduper(windowMs, minGapMs)`: the two-layer repeat detector (D6) — exact `nearKey()` bag-of-words plus fuzzy `contentWords()`/`sharesMostly()`. Pure, self-contained, testable without a model |
| `src/vision/ollama.ts` | 237 | Ollama client: `describe()` with deadline + thinking reserve, model constants, `ReasoningOverflowError`, `/tags` model listing |
| `src/vision/prompts.ts` | 199 | `SYSTEM` rules and the `MODES` table — **the single source of per-mode metadata** (`key`, `hint`, `prompt`, `system`, `canBeSilent`, `priority`). `MODE_ORDER` / `MODE_BY_KEY` are derived from it, so help text, banner, tab-cycle and key handling all follow one edit. Also `resolvePrompt()`, `isBareNone()`, `isNone()`, `normalize()` |
| `src/audio/speech.ts` | 231 | Per-OS TTS engines, FIFO queue, `high` priority interruption, mute, voice/rate |
| `src/sources/credentials.ts` | 54 | `--username`/`--password` policy in one place, two mechanics: `embedCredentials()` for rtsp (ffmpeg wants userinfo **in** the URL) and `extractCredentials()` for snapshot (`fetch` **refuses** a URL with userinfo, so they become a Basic header). See D18 |
| `src/sources/ffmpeg.ts` | 196 | ffmpeg discovery, per-OS capture format, device listing, capture-mode probing, `redactUrl()` |
| `src/sources/webcamSource.ts` | 117 | Live camera via ffmpeg -> MJPEG stdout; picks a working capture mode (D9); overrides `videoFilter()` to throttle to `--fps` |
| `src/sources/ffmpegStreamSource.ts` | 189 | Shared ffmpeg-to-MJPEG base for webcam/rtsp: `inputArgs()`/`videoFilter()` seams, stderr tail, `lastErrorMessage`, bounded first-frame wait, SIGINT-then-SIGKILL stop |
| `src/sources/rtspSource.ts` | 46 | RTSP URL -> ffmpeg stream source |
| `src/sources/snapshotSource.ts` | 122 | HTTP JPEG polling; auto-detects MJPEG on a snapshot URL; Basic auth via `credentials.ts`; failure diagnostics |
| `src/sources/jpegParser.ts` | 47 | Splits an MJPEG byte stream into JPEG parts |
| `src/sources/fileSource.ts` | 98 | Replays a folder of images (offline testing, recorded sessions) |
| `src/sources/demoSource.ts` | 208 | 5 hand-drawn PNG scenes rendered in-process; no camera, no permissions |
| `src/sources/imageUtil.ts` | 75 | `sharp` resize/re-encode to keep the model input small; async `saveFrame()` |
| `src/ui/hud.ts` | 105 | Live terminal dashboard: status line, counters, `nothing to report` line, `--plain` fallback |
| `src/ui/keyboard.ts` | 52 | `installKeyboard()`: raw-mode key handling. Fixed keys (`tab`, `space`, `m`, `q`) are written here; mode keys come from `MODE_BY_KEY` |
| `src/tools/doctor.ts` | 111 | `--doctor` environment self-check; exit `problems === 0 ? 0 : 1` |

Two seams are worth knowing before adding a source:

* `FfmpegStreamSource.inputArgs()` — platform/transport-specific spawn flags.
* `FfmpegStreamSource.videoFilter()` — the `-vf` value. Webcam overrides it to
  prefix `fps=<n>,` when the capture mode runs faster than `--fps`. Subclasses
  override the *filter*, not `buildArgs()`, so the shared output flags
  (`-an -f mjpeg -q:v … pipe:1`) cannot drift.

## 4. The analysis loop (`engine.ts`)

```
every --interval seconds (default 4):
  frame = source.latest()                        // newest, not queued
  if no new frame -> skip
  if --hazard-every N and analysis# % N == 0 and mode != hazard:
      run a hazard check in parallel, announceSilent=false  // only warns if it finds something
  result = ollama.describe(frame, mode)          // hard deadline --llm-timeout
  if result is reasoning overflow -> count it, do NOT speak
  if mode.canBeSilent and result is bare "None" -> record noResult, show HUD hint
  if isDuplicate(text, fuzzy=true) within --dedup-window -> suppress
  if spoken less than minSpeechGapMs ago -> delay, don't record as seen
  speak(text) unless --mute; priority high interrupts current speech
```

Notable internals:

* `tick()` is the loop body; `analyze(frame, mode, announceSilent)` is one model
  round-trip plus all the gates above.
* De-duplication lives in `pipeline/dedup.ts` (D6): exact bag-of-words `nearKey()`
  catches verbatim loops; a fuzzy pass over `contentWords()` sets calls it a
  repeat when >= 75 % of the **smaller** set is shared, so "A door." also
  suppresses "A door, on the left, open." `priority === 'high'` is exempt.
* Back-off: consecutive failures stretch the retry from 2 s to 30 s; a missing
  model is reported once instead of every cycle.
* `stats` exposes `analyses`, `descriptions`, `saved`, `noResult` and `empty` —
  used by the HUD counters, the `--once` exit code (`descriptions > 0 ||
  noResult > 0`), and the shutdown summary line.

## 5. Cross-platform matrix

| Concern | macOS | Linux | Windows | Mobile (planned) |
|---|---|---|---|---|
| Capture | `avfoundation` (`-framerate 30`, `uyvy422`) | `v4l2` | `dshow` by device name | iOS `AVCaptureSession` / Android CameraX, or React Native `VisionCamera` — implement `FrameSource` |
| IP camera | ffmpeg `rtsp` / HTTP snapshot | same | same | native RTSP client or server-side relay |
| Frame decode | `sharp` (prebuilt for darwin-arm64) | `sharp` | `sharp` | WASM/`sharp` unavailable: use platform JPEG decode inside the `FrameSource` |
| Speech | `say` (184 voices here) | `espeak-ng`, then `spd-say` | PowerShell + SAPI (`System.Speech`) | `expo-speech` / `AVSpeechSynthesizer` / `TextToSpeech` — implement `SpeechEngine` |
| ffmpeg discovery | `FFMPEG_PATH`, `/opt/homebrew/bin`, `/usr/local/bin`, PATH | same order | `FFMPEG_PATH`, PATH (`.exe`) | n/a (no ffmpeg) |
| Process control | SIGINT, then SIGKILL after a grace period | same | no SIGINT: SIGTERM/`taskkill` | n/a |

Only `ffmpeg.ts` (`platformCaptureFormat`, `listVideoDevices`),
`ffmpegStreamSource.ts` and `speech.ts` (`ENGINES`) branch on platform. The
engine, prompts, Ollama client, HUD and config are 100 % platform-neutral.

## 6. Exit-code and output contract

| Situation | Exit | Notes |
|---|---|---|
| `--doctor`, all checks pass | 0 | |
| `--doctor`, problems | 1 | each problem printed with the exact fix |
| `--help`, `--list-devices` | 0 | |
| unknown / invalid flag | 2 | message names the offending flag |
| `--once` produced a sentence **or** a legitimate silence | 0 | a bare "None" is a correct answer |
| `--once` produced nothing (no frame, all errors) | 1 | `last error: ...` line included |
| normal `q` / SIGINT / `--duration` finish | 0 | prints `stopped — N analyses, M descriptions, ...` |

Log levels: `LOG_LEVEL=debug|info|warn|error`. `--plain` and `--quiet` change
*presentation*, never the log level, so the documented `LOG_LEVEL=debug`
workflow keeps working through a pipe (D12).

## 7. Mobile porting map

The README section 5 version is the user-facing one; the short form:

| Keep (pure TS, no change) | Replace |
|---|---|
| `pipeline/engine.ts`, `vision/*`, `audio/speech.ts` queue logic, `ui/hud.ts` (as a text panel), `config.ts`, `logger.ts` | `sources/*` -> one `FrameSource` over the platform camera API; `SpeechEngine` -> platform TTS |

Practical notes for the port:

* `sharp` is the only native dependency; inside the `FrameSource`, do the resize
  with platform APIs and hand back JPEG, and `imageUtil` becomes a no-op.
* The engine is push-agnostic (`latest()` polling). A camera callback can simply
  overwrite a `latestFrame` field.
* `keep_alive: '3m'` in the Ollama payload assumes a server. On-device inference
  (e.g. llama.cpp / MNN / MediaPipe) should keep `describe()`'s deadline and
  reserve semantics and drop the HTTP layer.
* Battery: `analyzeIntervalSec` and `frameWidth` are the two knobs to lower
  first; hazard-first gating stays valid.

## 8. What is intentionally absent

* No automated test runner. Verification is a documented manual matrix
  (`VERIFICATION.md`) because the interesting behaviours are timing, camera
  drivers, and audio. First backlog item is a scripted version of that matrix.
* No HTTP server or remote control. `--save-frames` and `--plain` exist so runs
  can be inspected after the fact.
* No frame queue / ring buffer (see D1).
