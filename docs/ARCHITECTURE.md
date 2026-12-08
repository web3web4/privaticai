# ARCHITECTURE

How the monorepo is built. Read [REQUIREMENTS.md](./REQUIREMENTS.md) for _why_
these pieces exist and [DESIGN-DECISIONS.md](./DESIGN-DECISIONS.md) for the
reasoning inside them, including the traps discovered the hard way.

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
    E -->|events| X[description / silent / error /<br/>analysis / vision-unsupported]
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
    CH[history.ts → --record]
    CS[settings.ts → stored setup]
  end

  subgraph WEB["apps/web (browser host)"]
    WS[server/session.ts<br/>WebSession: N tabs → 1 engine]
    HTTP[server/http.ts<br/>DTOs + command validation]
    RT[app/api/*<br/>SSE + REST]
    SB[components/speech.ts<br/>Web Speech API]
    UI[React HUD]
  end

  subgraph HIST["packages/history (the record, 0 runtime deps)"]
    FD[forwarder.ts<br/>never breaks the engine]
    RG[recorder.ts<br/>node:sqlite append + rotate]
  end

  subgraph SETG["packages/settings (the setup, 0 runtime deps)"]
    SET[store.ts<br/>one row per setting]
  end

  DB[(~/.privatic/history.db<br/>text + input + picture)]
  SDB[(~/.privatic/settings.db<br/>source · model · language · speech · record)]

  X --> CI & WS
  X -.analysis.-> FD
  CH & WS -.-> FD
  FD --> RG --> DB
  DB -.read.-> RT
  CS & WS -.-> SET --> SDB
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
dependency arrows all point inward: `apps/web → @web3web4/privatic-core`,
`packages/cli → @web3web4/privatic-core`, and both hosts toward
`@web3web4/privatic-history` and `@web3web4/privatic-settings`; nothing points
back out. `packages/history` consumes the `AnalysisRecord` the engine emits, and
core does not know a record
is being kept.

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

Line counts measured on 2026-12-07 across the four `src` trees: 10427 lines in 72
files — 10301 lines of TypeScript/TSX in 71 files, plus `apps/web/src/app/globals.css`
(126 lines). Each per-tree heading is the sum of its rows. There is one row per file
except `layout.tsx` and `page.tsx`, which share one row. Test code is a further 6424
lines in 22 files and is listed per suite in `VERIFICATION.md` §1.

### `packages/core` — the engine (4132 lines)

| File                                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/index.ts`                      | 139   | Public surface. Subpath exports also expose `/modes` and `/types` so a host can read the mode table without importing the engine                                                                                                                                                                                                                                                                                                            |
| `packages/core/src/types.ts`                      | 186   | `Frame`, `FrameSource`, `AssistMode`, `Priority`, `Description`, `SpokenLanguage`, `TashkeelEngine`, `AnalysisOutcome`, `AnalysisRecord`                                                                                                                                                                                                                                                                                                    |
| `packages/core/src/logger.ts`                     | 103   | `Logger` interface, level gate, `setLogSink()`/`getLogger()`. No console assumption, no colour                                                                                                                                                                                                                                                                                                                                              |
| `packages/core/src/errors.ts`                     | 17    | `explainError()`: unwraps undici's `.cause` so a `fetch failed` names the real reason. Use it for every fetch error path                                                                                                                                                                                                                                                                                                                    |
| `packages/core/src/events.ts`                     | 28    | `waitFor(ready, timeoutMs, pollMs)` — the one "poll until a condition" helper every `FrameSource` uses                                                                                                                                                                                                                                                                                                                                      |
| `packages/core/src/pipeline/engine.ts`            | 527   | Behavioural core: analysis loop, hazard interleaving, back-off, silence accounting, `frameSink`, `analysis` event. `describeNow(mode?)` is a one-shot override; `setMode()` is sticky (D26). De-duplication is delegated to `dedup.ts`                                                                                                                                                                                                      |
| `packages/core/src/pipeline/dedup.ts`             | 195   | `Deduper(windowMs, minGapMs)`: the two-layer repeat detector (D6) — exact `nearKey()` bag-of-words plus fuzzy `contentWords()`/`sharesMostly()`. Both keys are Unicode and ignore diacritics. Pure, self-contained, testable without a model                                                                                                                                                                                                |
| `packages/core/src/vision/prompts.ts`             | 589   | `SYSTEM` rules, `LANG_RULES` and the `MODES` table — **the single source of per-mode metadata** (`key`, `hint`, `prompt`, `system`, `canBeSilent`, `priority`). `MODE_ORDER`/`MODE_BY_KEY` are derived, so CLI help, the web mode bar, and every keyboard/cycle follow one edit. Also `resolvePrompt()`, `systemPrompt()`, `isAssistMode()`, `isBareNone()`, `isNone()`, `normalize()` — which keeps Arabic vowel marks in the output (D33) |
| `packages/core/src/vision/ollama.ts`              | 331   | `describe()` with deadline + thinking reserve, `ping()`, `listModels()`, `modelSupportsVision()`, `ReasoningOverflowError`, `isTimeoutError()`, latency type                                                                                                                                                                                                                                                                                |
| `packages/core/src/vision/tashkeel.ts`            | 134   | The Arabic vowelling step: `addTashkeel(caption, vision, model, timeoutMs, engine)` asks the chosen engine (`ichkil` or `llm`), then the other, then keeps the unmarked caption. `TASHKEEL_ENGINE` is the default; re-exports the guards (D35, D37)                                                                                                                                                                                         |
| `packages/core/src/vision/ichkilTashkeel.ts`      | 236   | The local voweller: an opt-in `ichkil` peer dependency. `warmTashkeelEngine()` is the only path to a session, `localTashkeelStatus()` answers without importing the package, `vowelLocally()` races 1.5 s and returns `null` for anything but the same sentence (D37)                                                                                                                                                                       |
| `packages/core/src/vision/tashkeelGuards.ts`      | 148   | The fidelity rules, pure: `markCount()`, `canonical()`, `vowelWords()`, `isFaithful()`, `wordNeedsTashkeel()`/`needsTashkeel()` — a pass may add marks and never change a word                                                                                                                                                                                                                                                              |
| `packages/core/src/audio/languages.ts`            | 196   | `LANGUAGE_TABLE` (en/de/ar/tr), `defaultLanguage()`, `languageForLangTag()`/`languageForVoice()`, `selectableLanguages()` — what the build can answer in vs. what this machine can actually speak                                                                                                                                                                                                                                           |
| `packages/core/src/audio/speech.ts`               | 332   | Per-OS TTS engines, FIFO queue, `high`-priority interruption, mute, voice/rate, `resolveVoice()`, `describeSpeaker()`                                                                                                                                                                                                                                                                                                                       |
| `packages/core/src/sources/webcamSource.ts`       | 125   | Native grabber with auto device probing (D9). **Exports the OS capture-format table**                                                                                                                                                                                                                                                                                                                                                       |
| `packages/core/src/sources/ffmpegStreamSource.ts` | 191   | Reusable ffmpeg-stream → JPEG multipart reader: transport retries, stream watchdog, log redaction. The base class `webcamSource` extends, and the extension point for any future stream-shaped device                                                                                                                                                                                                                                       |
| `packages/core/src/sources/fileSource.ts`         | 96    | Replay a folder of jpg/png/webp — offline testing, demos, CI                                                                                                                                                                                                                                                                                                                                                                                |
| `packages/core/src/sources/demoSource.ts`         | 212   | Synthetic scenes with moving text so dedup and latency are visible with zero hardware. `intervalSec` option                                                                                                                                                                                                                                                                                                                                 |
| `packages/core/src/sources/imageUtil.ts`          | 76    | `decodeJpeg()` and `encodeWebp()` via sharp — **the only sharp call sites**                                                                                                                                                                                                                                                                                                                                                                 |
| `packages/core/src/sources/jpegParser.ts`         | 47    | Minimal baseline-JPEG SOF dimension reader                                                                                                                                                                                                                                                                                                                                                                                                  |
| `packages/core/src/sources/ffmpeg.ts`             | 220   | ffmpeg discovery, camera probing, command builders, `killChild()` (D10), `listVideoDevices()`                                                                                                                                                                                                                                                                                                                                               |
| `packages/core/src/tools/health.ts`               | 322   | `checkEnvironment()` → `HealthReport`. Structured, not printed, so both hosts render it (D20)                                                                                                                                                                                                                                                                                                                                               |

### `packages/cli` — terminal host (2058 lines)

| File                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/cli/src/main.ts`        | 359   | Composition root: build source + vision + engine + speech + HUD + keyboard + history recorder, exit codes, shutdown summary. No policy of its own                                                                                                                                                                                                                                |
| `packages/cli/src/config.ts`      | 901   | Declarative `FLAGS` table + `HELP_SECTIONS`; `helpText()` and the `--mode` choices are **generated** from them (D17). Unknown flag throws (exit 2); argv numbers are range-checked; env values are Zod-parsed with `.catch()` to the documented default (D29, D31). The `explicit` set records what the user typed so auto-tuning never overrides it. Strips stray `--` for pnpm |
| `packages/cli/src/logger.ts`      | 46    | `Logger` → stderr, colour from `terminal.ts`                                                                                                                                                                                                                                                                                                                                     |
| `packages/cli/src/terminal.ts`    | 61    | **Single source of terminal capability.** `colorsEnabled()` (TTY and not `NO_COLOR`), `paint()`, `createAnsi()`                                                                                                                                                                                                                                                                  |
| `packages/cli/src/doctor.ts`      | 65    | Renders `HealthReport` with ANSI ✓/!/✗ and exit code                                                                                                                                                                                                                                                                                                                             |
| `packages/cli/src/ui/hud.ts`      | 130   | Panels drawn below a raw-mode terminal; every write ends with the live key hint                                                                                                                                                                                                                                                                                                  |
| `packages/cli/src/ui/keyboard.ts` | 50    | Raw-mode key bindings; restores the terminal on **every** exit path                                                                                                                                                                                                                                                                                                              |
| `packages/cli/src/language.ts`    | 31    | Resolve the language to speak: `--language`, else the machine's own when a voice speaks it                                                                                                                                                                                                                                                                                       |
| `packages/cli/src/frames.ts`      | 20    | `FrameSink` that archives JPEGs to `--save-frames`                                                                                                                                                                                                                                                                                                                               |
| `packages/cli/src/history.ts`     | 87    | Record wiring: path, open, `--history-list`, `--history-clear`                                                                                                                                                                                                                                                                                                                   |
| `packages/cli/src/settings.ts`    | 307   | Stored-setup wiring: `--settings-clear`, and `withStoredSettings()` which overlays the settings file onto the parsed flags (**flag > stored > env**), dropping a stored value this CLI cannot honour and printing one note per change                                                                                                                                            |

### `packages/settings` — the setup (419 lines)

| File                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/settings/src/index.ts`  | 17    | Public surface: the store and the key table                                                                                                                                                                                                                                                                                                                               |
| `packages/settings/src/store.ts`  | 391   | `openSettings()` → `SettingsStore` on `node:sqlite`, one row per setting. `SETTINGS_KEYS` is the whole vocabulary; each key carries its own parser and bounds, so a row the file should not contain never reaches a host. Unknown keys are skipped, a bad value is reported, never guessed. `PRIVATIC_SETTINGS=0` / `PRIVATIC_SETTINGS_DB=off` disables the file entirely |
| `packages/settings/src/limits.ts` | 11    | Bounds shared with the browser (`HISTORY_LIMIT_MAX`); no `node:sqlite` import, so the settings form can bundle it                                                                                                                                                                                                                                                         |

### `packages/history` — the record (465 lines)

| File                                | Lines | Responsibility                                                                                                                                                                                                                                                         |
| ----------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/history/src/index.ts`     | 13    | Public surface: the recorder and the forwarder                                                                                                                                                                                                                         |
| `packages/history/src/recorder.ts`  | 400   | `openHistory()` → `HistoryStore` on `node:sqlite`. Verbatim prompt, original JPEG, and a small WebP display copy; `record()` queues writes so the loop never waits on the disk; `list()`/`get()`/`image()` are read-only; the table rotates to the newest N rows (D32) |
| `packages/history/src/forwarder.ts` | 52    | `forwardAnalyses(store, onWarn)` — turns the `analysis` event into rows, survives a dead store with one warning instead of spamming                                                                                                                                    |

### `apps/web` — browser host (5542 lines)

| File                                               | Lines   | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/server/session.ts`                   | 1297    | `WebSession`: one engine + rolling caption/frame/log history, fan-out to N subscribers, per-subscriber throttling, `state()` snapshot, health cache, the opt-in analysis record, `close()`. It also owns the live configuration: it builds the engine from a `LiveConfig`, reopens the frame source, swaps the model, or opens and closes the record while running (D33), and writes every change to the settings file. At startup the stored rows are applied over the environment. Cached on `globalThis` (D21) |
| `apps/web/src/server/http.ts`                      | 353     | Engine objects → wire DTOs, `json()`/`errorJson()`, Zod `commandSchemas` + `historyQuerySchema` (the only place client input is checked), `validateCommand` / `applyCommand`                                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/server/settings.ts`                  | 202     | Zod-validated `PRIVATIC_*` / `OLLAMA_*` env parsing → `WebSettings`. Defaults to `demo` + silent (D22). The env is the first-run default: the stored settings file outranks it at startup                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/server/health.ts`                    | 92      | Cached `checkEnvironment()` → `HealthDto`, plus the `speakDefault` note (D22)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/server/shutdown.ts`                  | 43      | `installShutdown()`: SIGINT/SIGTERM → release the camera, force-exit after 3 s (D25)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/instrumentation.ts`                  | 16      | Next.js `register()` hook — the only reliable server startup point                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/shared/protocol.ts`                  | 313     | `StateDto`, `ServerEvent`, `ClientCommand`, `SourcesDto`, `SOURCE_PENDING`, `WEB_SOURCE_KINDS` — the **only** contract between the two halves; type-only import of core                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/app/api/events/route.ts`             | 66      | SSE stream: initial `state`, then live events, 15 s heartbeat (D23)                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/app/api/command/route.ts`            | 30      | `POST` → `validateCommand()` (Zod `commandSchemas`) → session action                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/app/api/state/route.ts`              | 16      | Full state snapshot for the initial render                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/app/api/health/route.ts`             | 21      | `?refresh=1` bypasses the cache                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/app/api/frame.jpg/route.ts`          | 27      | Latest thumbnail as `image/webp`, long private cache                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/app/api/history/route.ts`            | 38      | GET `/api/history` page: id, time, mode, outcome, text, latency and the stored-row count; filters `mode` / `outcome` / `before` / `limit`                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/app/api/history/[id]/route.ts`       | 28      | one stored analysis, including the verbatim `system` + `prompt` that produced it                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/web/src/app/api/history/[id]/image/route.ts` | 35      | the stored picture as `image/webp`, long private cache; 204 when there is none                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/app/history/page.tsx`                | 22      | the record page: filterable list, older navigation, detail view                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/app/layout.tsx` / `page.tsx`         | 28 / 15 | Shell + metadata (no analytics, no fonts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/hud.tsx`                  | 102     | Composition; subscribes to the hook once, passes props down                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/use-hud.ts`               | 464     | The only component that talks to the server: EventSource, reconnect, commands, speech, thumbnail fetching, keyboard shortcuts                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/components/labels.ts`                | 90      | Source/model display names, `SHORT_NAMES`, and the record time labels (`entryTime`, `spokenTime`). No engine import, so it is usable during SSR and testable without a DOM                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/speech.ts`                | 170     | `SpeechSynthesis` wrapper: latest-caption-only queue, persisted toggle, user-gesture rule (D24)                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/components/caption-card.tsx`         | 61      | The sentence itself — the point of the app                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/mode-bar.tsx`             | 41      | Mode buttons, rendered from the server's mode list                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/components/controls.tsx`             | 171     | Start/pause, describe now, voice, question box                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/components/stats-strip.tsx`          | 76      | Live counters and latencies; the reason the browser knows it is falling behind                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/components/frame-view.tsx`           | 83      | Thumbnail + an honest "what is happening right now" line                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `apps/web/src/components/health-panel.tsx`         | 88      | `HealthReport` rendering                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `apps/web/src/components/history-api.ts`           | 85      | typed `fetch` of the three history endpoints; no component calls `fetch` itself                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/components/use-history.ts`           | 114     | `useRecentHistory()` for the panel, `useHistoryBrowser()` for the paged list; both follow `stats.stored`                                                                                                                                                                                                                                                                                                                                                                                                          |
| `apps/web/src/components/history-panel.tsx`        | 141     | the collapsed **Record** panel under the HUD: last picture + the newest rows                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/history-browser.tsx`      | 227     | the `/history` list and detail: thumbnails, filters, the exact prompt that was sent                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/app/api/sources/route.ts`            | 23      | GET `SourcesDto`: live runtime values, the camera list and the model list, in one response                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/app/settings/page.tsx`               | 23      | the `/settings` route: header, nav, the client form                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/components/settings-form.tsx`        | 725     | the configuration form: every setting the system has — source and device, mode, question, interval, hazard check, model, Ollama address, answer language, vowelling, speech, dedup, record; posts commands and shows the server's answer or its reason. Each change is stored, so it is also the setup page                                                                                                                                                                                                       |
| `apps/web/src/components/sources-api.ts`           | 31      | typed `fetch` of `/api/sources`; no component calls `fetch` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/components/use-sources.ts`           | 52      | `useSources()`: load, apply a command, adopt the server's response                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/components/nav.tsx`                  | 42      | the three-page nav; `aria-current` marks the page you are on                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/page-header.tsx`          | 17      | shared title row for `/settings` and `/history`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/app/globals.css`                     | 126     | Tailwind v4 entry: `@theme` design tokens (colours, radius, `hud:` breakpoint, fonts) + `@layer base` accessibility rules. Component styling is utility classes in the TSX (D29)                                                                                                                                                                                                                                                                                                                                  |

## 4. The browser protocol

`apps/web/src/shared/protocol.ts` is the entire boundary. The browser never
sees a `Frame`, a `Logger`, or an engine object — only DTOs.

```text
GET  /api/state     → StateDto                    (initial render)
GET  /api/events    → SSE: ServerEvent            (stream)
GET  /api/frame.jpg → image/webp                  (thumbnail; 204 before the first frame)
GET  /api/health    → HealthDto                   (cached; ?refresh=1)
GET  /api/sources   → SourcesDto                  (live values + devices + models + record path)
POST /api/command   → { ok: true }                (ClientCommand)

GET  /api/history                 → HistoryPageDto  (list + filters + stored count)
GET  /api/history/{id}             → HistoryEntryDto + { system, prompt }
GET  /api/history/{id}/image       → image/webp      (204 when the row has no picture)
```

`ServerEvent` is a tagged union: `state | mode | language | caption | silent | stats | frame | log | health`.

`ClientCommand` covers everything the CLI exposes as a flag or a key:

```ts
type ClientCommand =
  | { type: 'mode'; mode: AssistMode; question?: string }
  | { type: 'describe'; mode?: AssistMode }
  | { type: 'question'; question: string }
  | { type: 'language'; language: SpokenLanguage }
  | { type: 'run'; run: boolean }
  | { type: 'health' }
  | { type: 'source'; kind: WebSourceKind; device?: string }
  | { type: 'interval'; intervalSec: number }
  | { type: 'model'; model: string }
  | { type: 'tashkeelModel'; model: string }
  | { type: 'tashkeelEngine'; engine: 'ichkil' | 'llm' }
  | { type: 'tashkeel'; on: boolean }
  | { type: 'speak'; on: boolean }
  | { type: 'ollama'; url: string; authorization?: string }
  | { type: 'hazard'; every: number }
  | { type: 'dedup'; on: boolean }
  | { type: 'record'; on: boolean }
  | { type: 'historyLimit'; rows: number }
  | { type: 'clearRecord' }
  | { type: 'resetSettings' };
```

The commands after `health` are the ones the CLI sets with a flag before
startup. Here they change the running engine in place (§5), so trying something
never means restarting the demo. `GET /api/sources` answers both halves the
settings page needs in one request — the cameras and models the machine can
offer, and what the engine is using right now. Every one of them is written to
the settings file, which is why the page doubles as the setup page; the stored
rows are what the next start begins from, in either host. `authorization` is the
one exception: a secret is never stored. `clearRecord` erases the record,
`resetSettings` erases the settings — they are deliberately two buttons.

The three history endpoints are **not** part of `ServerEvent` and the browser
does not subscribe to them. The panel is collapsed, so pulling it on demand is
cheaper than pushing it: `stats.stored` already rides every event, and the panel
reloads the list when that number changes. Each endpoint answers `404` with an
explanation when recording is off. `ServerEvent` gains no `history` event, so
the record stays invisible to a tab that is not looking at it.

Two rules learned the hard way:

- **Every event carries live `stats`.** `state.settings.*` is _configuration
  captured at startup_; `stats.*` is the live truth, and `stats.runtime` (a
  `RuntimeDto`) holds the values the user can change while the app runs: source
  kind, device, interval, model, Ollama URL, hazard frequency, dedup, recording.
  Any UI value that can change during a run must be read from `stats`, never
  from `settings` — otherwise it shows the startup value forever.
- **`{ type: 'frame', seq }` exists separately from `caption`.** The engine
  de-duplicates descriptions, but the picture keeps changing; without this
  event the thumbnail freezes whenever the model repeats itself.

## 5. One browser tab, one camera: the singleton session

Node's module cache does not survive Next.js dev reloads, and a second `Engine`
means a second `ffmpeg` holding the camera. `getSession()` therefore caches on
`globalThis.__privaticSession`, and `WebSession` is deliberately
permissive: `ensure()` starts lazily on the first _command_ (never on boot, and
not merely because a tab opened the event stream — a page load alone leaves the
camera free), `close()` releases the camera without discarding the session's descriptions
(and it flushes and closes the record store, so nothing in flight is lost), and
a later subscriber simply `ensure()`s again.

The same object also owns every live change. One `LiveConfig` is the truth for
source, device, model, Ollama URL, interval, hazard frequency, dedup and
recording; a command updates it and then repairs the engine in place —
`setSource()` reopens only the frame source and keeps the frames already
analysed, `updateVision()` rebuilds the Ollama client, and the record opens or
closes without touching the loop. If a new source cannot start, the previous one
is reopened, so a failed switch never leaves a running session without frames. The web build log prints an `Instrumentation:` block listing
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
limiting, no cloud storage, no automatic frame persistence (the SQLite record is
opt-in, and it keeps the newest N rows rather than everything forever), no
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
