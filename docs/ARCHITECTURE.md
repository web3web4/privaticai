# ARCHITECTURE

How the monorepo is built. Read [REQUIREMENTS.md](./REQUIREMENTS.md) for _why_
these pieces exist, [DESIGN-DECISIONS.md](./DESIGN-DECISIONS.md) for the
reasoning inside them, and [HANDOVER.md](./HANDOVER.md) for the traps.

The rule that shapes everything below: **the engine is a library, and hosts are
interchangeable.** A host may not contain behaviour a second host would need.

## 1. Data flow

```mermaid
flowchart LR
  subgraph CORE["@web3web4/privatic-core (one runtime dep: sharp)"]
    subgraph Sources["FrameSource implementations"]
      W[webcamSource<br/>ffmpeg avfoundation/dshow/v4l2]
      F[fileSource<br/>folder of jpg/png/webp]
      D[demoSource<br/>synthetic PNG scenes]
    end
    Sources -->|Frame{ jpeg, seq, capturedAt, source }| E[Engine<br/>newest-frame single-flight loop]
    O[(Ollama<br/>/api/generate)] <--> E
    P[prompts<br/>SYSTEM + MODES table] -.-> E
    E -->|events| X[description / silent / error /<br/>vision-unsupported]
    L[Logger<br/>setLogSink] -.-> E & Sources
    H[checkEnvironment<br/>HealthReport]
    SP[Speech<br/>FIFO queue + high-priority interrupt]
    TH[encodeWebp<br/>sharp]
  end

  subgraph CLI["packages/cli (terminal host)"]
    CI[main.ts]
    CFG[config.ts<br/>FLAGS table, generated helpText]
    K[ui/keyboard.ts<br/>raw key bindings]
    HUD[ui/hud.ts]
    LS[logger.ts → stderr]
    FS[frames.ts → --save-frames]
  end

  subgraph WEB["apps/web (browser host)"]
    WS[server/session.ts<br/>WebSession: N tabs → 1 engine]
    HTTP[server/http.ts<br/>DTOs + command validation]
    RT[app/api/*<br/>SSE + REST]
    SB[components/speech.ts<br/>Web Speech API]
    UI[React HUD]
  end

  X --> CI & WS
  L -.setLogSink.-> LS
  L -.setLogSink.-> WS
  FS -.FrameSink.-> E
  TH -.FrameSink.-> WS
  CFG -.-> CI
  K -.-> CI & SP
  X -.-> HUD
  WS --> SP
  WS --> RT --> UI
  SB -.-> UI
  H -.-> CI & WS
```

One sentence per analysed frame. The engine never queues frames: it always
analyses the **newest** available frame, so a slow model produces fewer
sentences rather than a growing backlog of stale ones (D1).

Neither host is imported by the other, and neither is imported by core. The
dependency arrows all point inward: `apps/web → @web3web4/privatic-core` and
`packages/cli → @web3web4/privatic-core`, nothing back out.

## 2. The portability contracts

Everything device-specific hides behind a handful of tiny interfaces. They live
in `packages/core/src/types.ts` (62 lines) plus `logger.ts`, and are the seam a
mobile or desktop-native port implements.

```ts
export interface Frame {
  jpeg: Buffer; // already decoded/normalised JPEG
  capturedAt: number; // ms epoch
  source: string; // e.g. "avfoundation:0", "demo:synthetic"
  seq: number; // monotonically increasing, for staleness checks
  width?: number; // measured once by decodeJpeg()
  height?: number;
}

export interface FrameSource {
  readonly id: string;
  start(): Promise<void> | void;
  latest(): Frame | null; // non-blocking, newest only
  waitForFirstFrame(timeoutMs?: number): Promise<Frame | null>;
  lastErrorMessage?: string; // surfaced by the HUD / exit path
  stop(): Promise<void> | void;
}
```

Three more seams turn "compile the engine" into "run the engine somewhere":

