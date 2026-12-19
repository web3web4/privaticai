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
    E -->|events| X[description / silent / discarded / error /<br/>analysis / vision-unsupported]
    L[Logger<br/>setLogSink] -.-> E & Sources
    H[checkEnvironment<br/>HealthReport]
    SP[Speech<br/>FIFO queue + high-priority interrupt]
    TH[encodeWebp<br/>sharp]
    CV[Conversation<br/>one said sentence → two spoken ones]
    TR[OllamaTranscriber<br/>/v1/audio/transcriptions]
    TS[tashkeel<br/>the vowelling model in force]
    CV --> TR
    CV -.on request.-> TS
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
    MIC[components/use-talk.ts<br/>getUserMedia → POST /api/talk]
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

  DB[(~/.privatic/history.db<br/>one analysed frame per row<br/>one exchange per row)]
  SDB[(~/.privatic/settings.db<br/>source · model · language · speech · record · pair)]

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
  MIC -->|audio or text| RT
  RT -->|one turn| CV
  TR -->|audio| O2[(Ollama<br/>/v1/audio/transcriptions)]
  CV -->|turn event| WS
  WS -.recordTurn.-> RG
  WS -.->|the pair, the two models| SET
```

One sentence per analysed frame. The engine never queues frames: it always
analyses the **newest** available frame, so a slow model produces fewer
sentences rather than a growing backlog of stale ones (D1).

A conversation is the other path through the same process: it starts from a
microphone instead of a camera, it is one exchange per press rather than one
sentence per frame, and its answer is two sentences — the one that was said and
the one it came back as. Nothing about a frame is involved, which is why
`Conversation` sits beside `Engine` and shares only the model clients, the
vowelling pass and the record (D42).

Neither host is imported by the other, and neither is imported by core. The
dependency arrows all point inward: `apps/web → @web3web4/privatic-core`,
`packages/cli → @web3web4/privatic-core`, and both hosts toward
`@web3web4/privatic-history` and `@web3web4/privatic-settings`; nothing points
back out. `packages/history` consumes the `AnalysisRecord` the engine emits, and
core does not know a record
is being kept.

## 2. The portability contracts

Everything device-specific hides behind a handful of tiny interfaces. They live
in `packages/core/src/types.ts` (287 lines) plus `logger.ts`, and are the seam a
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

| Contract                                                    | Where                         | Who implements it                                                                                                                        |
| ----------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Logger` — `logging/log(level, ns, ...args)`                | `core/src/logger.ts`          | CLI writes ANSI to stderr; web buffers and relays as `log` events; default is `console`                                                  |
| `FrameSink` — `(frame: Frame) => void \| Promise<void>`     | `core/src/pipeline/engine.ts` | CLI archives JPEGs to `--save-frames`; web publishes a WebP thumbnail                                                                    |
| `SpeechEngine` — `{ id, label, voices, speak(text, opts) }` | `core/src/audio/speech.ts`    | per-OS factories (`say` / `PowerShell` / `espeak-ng`). The browser deliberately does **not** implement it — see D24                      |
| a 16 kHz mono WAV — `TurnInput.audio`                       | `core/src/audio/pcm.ts`       | the browser hands its recording to `decodeToWav16kMono()`; a port whose recorder already produces that shape hands over the bytes itself |

The engine's own output is six events, which is also the whole surface a host
subscribes to:

```ts
engine.on('description', (d: Description) => …);      // a sentence, fit to speak
engine.on('silent', (info: SilentInfo) => …);         // understood, nothing to say
engine.on('discarded', (info: DiscardedInfo) => …);   // an answer refused for its script — never speech
engine.on('error', (err, frameSeq) => …);             // a frame failed
engine.on('vision-unsupported', (model) => …);        // actionable model advice
engine.on('analysis', (r: AnalysisRecord) => …);      // every analysis, for the record
```

A conversation is the same shape on its own four, because a press answers a
person and not a frame:

```ts
conversation.on('turn', (t: ConversationTurn) => …);   // one exchange: what was said, what came back
conversation.on('silent', (info: SilentTurn) => …);    // a press that heard no words
conversation.on('error', (err, ctx: TurnFailure) => …); // a model call failed
conversation.on('status', (message: string) => …);     // a line for the status log
```

`EngineOptions` (`core/src/pipeline/engine.ts:32-53`) carries only policy — mode,
interval, question, hazard frequency, dedup window, minimum speech gap, frame
sink. Model URL, model name, width, and the vision client itself are **host
constructor arguments**, not engine options, so a host with different vision
defaults never has to touch core.

## 3. Module map

Line counts measured on 2026-12-11 across the six `src` trees: 23812 lines in 128
files — 23400 lines of TypeScript/TSX in 127 files, plus `apps/web/src/app/globals.css`
(412 lines). Each per-tree heading is the sum of its rows. There is one row per file.
Test code is a further 15071 lines in 50 files and is listed per suite in
`VERIFICATION.md` §1.

### `packages/core` — the engine (6089 lines)

| File                                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/index.ts`                      | 204   | Public surface: the engine, the sources, the model and vowelling clients, the transcriber, `Conversation`, the prompt table, dedup, the language and voice tables, `checkEnvironment()`, `listVideoDevices()`                                                                                                                                                                                                                                  |
| `packages/core/src/types.ts`                      | 287   | `Frame`, `FrameSource`, `AssistMode`, `Priority`, `Description`, `SpokenLanguage`, `TashkeelEngine`, `AnalysisOutcome`, `AnalysisRecord`, `ConversationTurn`, `TurnOutcome` — everything that crosses the core ↔ host boundary                                                                                                                                                                                                                 |
| `packages/core/src/logger.ts`                     | 103   | `Logger` interface, level gate, `setLogSink()`/`getLogger()`. No console assumption, no colour                                                                                                                                                                                                                                                                                                                                                 |
| `packages/core/src/errors.ts`                     | 29    | `explainError()`: unwraps undici's `.cause` so a `fetch failed` names the real reason. Use it for every fetch error path                                                                                                                                                                                                                                                                                                                       |
| `packages/core/src/events.ts`                     | 28    | `waitFor(ready, timeoutMs, pollMs)` — the one "poll until a condition" helper every `FrameSource` uses                                                                                                                                                                                                                                                                                                                                         |
| `packages/core/src/pipeline/engine.ts`            | 633   | Behavioural core: analysis loop, hazard interleaving, back-off, silence accounting, `frameSink`, `analysis` event. `describeNow(mode?)` is a one-shot override; `setMode()` is sticky (D26). De-duplication is delegated to `dedup.ts`                                                                                                                                                                                                         |
| `packages/core/src/pipeline/dedup.ts`             | 195   | `Deduper(windowMs, minGapMs)`: the two-layer repeat detector (D6) — exact `nearKey()` bag-of-words plus fuzzy `contentWords()`/`sharesMostly()`. Both keys are Unicode and ignore diacritics. Pure, self-contained, testable without a model                                                                                                                                                                                                   |
| `packages/core/src/vision/prompts.ts`             | 724   | `SYSTEM` rules, `LANG_RULES` and the `MODES` table — **the single source of per-mode metadata** (`key`, `hint`, `prompt`, `system`, `canBeSilent`, `priority`). `MODE_ORDER`/`MODE_BY_KEY` are derived, so CLI help, the web mode picker, and every keyboard/cycle follow one edit. Also `resolvePrompt()`, `systemPrompt()`, `isAssistMode()`, `isBareNone()`, `isNone()`, `normalize()` — which keeps Arabic vowel marks in the output (D33) |
| `packages/core/src/vision/ollama.ts`              | 391   | `describe()` with deadline + thinking reserve, `ping()`, `listModels()`, `modelSupportsVision()`, `ReasoningOverflowError`, `isTimeoutError()`, latency type                                                                                                                                                                                                                                                                                   |
| `packages/core/src/vision/tashkeel.ts`            | 134   | The Arabic vowelling step: `addTashkeel(caption, vision, model, timeoutMs, engine)` asks the chosen engine (`ichkil` or `llm`), then the other, then keeps the unmarked caption. `TASHKEEL_ENGINE` is the default; re-exports the guards (D35, D37)                                                                                                                                                                                            |
| `packages/core/src/vision/ichkilTashkeel.ts`      | 236   | The local voweller: an opt-in `ichkil` peer dependency. `warmTashkeelEngine()` is the only path to a session, `localTashkeelStatus()` answers without importing the package, `vowelLocally()` races 1.5 s and returns `null` for anything but the same sentence (D37)                                                                                                                                                                          |
| `packages/core/src/vision/tashkeelGuards.ts`      | 148   | The fidelity rules, pure: `markCount()`, `canonical()`, `vowelWords()`, `isFaithful()`, `wordNeedsTashkeel()`/`needsTashkeel()` — a pass may add marks and never change a word                                                                                                                                                                                                                                                                 |
| `packages/core/src/llm/endpoint.ts`               | 119   | The rules every Ollama call shares: `authHeaders()`, `redactEndpoint()` (host and port, never URL userinfo), `redactSecrets()`, `httpError()`, `isUnreachable()`, `tokenMayTravelTo()` (a token never leaves a private network for a public host), `isReasoningModel()`                                                                                                                                                                        |
| `packages/core/src/llm/transcribe.ts`             | 139   | `OllamaTranscriber.transcribe(wav)` → `POST /v1/audio/transcriptions` (OpenAI-compatible; the Ollama-native route answers 404). `TranscribeError` with `audio-unsupported` for a model that cannot take audio, `PREFERRED_SPEECH_MODEL`                                                                                                                                                                                                        |
| `packages/core/src/conversation/index.ts`         | 324   | `Conversation`: one said sentence → `turn` / `silent` / `error` / `status` events. Reads audio, picks the language, asks for the answer, vows it when the answer is Arabic. Emits only: no microphone, no speech, no file. `busy` refuses a second press, `lastTurn` serves a tab that opens mid-conversation                                                                                                                                  |
| `packages/core/src/conversation/language.ts`      | 90    | `detectLanguage()`: script settles a pair written differently, one one-word model call settles the rest, and an answer outside the pair is not accepted                                                                                                                                                                                                                                                                                        |
| `packages/core/src/conversation/translate.ts`     | 187   | `translate()` + `checkTranslation()`: the prompt, the label-prefix strip, and the refusals — unchanged input, an apology, the wrong script, a sentence too long to speak                                                                                                                                                                                                                                                                       |
| `packages/core/src/audio/languages.ts`            | 202   | `LANGUAGE_TABLE` (en/de/ar/tr), `defaultLanguage()`, `languageForLangTag()`/`languageForVoice()`, `selectableLanguages()` — what the build can answer in vs. what this machine can actually speak                                                                                                                                                                                                                                              |
| `packages/core/src/audio/speech.ts`               | 410   | Per-OS TTS engines, FIFO queue, `high`-priority interruption, mute, voice/rate, `resolveVoice()`, `describeSpeaker()`                                                                                                                                                                                                                                                                                                                          |
| `packages/core/src/audio/pcm.ts`                  | 145   | A browser recording → the 16 kHz mono WAV a speech model reads: `decodeToWav16kMono()` (one `ffmpeg` decode, no child process when the browser already complied), `toWav16kMono()`, `speechDurationSeconds()`, `AudioFormatError` for too short / too long / unreadable                                                                                                                                                                        |
| `packages/core/src/sources/webcamSource.ts`       | 125   | Native grabber with auto device probing (D9). **Exports the OS capture-format table**                                                                                                                                                                                                                                                                                                                                                          |
| `packages/core/src/sources/ffmpegStreamSource.ts` | 191   | Reusable ffmpeg-stream → JPEG multipart reader: transport retries, stream watchdog, log redaction. The base class `webcamSource` extends, and the extension point for any future stream-shaped device                                                                                                                                                                                                                                          |
| `packages/core/src/sources/fileSource.ts`         | 96    | Replay a folder of jpg/png/webp — offline testing, demos, CI                                                                                                                                                                                                                                                                                                                                                                                   |
| `packages/core/src/sources/demoSource.ts`         | 212   | Synthetic scenes with moving text so dedup and latency are visible with zero hardware. `intervalSec` option                                                                                                                                                                                                                                                                                                                                    |
| `packages/core/src/sources/imageUtil.ts`          | 76    | `decodeJpeg()` and `encodeWebp()` via sharp — **the only sharp call sites**                                                                                                                                                                                                                                                                                                                                                                    |
| `packages/core/src/sources/jpegParser.ts`         | 47    | Minimal baseline-JPEG SOF dimension reader                                                                                                                                                                                                                                                                                                                                                                                                     |
| `packages/core/src/sources/ffmpeg.ts`             | 220   | ffmpeg discovery, camera probing, command builders, `killChild()` (D10), `listVideoDevices()`                                                                                                                                                                                                                                                                                                                                                  |
| `packages/core/src/tools/health.ts`               | 394   | `checkEnvironment()` → `HealthReport`. Structured, not printed, so both hosts render it (D20). Checks the vision model, the vowelling model and, when a caller names one, the speech model: a model that cannot take audio is said so, with the ones on that server that can                                                                                                                                                                   |

### `packages/cli` — terminal host (3033 lines)

| File                                | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/cli/src/main.ts`          | 413   | Composition root: build source + vision + engine + speech + HUD + keyboard + history recorder, exit codes, shutdown summary. No policy of its own                                                                                                                                                                                                                                |
| `packages/cli/src/config.ts`        | 1028  | Declarative `FLAGS` table + `HELP_SECTIONS`; `helpText()` and the `--mode` choices are **generated** from them (D17). Unknown flag throws (exit 2); argv numbers are range-checked; env values are Zod-parsed with `.catch()` to the documented default (D29, D31). The `explicit` set records what the user typed so auto-tuning never overrides it. Strips stray `--` for pnpm |
| `packages/cli/src/logger.ts`        | 46    | `Logger` → stderr, colour from `terminal.ts`                                                                                                                                                                                                                                                                                                                                     |
| `packages/cli/src/terminal.ts`      | 61    | **Single source of terminal capability.** `colorsEnabled()` (TTY and not `NO_COLOR`), `paint()`, `createAnsi()`                                                                                                                                                                                                                                                                  |
| `packages/cli/src/doctor.ts`        | 67    | Renders `HealthReport` with ANSI ✓/!/✗ and exit code                                                                                                                                                                                                                                                                                                                             |
| `packages/cli/src/ui/hud.ts`        | 158   | Panels drawn below a raw-mode terminal; every write ends with the live key hint                                                                                                                                                                                                                                                                                                  |
| `packages/cli/src/ui/keyboard.ts`   | 98    | Raw-mode key bindings; one stdin reader, so a byte the local keys do not claim is offered to the remote layer first; restores the terminal on **every** exit path                                                                                                                                                                                                                |
| `packages/cli/src/language.ts`      | 31    | Resolve the language to speak: `--language`, else the machine's own when a voice speaks it                                                                                                                                                                                                                                                                                       |
| `packages/cli/src/frames.ts`        | 20    | `FrameSink` that archives JPEGs to `--save-frames`                                                                                                                                                                                                                                                                                                                               |
| `packages/cli/src/history.ts`       | 87    | Record wiring: path, open, `--history-list`, `--history-clear`                                                                                                                                                                                                                                                                                                                   |
| `packages/cli/src/terminal-keys.ts` | 214   | Decodes one stdin chunk (which may split an escape sequence) into named key presses plus the raw text the key logger prints; unknown bytes are reported, not guessed                                                                                                                                                                                                             |
| `packages/cli/src/remote.ts`        | 373   | Ring wiring: the controller from the profile, the custom map file, the startup warnings, decisions executed against engine/speech/HUD, the `tick()` timer, one logger line per key                                                                                                                                                                                               |
| `packages/cli/src/cue.ts`           | 121   | The press cue: one short `afplay` sound on macOS (one child at a time, killed on close), the terminal bell elsewhere, nothing while muted                                                                                                                                                                                                                                        |
| `packages/cli/src/settings.ts`      | 316   | Stored-setup wiring: `--settings-clear`, and `withStoredSettings()` which overlays the settings file onto the parsed flags (**flag > stored > env**), dropping a stored value this CLI cannot honour and printing one note per change                                                                                                                                            |