| Contract                                                    | Where                         | Who implements it                                                                                                   |
| ----------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `Logger` — `logging/log(level, ns, ...args)`                | `core/src/logger.ts`          | CLI writes ANSI to stderr; web buffers and relays as `log` events; default is `console`                             |
| `FrameSink` — `(frame: Frame) => void \| Promise<void>`     | `core/src/pipeline/engine.ts` | CLI archives JPEGs to `--save-frames`; web publishes a WebP thumbnail                                               |
| `SpeechEngine` — `{ id, label, voices, speak(text, opts) }` | `core/src/audio/speech.ts`    | per-OS factories (`say` / `PowerShell` / `espeak-ng`). The browser deliberately does **not** implement it — see D24 |

The engine's own output is four events, which is also the whole surface a host
subscribes to:

```ts
engine.on('description', (d: Description) => …);           // a sentence
engine.on('silent', (info: SilentInfo) => …);              // understood, nothing to say
engine.on('error', (err, meta) => …);                       // includes 'vision-unsupported'
engine.on('vision-unsupported', (msg, tried) => …);         // actionable model advice
```

`EngineOptions` (`core/src/pipeline/engine.ts:32-53`) carries only policy — mode,
interval, question, hazard frequency, dedup window, minimum speech gap, frame
sink. Model URL, model name, width, and the vision client itself are **host
constructor arguments**, not engine options, so a host with different vision
defaults never has to touch core.

## 3. Module map

Line counts measured on 2026-11-27 across the three `src` trees: 5963 lines of
TypeScript/TSX in 50 files (49 table rows; the shell row covers two; the
`globals.css` row is listed with the web tree but is not TypeScript). Test code is a
further 3757 lines in 14 files and is listed per suite in `VERIFICATION.md` §1.

### `packages/core` — the engine (2669 lines)