### `packages/settings` — the setup (454 lines)

| File                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/settings/src/index.ts`  | 17    | Public surface: the store and the key table                                                                                                                                                                                                                                                                                                                               |
| `packages/settings/src/store.ts`  | 426   | `openSettings()` → `SettingsStore` on `node:sqlite`, one row per setting. `SETTINGS_KEYS` is the whole vocabulary; each key carries its own parser and bounds, so a row the file should not contain never reaches a host. Unknown keys are skipped, a bad value is reported, never guessed. `PRIVATIC_SETTINGS=0` / `PRIVATIC_SETTINGS_DB=off` disables the file entirely |
| `packages/settings/src/limits.ts` | 11    | Bounds shared with the browser (`HISTORY_LIMIT_MAX`); no `node:sqlite` import, so the settings form can bundle it                                                                                                                                                                                                                                                         |

### `packages/history` — the record (760 lines)

| File                                | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/history/src/index.ts`     | 16    | Public surface: the recorder and the forwarder                                                                                                                                                                                                                                                                                                                                                              |
| `packages/history/src/recorder.ts`  | 692   | `openHistory()` → `HistoryStore` on `node:sqlite`. Two tables in one file (`user_version = 2`): `records` keeps the verbatim prompt, the original text and the picture; `turns` keeps one exchange of a spoken conversation with both languages. `record()` / `recordTurn()`, the paged readers, `clear()` for the frames, `clearTurns()` for the conversation, `clearAll()` for both, cap and rotate (D32) |
| `packages/history/src/forwarder.ts` | 52    | `forwardAnalyses(store, onWarn)` — turns the `analysis` event into rows, survives a dead store with one warning instead of spamming                                                                                                                                                                                                                                                                         |

### `packages/remote` — the ring (1767 lines)

A Bluetooth ring is a keyboard that happens to be worn on a finger, so it gets
brushed constantly. This package holds the rules that decide which press was
meant, and nothing else: no I/O, no timers, no `node:*`, no DOM, no core types.
Both hosts import it, so a press means the same thing in the terminal and in the
browser (D39).

| File                                | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/remote/src/index.ts`      | 76    | Public surface: the controller, the profiles, the map parser and writer, the describers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `packages/remote/src/types.ts`      | 241   | `RemoteInput`, `RemoteCommand`, `RemoteDecision`, `RemoteCapabilities` (`release` · `mediaKeys` · `mic` · `quit`), `RemoteAppState` (`speech` · `running` · `recording`), the refusal reason codes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `packages/remote/src/controller.ts` | 427   | `createRemoteController()`: the burst rule that swallows auto-repeat and finger chatter, the direction rules (opposite = a bump, perpendicular = the first one counted), a **pair** — two codes that are one press on a ring that answers a release with a second letter, whose half-to-half gap is the hold, so a held press works where release is invisible — a command the surface cannot carry out refused with a reason. `feed()` returns `retryInMs`; the host owns every timer                                                                                                                                                                                                                                            |
| `packages/remote/src/profiles.ts`   | 686   | `REMOTE_PROFILES` (`r1-keys`, the Magicsee R1 in keyboard mode, read off the device; `r1-stick`, the same ring in joystick mode and still `status: 'assumed'`; `custom`), `claimedCodes()` — every code a profile answers to, which is how a host knows a key is the ring's and not its own shortcut; `parseRemoteMap()` with line-numbered errors, including the `pair` line that records what one button does to the keyboard; `writeRemoteMapLine()`, `writeRemotePair()`, `removeRemoteMapLine()` and `renderRemoteMap()` — the same map as text a setup screen can write and read back; `remoteControls()`, the one source of "one control is these codes and this binding"; `profileWarnings()`; the words both hosts print |
| `packages/remote/src/codes.ts`      | 267   | `normalizeCode()` — the aliases a terminal or a browser produces folded onto one canonical name — and which codes are media keys, which are modifiers, and how a key is spelled in a line a person reads (`keyLabel()`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `packages/remote/src/state.ts`      | 70    | `resolveCommand()`: the five commands whose meaning depends on the moment (`stop-or-describe`, `stop-or-repeat`, `pause-or-resume`, `start-or-pause`, `listen-or-send`) against the three facts they read — the speech phase, whether the app runs, whether a recording is open                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

### `apps/web` — browser host (11707 lines)

| File                                               | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/server/session.ts`                   | 1673  | `WebSession`: one engine + rolling caption/frame/log history, fan-out to N subscribers, per-subscriber throttling, the REST handlers, and the `Conversation` a `/talk` press lands in. Owns the bound remote: the current map, its `RemoteCapabilities` (`mic` on the web, not in the terminal), `setAppState()` per event, and `applyRemote()` for both the ring and the keyboard |
| `apps/web/src/server/http.ts`                      | 497   | Engine objects → wire DTOs, `json()`/`errorJson()`, the `statusFor()` error map. The talk refusals (`talk-disabled` · `no-mic` · `too-long` · `bad-audio`) live in this one map so a route cannot invent its own status                                                                                                                                                            |
| `apps/web/src/server/settings.ts`                  | 285   | The web host's settings: env + `~/.privatic/settings.db` merged into `WebSettings`, with a precedence rule no caller can get wrong — **flag > stored > env** (D36). Holds the six conversation keys. The Bearer token and the record path are never stored                                                                                                                         |
| `apps/web/src/server/health.ts`                    | 96    | Cached `checkEnvironment()` → `HealthDto`, plus the `speakDefault` note (D22)                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/server/shutdown.ts`                  | 43    | `installShutdown()`: SIGINT/SIGTERM → release the camera, force-exit after 3 s (D25)                                                                                                                                                                                                                                                                                               |
| `apps/web/src/server/connection.ts`                | 22    | per-tab connection state for the SSE stream                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/instrumentation.ts`                  | 17    | Next.js `register()` hook — the only reliable server startup point                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/shared/protocol.ts`                  | 417   | `StateDto`, `ServerEvent` (with `turn`), `ClientCommand` (the five talk commands), `RuntimeDto` with its `talk` block, `TalkRuntimeDto`, `StatsDto`. `ConversationTurn` is imported from core and never redeclared — a host that copies a core type drifts                                                                                                                         |
| `apps/web/src/shared/connection.ts`                | 127   | the voice-and-notice handoff rules a tab follows when it becomes the speaking tab                                                                                                                                                                                                                                                                                                  |
| `apps/web/src/app/layout.tsx`                      | 31    | Root layout: `lang`, the title template, no analytics and no web fonts                                                                                                                                                                                                                                                                                                             |
| `apps/web/src/app/page.tsx`                        | 21    | `/` — page metadata + the Live board                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/app/modes/page.tsx`                  | 11    | `/modes` — page metadata + the Modes board                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/app/voice/page.tsx`                  | 12    | `/voice` — page metadata + the Voice board                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/app/record/page.tsx`                 | 12    | `/record` — page metadata + the Record board                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/app/ring/page.tsx`                   | 11    | `/ring` — page metadata + the Ring board                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/app/setup/page.tsx`                  | 11    | `/setup` — page metadata + the Setup board                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/app/diagnostics/page.tsx`            | 11    | `/diagnostics` — page metadata + the Diagnostics board                                                                                                                                                                                                                                                                                                                             |
| `apps/web/src/app/talk/page.tsx`                   | 12    | `/talk` — page metadata + the Talk board                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/app/globals.css`                     | 412   | Tailwind v4 entry: `@theme` design tokens (colours, radius, `hud:` breakpoint, fonts) + `@layer base` accessibility rules. Component styling is utility classes in the TSX (D29)                                                                                                                                                                                                   |
| `apps/web/src/components/app-shell.tsx`            | 91    | the frame every page renders in: brand, tagline, status bar, nav rail, the page's `<h1>` and subtitle, the notice list                                                                                                                                                                                                                                                             |
| `apps/web/src/components/nav.ts`                   | 67    | `NAV` — every section with its rail label and subtitle; `railSections()` lists all of them and marks the one whose feature this server closed (the pages are prerendered, so a runtime answer may change a row's look, never which rows exist); `isActive()` and `sectionFor()` mark where you are. The rail, the `<h1>` and every page `metadata` come from this one list         |
| `apps/web/src/components/status.ts`                | 179   | `statusItems()`: server state → the pills the bar shows, in order, each with the tone it carries; `modeLabel()`; `PITCH_CLAIMS` and the action that proves the one the picture on screen supports                                                                                                                                                                                  |
| `apps/web/src/components/status-bar.tsx`           | 59    | the bar that is always on: pills for the state a person cannot hear, plus Start/stop, Describe now and this tab's voice                                                                                                                                                                                                                                                            |
| `apps/web/src/components/pitch-strip.tsx`          | 69    | the three claims an audience can check on the spot, and the one action that turns the picture on screen into a sentence                                                                                                                                                                                                                                                            |
| `apps/web/src/components/ui.tsx`                   | 134   | `Section`, `Switch`, `Stat`, `Pill`, `Note`, the notice list, `field()` — the frame every card and row uses                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/controls.tsx`             | 224   | Start/stop, describe now, the voice switch and the question box — the run-state controls the bar and the pages share                                                                                                                                                                                                                                                               |
| `apps/web/src/components/settings-cards.tsx`       | 675   | every setting as a card that posts a command and shows the server's answer or its reason: source and device, model and address, interval and hazard check, repeat rule, language, vowelling, speech, record, stored values. Each one is used on the page whose feature it changes                                                                                                  |
| `apps/web/src/components/boards/live.tsx`          | 92    | `/`: the pitch strip, the picture and its sentence, the question, the modes drawn as the ring, the last exchange when a conversation is open, the newest rows and what was discarded                                                                                                                                                                                               |
| `apps/web/src/components/boards/modes.tsx`         | 51    | `/modes`: the modes drawn as the ring, each card saying what it asks for and when it stays quiet, then the pace of the loop and the repeat rule                                                                                                                                                                                                                                    |
| `apps/web/src/components/boards/voice.tsx`         | 133   | `/voice`: speaking in this browser, the languages this model answers in, the voices it has, Arabic vowelling                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/boards/record.tsx`        | 27    | `/record`: the record switch and cap, why frames are dropped, the browser over the stored rows                                                                                                                                                                                                                                                                                     |
| `apps/web/src/components/boards/ring.tsx`          | 37    | `/ring`: which ring this browser reads, its map, the last keys it received                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/boards/setup.tsx`         | 51    | `/setup`: source and device, model and address, what this machine stores, the endpoint token                                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/boards/diagnostics.tsx`   | 117   | `/diagnostics`: the environment check, the counters, the running configuration, the debug log                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/boards/talk.tsx`          | 356   | `/talk`: the switch, the two languages, the two models, the microphone and the typed sentence, the exchange list with its own clear button, and the plain words for a server that does not do conversations                                                                                                                                                                        |
| `apps/web/src/components/caption-card.tsx`         | 63    | The sentence itself — the point of the app                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/ring-pad.tsx`             | 309   | the picker drawn in the ring's own positions: the front, the gear and the top surface stacked in that order, each button a cell, its two letters in the tooltip and the accessible name only. The microphone cell appears with the conversation, and what it says depends on whether a sentence is being held                                                                      |
| `apps/web/src/components/ring-layout.ts`           | 150   | where the ten buttons sit, the order the page lists the three groups in, and what each one is to this app — the ten include the one button that opens the microphone — and the letters the map in force names them by. The arrangement behind the pad, not a setting any host stores                                                                                               |
| `apps/web/src/components/frame-view.tsx`           | 116   | thumbnail + an honest "what is happening right now" line, the meta line, the frame counter                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/health-panel.tsx`         | 88    | `HealthReport` rendering                                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/components/stats-strip.tsx`          | 76    | the counters and latencies on `/diagnostics`, including why the browser knows what the engine counted                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/discarded-card.tsx`       | 68    | why frames were dropped, from `stats.discarded`, on `/record`                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/history-panel.tsx`        | 143   | the newest rows on `/`: last picture plus the latest answers, each linking to its row on `/record`                                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/exchange-card.tsx`        | 56    | one exchange as two lines — what was said and what it came back as — each marked with its language, direction following the line, and the reason printed when a turn stayed quiet                                                                                                                                                                                                  |
| `apps/web/src/components/history-browser.tsx`      | 227   | the `/record` list and detail: thumbnails, mode and outcome filters, "Older" paging, the exact prompt that was sent                                                                                                                                                                                                                                                                |
| `apps/web/src/components/remote-panel.tsx`         | 92    | the ring as words on `/ring`: the map, the codes this browser received, what it cannot do here, and the fact that the setup is holding the keys right now                                                                                                                                                                                                                          |
| `apps/web/src/components/remote-settings-form.tsx` | 266   | the ring setup on `/ring`: name a button by pressing it, then the profile, the logger, and the same map as text under Advanced, with its line errors and unavailable commands                                                                                                                                                                                                      |
| `apps/web/src/components/remote-learn-form.tsx`    | 154   | one step of the naming session on the screen and out loud: the question, its answers, focus on the question                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/remote-learn.ts`          | 373   | The naming session as a state machine — press, name, short or held, saved — with the words each step says; every binding is written into the map text itself, so no second copy of a mapping exists                                                                                                                                                                                |
| `apps/web/src/components/use-hud.ts`               | 696   | The only component that talks to the server: EventSource, reconnect, commands, speech, thumbnails, keyboard shortcuts, the ring bridge, and the microphone — it owns `useTalk()`, so a ring press can start a turn from any page, and it keeps the last exchange for Live                                                                                                          |
| `apps/web/src/components/use-history.ts`           | 114   | `useRecentHistory()` for the panel, `useHistoryBrowser()` for the paged list; both follow `stats.stored`                                                                                                                                                                                                                                                                           |
| `apps/web/src/components/use-talk.ts`              | 349   | The microphone: `getUserMedia`, the live level, silence and the 12 s cap, the `multipart/form-data` POST, the phases (`off` / `idle` / `listening` / `sending`) the ring reads, and the release on switch-off and page hide. Held by `useHud`, so a ring press works from any page                                                                                                 |
| `apps/web/src/components/use-transcript.ts`        | 77    | The exchange list: turns this page watched happen merged with the stored page, newest first, per exchange — a witnessed turn is never refetched, because the server writes the row after it answers                                                                                                                                                                                |
| `apps/web/src/components/use-sources.ts`           | 56    | `useSources()`: load, apply a command, adopt the server's response                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/use-remote.ts`            | 487   | Ring bridge: the controller, `keydown`/`keyup`, the media-session buttons handed to the naming session while it waits, the `tick()` timer, decisions sent to the existing HUD callbacks, the key log, the map in force for a page that draws the ring, and `webRemoteCapabilities()` — whether this browser can open a microphone                                                  |
| `apps/web/src/components/history-api.ts`           | 85    | typed `fetch` of the three history endpoints; no component calls `fetch` itself                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/components/sources-api.ts`           | 31    | typed `fetch` of `/api/sources`; no component calls `fetch` itself                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/remote-keys.ts`           | 270   | Pure key facts → remote input: who owns a key (focus, text field, the page's own shortcuts), and the display name the log prints                                                                                                                                                                                                                                                   |
| `apps/web/src/components/use-key-capture.ts`       | 148   | One question, every key: a capture-phase listener that takes the press before the page or the ring sees it, and the media-button hand-off, with a holder count a key handler reads synchronously                                                                                                                                                                                   |
| `apps/web/src/components/remote-settings.ts`       | 118   | The per-browser choice in `localStorage` (`privatic.remote`): profile, key logger, custom map                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/speech.ts`                | 231   | `speechSynthesis` wrapper: `speak()` and its priority ladder, the per-browser voice choice and its own persistence, `turnSpeech()` — the two lines of one exchange, each read in its own language, no pinned voice — `voiceState()` / `pauseSpeech()` / `resumeSpeech()` for the ring, `speakableLanguages()` for the picker                                                       |
| `apps/web/src/components/cue.ts`                   | 211   | Three short WebAudio tones plus `navigator.vibrate` where it exists; a browser with neither still answers in the log                                                                                                                                                                                                                                                               |
| `apps/web/src/components/labels.ts`                | 156   | Source/model display names, `SHORT_NAMES`, the record time labels (`entryTime`, `spokenTime`), `turnLines()` (one exchange as two lines of text, for a reader and for a name) and `TURN_OUTCOME_LABEL` for the four states a turn can end in                                                                                                                                       |
| `apps/web/src/app/api/state/route.ts`              | 18    | Full state snapshot for the initial render                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/app/api/events/route.ts`             | 68    | SSE stream: initial `state`, then live events, 15 s heartbeat (D23)                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/app/api/frame.jpg/route.ts`          | 27    | Latest thumbnail as `image/webp`, long private cache                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/app/api/health/route.ts`             | 21    | `?refresh=1` bypasses the cache                                                                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/app/api/sources/route.ts`            | 23    | GET `SourcesDto`: live runtime values, the camera list and the model list, in one response                                                                                                                                                                                                                                                                                         |
| `apps/web/src/app/api/command/route.ts`            | 30    | `POST` → `validateCommand()` (Zod `commandSchemas`) → session action                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/app/api/history/route.ts`            | 39    | GET `/api/history` page: id, time, mode, outcome, text, latency and the stored-row count; filters `mode` / `outcome` / `before` / `limit`                                                                                                                                                                                                                                          |
| `apps/web/src/app/api/history/[id]/route.ts`       | 28    | one stored analysis, including the verbatim `system` + `prompt` that produced it                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/app/api/history/[id]/image/route.ts` | 35    | the stored picture as `image/webp`, long private cache; 204 when there is none                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/app/api/talk/route.ts`               | 91    | `POST` `multipart/form-data` — an `audio` file or a `text` field — → one turn. Same-origin only, a 2 MB cap on a recording (413 above it), a typed sentence cut to 2000 characters. The turn's **state** is in the response; the two sentences are not: they arrive as a `turn` event, so no tab reads an exchange twice. 200 / 400 / 403 / 409 / 413 / 502                        |
| `apps/web/src/app/api/turns/route.ts`              | 39    | GET `/api/turns` page of stored exchanges (`turns` + `total`), filters `before` / `limit` (1–500); 404 with an explanation when there is no record                                                                                                                                                                                                                                 |

## 4. The browser protocol

`apps/web/src/shared/protocol.ts` is the entire boundary. The browser never
sees a `Frame`, a `Logger`, or an engine object — only DTOs.

```text
GET  /api/state     → StateDto                    (initial render)
GET  /api/events    → SSE: ServerEvent            (stream)
GET  /api/frame.jpg → image/webp                  (newest frame; ?id= asks for that
                                                   saved row instead; 204 with no picture)
GET  /api/health    → HealthDto                   (cached; ?refresh=1)
GET  /api/sources   → SourcesDto                  (live values + devices + models + record path)
POST /api/command   → { ok: true }                (ClientCommand)

GET  /api/history                 → HistoryPageDto  (list + filters + stored count)
GET  /api/history/{id}             → HistoryEntryDto + { system, prompt }
GET  /api/history/{id}/image       → image/webp      (204 when the row has no picture)

POST /api/talk        → { ok: true }                (multipart: an `audio` file or a `text` field)
GET  /api/turns       → TurnsPageDto                (stored exchanges + filters)
```

`POST /api/talk` is not JSON: a recording is a file, so the body is
`multipart/form-data` with one `audio` part or one `text` part. It waits for the
turn and answers with its **state** — `turn`, `silent`, `busy`, `refused` or
`failed` — and never with the sentences. Those come back over `/api/events` like
every other outcome, so a tab that is showing the conversation sees the exchange
exactly once whichever way it was opened, and a second tab sees it too (D43).

`ServerEvent` is a tagged union:
`state | mode | language | caption | silent | discarded | turn | stats | frame | log | health`.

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
  | { type: 'tashkeelEngine'; engine: TashkeelEngine }
  | { type: 'tashkeel'; on: boolean }
  | { type: 'speak'; on: boolean }
  | { type: 'ollama'; url: string; authorization?: string }
  | { type: 'hazard'; every: number }
  | { type: 'dedup'; on: boolean }
  | { type: 'record'; on: boolean }
  | { type: 'historyLimit'; rows: number }
  | { type: 'clearRecord' }
  | { type: 'talk'; on: boolean }
  | { type: 'talkPair'; my: SpokenLanguage; their: SpokenLanguage }
  | { type: 'talkModels'; speechModel: string; textModel: string }
  | { type: 'talkSpeakTheirs'; on: boolean }
  | { type: 'clearTurns' }
  | { type: 'resetSettings' };
```

The commands after `health` are the ones the CLI sets with a flag before
startup. Here they change the running engine in place (§5), so trying something
never means restarting the demo. `GET /api/sources` answers both halves the
pages need in one request — the cameras and models the machine can offer, and
what the engine is using right now. Every command is written to the settings
file, so the next start of either host begins from what you chose;
`authorization` is the one exception: a secret is never stored. The five
`talk*` commands are the conversation: the page's switch, the pair of languages,
the two models, and whether the other person's sentence is read aloud. Three
things can be erased and each has its own button, because they are three
different fears: `clearRecord` the analysed frames, `clearTurns` the spoken
exchanges, `resetSettings` the whole setup.

The history and turns endpoints are **not** part of `ServerEvent` and the browser
does not subscribe to them. A panel is collapsed, so pulling it on demand is
cheaper than pushing it: `stats.stored` already rides every event, and a panel
reloads its list when that number changes. A turn is the exception in one
direction — an exchange is pushed, because a person who pressed a button is
waiting for it, and `/api/turns` exists for a tab that opens afterwards. The
newest exchange is process memory, so after a restart Live shows nothing until
the next turn while `/talk` rebuilds the whole conversation from the file. Each
endpoint answers `404` with an explanation when nothing is being kept.

Two rules learned the hard way:

- **Every event carries live `stats`.** `state.settings.*` is _configuration
  captured at startup_; `stats.*` is the live truth, and `stats.runtime` (a
  `RuntimeDto`) holds the values the user can change while the app runs: source
  kind, device, interval, model, Ollama URL, hazard frequency, dedup, recording,
  and the conversation (`talk`: whether it is allowed here, whether this page
  switched it on, the two languages, the two models).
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
source, device, model, Ollama URL, interval, hazard frequency, dedup, recording,
and the conversation's two languages and two models; a command updates it and
then repairs the engine in place —
`setSource()` reopens only the frame source and keeps the frames already
analysed, `updateVision()` rebuilds the Ollama client, and the record opens or
closes without touching the loop. If a new source cannot start, the previous one
is reopened, so a failed switch never leaves a running session without frames.
A `Conversation` is built from those values on the first turn and rebuilt when
any of them changes: the pair is what every answer is checked against, so a turn
must not be answered by a model the page stopped naming. The web build log prints an `Instrumentation:` block listing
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

| Target                                  | Frame source                                                                              | Speech and hearing                                                                                                                                                          | Host UI                                | Status                                                                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| macOS / Linux terminal                  | `webcamSource` (ffmpeg)                                                                   | `say` / `espeak-ng`; no microphone — a conversation needs the CLI to record, which it does not do yet                                                                       | CLI + ANSI                             | shipped                                                                                                                           |
| Windows terminal                        | `webcamSource` (dshow)                                                                    | PowerShell / SAPI; same, no microphone                                                                                                                                      | CLI + ANSI                             | shipped (by construction)                                                                                                         |
| Browser (any OS, incl. mobile browsers) | the **server's** source; the browser shows thumbnails                                     | `SpeechSynthesis`, plus `getUserMedia` → `POST /api/talk` for a conversation                                                                                                | React HUD + `/talk`                    | shipped                                                                                                                           |
| iOS / Android                           | `AVCaptureSession` / `CameraX` → a `FrameSource`                                          | `AVSpeechSynthesizer` / `TextToSpeech`, plus the microphone → `Conversation.submit({ audio })`; a recorder that already yields 16 kHz mono PCM skips `decodeToWav16kMono()` | SwiftUI / Compose over the same events | needs `FrameSource` + `SpeechEngine` + a recorder; the engine, prompts, dedup, hazard logic and conversation are reused unchanged |
| smart glasses / embedded                | the device camera through a `FrameSource` over `FfmpegStreamSource` (or a native grabber) | any `SpeechEngine`; a microphone only if the device has one to offer                                                                                                        | minimal HUD or audio only              | needs a source implementation; the engine is unchanged                                                                            |
| cloud / multi-user                      | any source                                                                                | any engine                                                                                                                                                                  | web host behind a real login           | needs auth + one session per user (M6)                                                                                            |

A port does **not** need to change `engine.ts`, `prompts.ts`, `dedup.ts`, the
hazard priority, the voice policy, or `conversation/`. If a port _does_ need to
change one of those, that is a design smell worth arguing about first (D15).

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
authentication and a per-user session exist. A microphone turns this from
"someone can watch my camera page" into "someone can make my machine listen",
so both write routes — `/api/command` and `/api/talk` — are same-origin-only, and
`/api/talk` caps the body at 2 MB. `sameOrigin()` (`server/http.ts`) compares the
request's `Origin` with the address the request came to, and treats the loopback
spellings `localhost`, `127.0.0.1` and `::1` as one host: the server is bound to
`127.0.0.1`, so `req.url` always names that address even when the page was opened
as `http://localhost:3000`. The port must still match, and a page with no `Origin`
at all (the CLI, a health probe) is allowed. A foreign site cannot forge the
header — `Origin` is a forbidden request header, and an opaque cross-origin
request may not carry one — so only the address the browser was really loaded
from ever passes. The rest of the routes answer any origin: a page the person
happens to have open can write to them. It cannot read the answer — no CORS
headers — and the binding to `127.0.0.1` is what keeps the whole surface off the
network.

---

Prev: [REQUIREMENTS.md](./REQUIREMENTS.md) · Next:
[DESIGN-DECISIONS.md](./DESIGN-DECISIONS.md) · Up:
[AGENTS.md](../AGENTS.md)