| File                                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core/src/index.ts`                      | 102   | Public surface. Subpath exports also expose `/modes` and `/types` so a host can read the mode table without importing the engine                                                                                                                                                                                                     |
| `packages/core/src/types.ts`                      | 62    | `Frame`, `FrameSource`, `AssistMode`, `Priority`, `Description`                                                                                                                                                                                                                                                                      |
| `packages/core/src/logger.ts`                     | 72    | `Logger` interface, level gate, `setLogSink()`/`getLogger()`. No console assumption, no colour                                                                                                                                                                                                                                       |
| `packages/core/src/errors.ts`                     | 17    | `explainError()`: unwraps undici's `.cause` so a `fetch failed` names the real reason. Use it for every fetch error path                                                                                                                                                                                                             |
| `packages/core/src/events.ts`                     | 28    | `waitFor(ready, timeoutMs, pollMs)` — the one "poll until a condition" helper every `FrameSource` uses                                                                                                                                                                                                                               |
| `packages/core/src/pipeline/engine.ts`            | 291   | Behavioural core: analysis loop, hazard interleaving, back-off, silence accounting, `frameSink`. `describeNow(mode?)` is a one-shot override; `setMode()` is sticky (D26). De-duplication is delegated to `dedup.ts`                                                                                                                 |
| `packages/core/src/pipeline/dedup.ts`             | 180   | `Deduper(windowMs, minGapMs)`: the two-layer repeat detector (D6) — exact `nearKey()` bag-of-words plus fuzzy `contentWords()`/`sharesMostly()`. Pure, self-contained, testable without a model                                                                                                                                      |
| `packages/core/src/vision/prompts.ts`             | 227   | `SYSTEM` rules and the `MODES` table — **the single source of per-mode metadata** (`key`, `hint`, `prompt`, `system`, `canBeSilent`, `priority`). `MODE_ORDER`/`MODE_BY_KEY` are derived, so CLI help, the web mode bar, and every keyboard/cycle follow one edit. Also `resolvePrompt()`, `isBareNone()`, `isNone()`, `normalize()` |
| `packages/core/src/vision/ollama.ts`              | 276   | `describe()` with deadline + thinking reserve, `ping()`, `listModels()`, `modelSupportsVision()`, `ReasoningOverflowError`, `isTimeoutError()`, latency type                                                                                                                                                                         |
| `packages/core/src/audio/speech.ts`               | 243   | Per-OS TTS engines, FIFO queue, `high`-priority interruption, mute, voice/rate, `describeSpeaker()`                                                                                                                                                                                                                                  |
| `packages/core/src/sources/webcamSource.ts`       | 125   | Native grabber with auto device probing (D9). **Exports the OS capture-format table**                                                                                                                                                                                                                                                |
| `packages/core/src/sources/ffmpegStreamSource.ts` | 191   | Reusable ffmpeg-stream → JPEG multipart reader: transport retries, stream watchdog, log redaction. The base class `webcamSource` extends, and the extension point for any future stream-shaped device                                                                                                                                |
| `packages/core/src/sources/fileSource.ts`         | 96    | Replay a folder of jpg/png/webp — offline testing, demos, CI                                                                                                                                                                                                                                                                         |
| `packages/core/src/sources/demoSource.ts`         | 212   | Synthetic scenes with moving text so dedup and latency are visible with zero hardware. `intervalSec` option                                                                                                                                                                                                                          |
| `packages/core/src/sources/imageUtil.ts`          | 76    | `decodeJpeg()` and `encodeWebp()` via sharp — **the only sharp call sites**                                                                                                                                                                                                                                                          |
| `packages/core/src/sources/jpegParser.ts`         | 47    | Minimal baseline-JPEG SOF dimension reader                                                                                                                                                                                                                                                                                           |
| `packages/core/src/sources/ffmpeg.ts`             | 220   | ffmpeg discovery, camera probing, command builders, `killChild()` (D10), `listVideoDevices()`                                                                                                                                                                                                                                        |
| `packages/core/src/tools/health.ts`               | 204   | `checkEnvironment()` → `HealthReport`. Structured, not printed, so both hosts render it (D20)                                                                                                                                                                                                                                        |

### `packages/cli` — terminal host (1220 lines)

| File                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/cli/src/main.ts`        | 238   | Composition root: build source + vision + engine + speech + HUD + keyboard, exit codes, shutdown summary. No policy of its own                                                                                                                                                                                                                                              |
| `packages/cli/src/config.ts`      | 647   | Declarative `FLAGS` table + `HELP_SECTIONS`; `helpText()` and the `--mode` choices are **generated** from them (D17). Unknown flag throws (exit 2); argv numbers are range-checked; env values are Zod-parsed with `.catch()` to the documented default (D29). The `explicit` set records what the user typed so auto-tuning never overrides it. Strips stray `--` for pnpm |
| `packages/cli/src/logger.ts`      | 46    | `Logger` → stderr, colour from `terminal.ts`                                                                                                                                                                                                                                                                                                                                |
| `packages/cli/src/terminal.ts`    | 50    | **Single source of terminal capability.** `colorsEnabled()` (TTY and not `NO_COLOR`), `paint()`, `createAnsi()`                                                                                                                                                                                                                                                             |
| `packages/cli/src/doctor.ts`      | 62    | Renders `HealthReport` with ANSI ✓/!/✗ and exit code                                                                                                                                                                                                                                                                                                                        |
| `packages/cli/src/ui/hud.ts`      | 107   | Panels drawn below a raw-mode terminal; every write ends with the live key hint                                                                                                                                                                                                                                                                                             |
| `packages/cli/src/ui/keyboard.ts` | 50    | Raw-mode key bindings; restores the terminal on **every** exit path                                                                                                                                                                                                                                                                                                         |
| `packages/cli/src/frames.ts`      | 20    | `FrameSink` that archives JPEGs to `--save-frames`                                                                                                                                                                                                                                                                                                                          |

### `apps/web` — browser host (2074 lines)

| File                                       | Lines   | Responsibility                                                                                                                                                                               |
| ------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/server/session.ts`           | 416     | `WebSession`: one engine + rolling caption/frame/log history, fan-out to N subscribers, per-subscriber throttling, `state()` snapshot, health cache, `close()`. Cached on `globalThis` (D21) |
| `apps/web/src/server/http.ts`              | 137     | Engine objects → wire DTOs, `json()`/`errorJson()`, Zod `commandSchemas` (the only place client input is checked)                                                                            |
| `apps/web/src/server/settings.ts`          | 113     | Zod-validated `PRIVATIC_*` / `OLLAMA_*` env parsing → `WebSettings`. Defaults to `demo` + silent (D22)                                                                                       |
| `apps/web/src/server/health.ts`            | 87      | Cached `checkEnvironment()` → `HealthDto`, plus the `speakDefault` note (D22)                                                                                                                |
| `apps/web/src/server/shutdown.ts`          | 43      | `installShutdown()`: SIGINT/SIGTERM → release the camera, force-exit after 3 s (D25)                                                                                                         |
| `apps/web/src/instrumentation.ts`          | 16      | Next.js `register()` hook — the only reliable server startup point                                                                                                                           |
| `apps/web/src/shared/protocol.ts`          | 120     | `StateDto`, `ServerEvent`, `ClientCommand`, `SOURCE_PENDING` — the **only** contract between the two halves; type-only import of core                                                        |
| `apps/web/src/app/api/events/route.ts`     | 66      | SSE stream: initial `state`, then live events, 15 s heartbeat (D23)                                                                                                                          |
| `apps/web/src/app/api/command/route.ts`    | 30      | `POST` → `validateCommand()` (Zod `commandSchemas`) → session action                                                                                                                         |
| `apps/web/src/app/api/state/route.ts`      | 16      | Full state snapshot for the initial render                                                                                                                                                   |
| `apps/web/src/app/api/health/route.ts`     | 21      | `?refresh=1` bypasses the cache                                                                                                                                                              |
| `apps/web/src/app/api/frame.jpg/route.ts`  | 27      | Latest thumbnail as `image/webp`, long private cache                                                                                                                                         |
| `apps/web/src/app/layout.tsx` / `page.tsx` | 28 / 15 | Shell + metadata (no analytics, no fonts)                                                                                                                                                    |
| `apps/web/src/components/hud.tsx`          | 90      | Composition; subscribes to the hook once, passes props down                                                                                                                                  |
| `apps/web/src/components/use-hud.ts`       | 289     | The only component that talks to the server: EventSource, reconnect, commands, speech, thumbnail fetching, keyboard shortcuts                                                                |
| `apps/web/src/components/labels.ts`        | 31      | Source/model display names + `SHORT_NAMES`. No engine import, so it is usable during SSR                                                                                                     |
| `apps/web/src/components/speech.ts`        | 103     | `SpeechSynthesis` wrapper: latest-caption-only queue, persisted toggle, user-gesture rule (D24)                                                                                              |
| `apps/web/src/components/caption-card.tsx` | 58      | The sentence itself — the point of the app                                                                                                                                                   |
| `apps/web/src/components/mode-bar.tsx`     | 41      | Mode buttons, rendered from the server's mode list                                                                                                                                           |
| `apps/web/src/components/controls.tsx`     | 115     | Start/pause, describe now, voice, question box                                                                                                                                               |
| `apps/web/src/components/stats-strip.tsx`  | 64      | Live counters and latencies; the reason the browser knows it is falling behind                                                                                                               |
| `apps/web/src/components/frame-view.tsx`   | 60      | Thumbnail + an honest "what is happening right now" line                                                                                                                                     |
| `apps/web/src/components/health-panel.tsx` | 88      | `HealthReport` rendering                                                                                                                                                                     |
| `apps/web/src/app/globals.css`             | 126     | Tailwind v4 entry: `@theme` design tokens (colours, radius, `hud:` breakpoint, fonts) + `@layer base` accessibility rules. Component styling is utility classes in the TSX (D29)             |

## 4. The browser protocol

`apps/web/src/shared/protocol.ts` is the entire boundary. The browser never
sees a `Frame`, a `Logger`, or an engine object — only DTOs.

```text
GET  /api/state     → StateDto                    (initial render)
GET  /api/events    → SSE: ServerEvent            (stream)
GET  /api/frame.jpg → image/webp                  (thumbnail, private+immutable)
GET  /api/health    → HealthDto                   (cached; ?refresh=1)
POST /api/command   → { ok, state }               (ClientCommand)
```

`ServerEvent` is a tagged union: `state | mode | caption | silent | stats | frame | log | health`.
`ClientCommand` is `mode | describe | question | run | health`.

Two rules learned the hard way:

- **Every event carries live `stats`.** `state.settings.*` is _configuration
  captured at startup_; `stats.*` is the live truth. Any UI value that can
  change while the app runs must be read from `stats`, never from `settings`.
- **`{ type: 'frame', seq }` exists separately from `caption`.** The engine
  de-duplicates descriptions, but the picture keeps changing; without this
  event the thumbnail freezes whenever the model repeats itself.

## 5. One browser tab, one camera: the singleton session

Node's module cache does not survive Next.js dev reloads, and a second `Engine`
means a second `ffmpeg` holding the camera. `getSession()` therefore caches on
`globalThis.__privaticSession`, and `WebSession` is deliberately
permissive: `ensure()` starts lazily on the first _command_ (never on boot, and
not merely because a tab opened the event stream — a page load alone leaves the
camera free), `close()` releases the camera without discarding history, and a
later subscriber simply `ensure()`s again. The web build log prints an `Instrumentation:` block listing
`session.ts` and `shutdown.ts`, which is the evidence the hook is in the server
graph (it is not in the client bundle).

## 6. Where platform-specific code is allowed to live

Exactly two modules switch on the OS; everywhere else must stay platform-blind.

| Module                                      | Decides                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `packages/core/src/audio/speech.ts`         | X; PowerShell CLI5 (win32); `espeak-ng` (linux, never `espeak` — it reads Chinese as English pinyin) |
| `packages/core/src/sources/webcamSource.ts` | `avfoundation` (darwin) / `dshow` (win32) / `v4l2` (linux) + the device naming convention            |
| `packages/core/src/tools/health.ts`         | where to look for ffmpeg (Homebrew paths included) and which TTS to expect                           |

The browser layer is **not** platform-specific: it is the same code on every OS,
which is why the voice path is separate. The browser's own voices are the
portable one — Windows and ChromeOS ship good ones, which is a genuine
advantage of D24 for the accessibility case.

## 7. What a port implements

| Target                                  | Frame source                                                                              | Speech                                 | Host UI                                | Status                                                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| macOS / Linux terminal                  | `webcamSource` (ffmpeg)                                                                   | `say` / `espeak-ng`                    | CLI + ANSI                             | shipped                                                                                                                |
| Windows terminal                        | `webcamSource` (dshow)                                                                    | PowerShell / SAPI                      | CLI + ANSI                             | shipped (by construction)                                                                                              |
| Browser (any OS, incl. mobile browsers) | the **server's** source; the browser shows thumbnails                                     | `SpeechSynthesis`                      | React HUD                              | shipped                                                                                                                |
| iOS / Android                           | `AVCaptureSession` / `CameraX` → a `FrameSource`                                          | `AVSpeechSynthesizer` / `TextToSpeech` | SwiftUI / Compose over the same events | needs `FrameSource` + `SpeechEngine` implementations; the engine, prompts, dedup and hazard logic are reused unchanged |
| smart glasses / embedded                | the device camera through a `FrameSource` over `FfmpegStreamSource` (or a native grabber) | any `SpeechEngine`                     | minimal HUD or audio only              | needs a source implementation; the engine is unchanged                                                                 |
| cloud / multi-user                      | any source                                                                                | any engine                             | web host behind a real login           | needs auth + one session per user (M6)                                                                                 |

A port does **not** need to change `engine.ts`, `prompts.ts`, `dedup.ts`, the
hazard priority, or the voice policy. If a port _does_ need to change one of
those, that is a design smell worth arguing about first (D15).

## 8. Deliberately absent

No automated browser testing (Playwright is adopted when there is a deployed
target to test — see `DESIGN-DECISIONS.md` D29), no user accounts or rate
limiting, no database, no frame persistence beyond an opt-in folder, no
HTTPS/HTTP2, no model fine-tuning, no screen-reader pass on the HUD. CI exists
(`.github/workflows/ci.yml` quality matrix + `standards.yml`).

The web app has **no authentication** on purpose (PoC). The mitigation is that
`next dev`/`next start` bind to `127.0.0.1` and the server never speaks
outbound beyond the configured Ollama URL. Do not expose it to a network until
authentication and a per-user session exist.

---

Prev: [REQUIREMENTS.md](./REQUIREMENTS.md) · Next:
[DESIGN-DECISIONS.md](./DESIGN-DECISIONS.md) · Up:
[AGENTS.md](../AGENTS.md)
