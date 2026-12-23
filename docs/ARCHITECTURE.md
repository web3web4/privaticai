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
    CS2[ContinuousSession<br/>one segment → one caption per channel]
    SG[SpeechSegmenter<br/>PCM cut on silence]
    VA[variety<br/>the room's variety, its standard form]
    TR[OllamaTranscriber<br/>/v1/audio/transcriptions]
    TS[tashkeel<br/>the vowelling model in force]
    CV --> TR
    CS2 --> SG
    CS2 --> TR
    CS2 -.rewrite, answer.-> VA
    CV -.on request.-> TS
    CS2 -.on request.-> TS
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
    RA[components/use-room-audio.ts<br/>getUserMedia → POST /api/session/audio]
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

  DB[(~/.privatic/history.db<br/>one analysed frame per row<br/>one exchange per row<br/>one caption per row)]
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
  RA -->|16 kHz mono PCM| RT
  RT -->|one turn| CV
  RT -->|one session| CS2
  CS2 -->|caption / segment / gap| WS
  WS -.recordCaption.-> RG
  TR -->|audio| O2[(Ollama<br/>/v1/audio/transcriptions)]
  CV -->|turn event| WS
  WS -.recordTurn.-> RG
  WS -.->|the pair, its models| SET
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

A **continuous session** is that path with the press removed: one room's audio,
cut into segments by `SpeechSegmenter`, transcribed once per segment, and answered
once per channel — a channel being the words exactly as heard, one language, or a
dialect's standard form. A source channel costs no model call: it is the
transcription itself, which is why a dialect and its standard form can sit side by
side as two channels. Segments are handled one at a time in the order the room said them,
the channels of one segment in parallel, and a backlog that overflows refuses whole
segments and announces the gap on every channel (D47, D48). It shares the models,
the vowelling pass and the record with the conversation, and shares no class with
it: a running session never makes a Talk press come back `busy`.

Neither host is imported by the other, and neither is imported by core. The
dependency arrows all point inward: `apps/web → @web3web4/privatic-core`,
`packages/cli → @web3web4/privatic-core`, and both hosts toward
`@web3web4/privatic-history` and `@web3web4/privatic-settings`; nothing points
back out. `packages/history` consumes the `AnalysisRecord` the engine emits, and
core does not know a record
is being kept.

## 2. The portability contracts

Everything device-specific hides behind a handful of tiny interfaces. They live
in `packages/core/src/types.ts` (408 lines) plus `logger.ts`, and are the seam a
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

Line counts measured on 2026-12-22 across the six `src` trees: 33450 lines in 147
files — 32770 lines of TypeScript/TSX in 146 files, plus `apps/web/src/app/globals.css`
(680 lines). Each per-tree heading is the sum of its rows, and there is one row per
source file; `apps/web/src/app/icon.svg` is the only file in those trees that is not
source. Test code is a further 20856 lines in 58 files and is listed per suite in
`VERIFICATION.md` §1.

### `packages/core` — the engine (8866 lines)

| File                                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/index.ts`                      | 264   | Public surface: the engine, the sources, the model and vowelling clients, the transcriber, `Conversation`, the prompt table, dedup, the language and voice tables, `checkEnvironment()`, `listVideoDevices()`                                                                                                                                                                                                                                  |
| `packages/core/src/types.ts`                      | 408   | `Frame`, `FrameSource`, `AssistMode`, `Priority`, `Description`, `SpokenLanguage`, `TashkeelEngine`, `AnalysisOutcome`, `AnalysisRecord`, `ConversationTurn`, `TurnOutcome` — everything that crosses the core ↔ host boundary                                                                                                                                                                                                                 |
| `packages/core/src/logger.ts`                     | 133   | `Logger` interface, level gate, `setLogSink()`/`getLogger()`. No console assumption, no colour                                                                                                                                                                                                                                                                                                                                                 |
| `packages/core/src/errors.ts`                     | 32    | `explainError()`: unwraps undici's `.cause` so a `fetch failed` names the real reason. Use it for every fetch error path                                                                                                                                                                                                                                                                                                                       |
| `packages/core/src/events.ts`                     | 28    | `waitFor(ready, timeoutMs, pollMs)` — the one "poll until a condition" helper every `FrameSource` uses                                                                                                                                                                                                                                                                                                                                         |
| `packages/core/src/pipeline/engine.ts`            | 682   | Behavioural core: analysis loop, hazard interleaving, back-off, silence accounting, `frameSink`, `analysis` event. `describeNow(mode?)` is a one-shot override; `setMode()` is sticky (D26). De-duplication is delegated to `dedup.ts`                                                                                                                                                                                                         |
| `packages/core/src/pipeline/dedup.ts`             | 197   | `Deduper(windowMs, minGapMs)`: the two-layer repeat detector (D6) — exact `nearKey()` bag-of-words plus fuzzy `contentWords()`/`sharesMostly()`. Both keys are Unicode and ignore diacritics. Pure, self-contained, testable without a model                                                                                                                                                                                                   |
| `packages/core/src/vision/prompts.ts`             | 743   | `SYSTEM` rules, `LANG_RULES` and the `MODES` table — **the single source of per-mode metadata** (`key`, `hint`, `prompt`, `system`, `canBeSilent`, `priority`). `MODE_ORDER`/`MODE_BY_KEY` are derived, so CLI help, the web mode picker, and every keyboard/cycle follow one edit. Also `resolvePrompt()`, `systemPrompt()`, `isAssistMode()`, `isBareNone()`, `isNone()`, `normalize()` — which keeps Arabic vowel marks in the output (D33) |
| `packages/core/src/vision/ollama.ts`              | 397   | `describe()` with deadline + thinking reserve, `ping()`, `listModels()`, `modelSupportsVision()`, `ReasoningOverflowError`, `isTimeoutError()`, latency type                                                                                                                                                                                                                                                                                   |
| `packages/core/src/vision/tashkeel.ts`            | 146   | The Arabic vowelling step: `addTashkeel(caption, vision, model, timeoutMs, engine)` asks the chosen engine (`ichkil` or `llm`), then the other, then keeps the unmarked caption. `TASHKEEL_ENGINE` is the default; re-exports the guards (D35, D37)                                                                                                                                                                                            |
| `packages/core/src/vision/ichkilTashkeel.ts`      | 247   | The local voweller: an opt-in `ichkil` peer dependency. `warmTashkeelEngine()` is the only path to a session, `localTashkeelStatus()` answers without importing the package, `vowelLocally()` races 1.5 s and returns `null` for anything but the same sentence (D37)                                                                                                                                                                          |
| `packages/core/src/vision/tashkeelGuards.ts`      | 151   | The fidelity rules, pure: `markCount()`, `canonical()`, `vowelWords()`, `isFaithful()`, `wordNeedsTashkeel()`/`needsTashkeel()` — a pass may add marks and never change a word                                                                                                                                                                                                                                                                 |
| `packages/core/src/llm/endpoint.ts`               | 142   | The rules every Ollama call shares: `authHeaders()`, `redactEndpoint()` (host and port, never URL userinfo), `redactSecrets()`, `httpError()`, `isUnreachable()`, `tokenMayTravelTo()` (a token never leaves a private network for a public host), `isReasoningModel()`                                                                                                                                                                        |
| `packages/core/src/llm/transcribe.ts`             | 163   | `OllamaTranscriber.transcribe(wav)` → `POST /v1/audio/transcriptions` (OpenAI-compatible; the Ollama-native route answers 404). `TranscribeError` with `audio-unsupported` for a model that cannot take audio, `PREFERRED_SPEECH_MODEL`                                                                                                                                                                                                        |
| `packages/core/src/conversation/index.ts`         | 363   | `Conversation`: one said sentence → `turn` / `silent` / `error` / `status` events. `run()` is a loop over the stage table: it holds the turn's deadline, asks each row for its budget, and runs that row's runner. Emits only: no microphone, no speech, no file. `busy` refuses a second press, `lastTurn` serves a tab that opens mid-conversation                                                                                           |
| `packages/core/src/conversation/language.ts`      | 93    | `detectLanguage()`: script settles a pair written differently, one one-word model call settles the rest, and an answer outside the pair is not accepted                                                                                                                                                                                                                                                                                        |
| `packages/core/src/conversation/runners.ts`       | 274   | `STAGE_RUNNERS`: one runner per stage, doing that stage's work — the transcriber, the silence test, the language call, the clean-up, the answer, the check, the voweller. Each is handed its own budget and none of them reads a timeout literal. A runner reports `ok` / `failed` / `silent` and never speaks, never writes a file                                                                                                            |
| `packages/core/src/conversation/stages.ts`        | 353   | `TRANSLATE_STAGES`: the seven stages of a turn as data — the label a person can aim at, which model slot the row uses, what it may cost, what happens when the model answers badly, and whether a second engine is allowed. Also `CHECK_RULES`, the named reasons a check rejects an answer, and the derived helpers: `STAGE_ORDER`, `stageBudgetMs()`, `turnDeadlineMs()`, `stageModels()`, `turnModelCount()` and `MAX_TURN_MODELS`          |
| `packages/core/src/conversation/translate.ts`     | 246   | `translate()` + `checkTranslation()`: the prompt, the label-prefix strip, and the refusals — unchanged input, an apology, the wrong script, a sentence too long to speak. Each refusal names its rule, so the reason can be said instead of swallowed                                                                                                                                                                                          |
| `packages/core/src/conversation/session.ts`       | 816   | `ContinuousSession`: the room that never stops — a stream of audio in, one caption per utterance out, over the `sessionCaption` / `sessionSegment` / `sessionGap` / `sessionError` events. Owns the queue (one utterance in flight, one waiting, the rest dropped and reported), the per-stage budget, the per-channel rewrites and the shutdown drain. Emits only: no microphone, no speech, no file                                          |
| `packages/core/src/conversation/variety.ts`       | 319   | The variety table: `VARIETIES` (a regional dialect or a standard variety, the language it is spoken in, what it rewrites to), `needsRewrite()`, `rewriteSystem()` — the declared rewrite from one variety to another — `REWRITE_RULES` (the named reasons a rewrite is rejected) and `checkRewrite()`. A dialect is a **rewrite target**, not a language, so the language table is untouched                                                   |
| `packages/core/src/audio/segment.ts`              | 337   | `SpeechSegmenter`: continuous PCM in, whole utterances out. Energy endpointing with a fixed lead-in, a silence span that closes a segment and a maximum length that forces a cut, so a speaker who never pauses still yields bounded work. `close()` ends the last segment. No model, and nothing to tune per room                                                                                                                             |
| `packages/core/src/audio/languages.ts`            | 248   | `LANGUAGE_TABLE` (en/de/ar/tr), `defaultLanguage()`, `languageForLangTag()`/`languageForVoice()`, `selectableLanguages()` — what the build can answer in vs. what this machine can actually speak                                                                                                                                                                                                                                              |
| `packages/core/src/audio/speech.ts`               | 429   | Per-OS TTS engines, FIFO queue, `high`-priority interruption, mute, voice/rate, `resolveVoice()`, `describeSpeaker()`                                                                                                                                                                                                                                                                                                                          |
| `packages/core/src/audio/pcm.ts`                  | 152   | A browser recording → the 16 kHz mono WAV a speech model reads: `decodeToWav16kMono()` (one `ffmpeg` decode, no child process when the browser already complied), `toWav16kMono()`, `speechDurationSeconds()`, `AudioFormatError` for too short / too long / unreadable                                                                                                                                                                        |
| `packages/core/src/sources/webcamSource.ts`       | 148   | Native grabber with auto device probing (D9). **Exports the OS capture-format table**                                                                                                                                                                                                                                                                                                                                                          |
| `packages/core/src/sources/ffmpegStreamSource.ts` | 204   | Reusable ffmpeg-stream → JPEG multipart reader: transport retries, stream watchdog, log redaction. The base class `webcamSource` extends, and the extension point for any future stream-shaped device                                                                                                                                                                                                                                          |
| `packages/core/src/sources/fileSource.ts`         | 104   | Replay a folder of jpg/png/webp — offline testing, demos, CI                                                                                                                                                                                                                                                                                                                                                                                   |
| `packages/core/src/sources/demoSource.ts`         | 250   | Synthetic scenes with moving text so dedup and latency are visible with zero hardware. `intervalSec` option                                                                                                                                                                                                                                                                                                                                    |
| `packages/core/src/sources/imageUtil.ts`          | 84    | `decodeJpeg()` and `encodeWebp()` via sharp — **the only sharp call sites**                                                                                                                                                                                                                                                                                                                                                                    |
| `packages/core/src/sources/jpegParser.ts`         | 47    | Minimal baseline-JPEG SOF dimension reader                                                                                                                                                                                                                                                                                                                                                                                                     |
| `packages/core/src/sources/ffmpeg.ts`             | 246   | ffmpeg discovery, camera probing, command builders, `killChild()` (D10), `listVideoDevices()`                                                                                                                                                                                                                                                                                                                                                  |
| `packages/core/src/tools/health.ts`               | 420   | `checkEnvironment()` → `HealthReport`. Structured, not printed, so both hosts render it (D20). Checks the vision model, the vowelling model and, when a caller names one, the speech model: a model that cannot take audio is said so, with the ones on that server that can                                                                                                                                                                   |

### `packages/cli` — terminal host (3239 lines)

| File                                | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/cli/src/main.ts`          | 451   | Composition root: build source + vision + engine + speech + HUD + keyboard + history recorder, exit codes, shutdown summary. No policy of its own                                                                                                                                                                                                                                |
| `packages/cli/src/config.ts`        | 1097  | Declarative `FLAGS` table + `HELP_SECTIONS`; `helpText()` and the `--mode` choices are **generated** from them (D17). Unknown flag throws (exit 2); argv numbers are range-checked; env values are Zod-parsed with `.catch()` to the documented default (D29, D31). The `explicit` set records what the user typed so auto-tuning never overrides it. Strips stray `--` for pnpm |
| `packages/cli/src/logger.ts`        | 46    | `Logger` → stderr, colour from `terminal.ts`                                                                                                                                                                                                                                                                                                                                     |
| `packages/cli/src/terminal.ts`      | 70    | **Single source of terminal capability.** `colorsEnabled()` (TTY and not `NO_COLOR`), `paint()`, `createAnsi()`                                                                                                                                                                                                                                                                  |
| `packages/cli/src/doctor.ts`        | 68    | Renders `HealthReport` with ANSI ✓/!/✗ and exit code                                                                                                                                                                                                                                                                                                                             |
| `packages/cli/src/ui/hud.ts`        | 170   | Panels drawn below a raw-mode terminal; every write ends with the live key hint                                                                                                                                                                                                                                                                                                  |
| `packages/cli/src/ui/keyboard.ts`   | 104   | Raw-mode key bindings; one stdin reader, so a byte the local keys do not claim is offered to the remote layer first; restores the terminal on **every** exit path                                                                                                                                                                                                                |
| `packages/cli/src/language.ts`      | 37    | Resolve the language to speak: `--language`, else the machine's own when a voice speaks it                                                                                                                                                                                                                                                                                       |
| `packages/cli/src/frames.ts`        | 22    | `FrameSink` that archives JPEGs to `--save-frames`                                                                                                                                                                                                                                                                                                                               |
| `packages/cli/src/history.ts`       | 91    | Record wiring: path, open, `--history-list`, `--history-clear`                                                                                                                                                                                                                                                                                                                   |
| `packages/cli/src/terminal-keys.ts` | 225   | Decodes one stdin chunk (which may split an escape sequence) into named key presses plus the raw text the key logger prints; unknown bytes are reported, not guessed                                                                                                                                                                                                             |
| `packages/cli/src/remote.ts`        | 396   | Ring wiring: the controller from the profile, the custom map file, the startup warnings, decisions executed against engine/speech/HUD, the `tick()` timer, one logger line per key                                                                                                                                                                                               |
| `packages/cli/src/cue.ts`           | 124   | The press cue: one short `afplay` sound on macOS (one child at a time, killed on close), the terminal bell elsewhere, nothing while muted                                                                                                                                                                                                                                        |
| `packages/cli/src/settings.ts`      | 338   | Stored-setup wiring: `--settings-clear`, and `withStoredSettings()` which overlays the settings file onto the parsed flags (**flag > stored > env**), dropping a stored value this CLI cannot honour and printing one note per change                                                                                                                                            |

### `packages/settings` — the setup (513 lines)

| File                              | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/settings/src/index.ts`  | 17    | Public surface: the store and the key table                                                                                                                                                                                                                                                                                                                               |
| `packages/settings/src/store.ts`  | 478   | `openSettings()` → `SettingsStore` on `node:sqlite`, one row per setting. `SETTINGS_KEYS` is the whole vocabulary; each key carries its own parser and bounds, so a row the file should not contain never reaches a host. Unknown keys are skipped, a bad value is reported, never guessed. `PRIVATIC_SETTINGS=0` / `PRIVATIC_SETTINGS_DB=off` disables the file entirely |
| `packages/settings/src/limits.ts` | 18    | Bounds shared with the browser (`HISTORY_LIMIT_MAX`); no `node:sqlite` import, so the settings form can bundle it                                                                                                                                                                                                                                                         |

### `packages/history` — the record (1026 lines)

| File                                | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/history/src/index.ts`     | 23    | Public surface: the recorder and the forwarder                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `packages/history/src/recorder.ts`  | 915   | `openHistory()` → `HistoryStore` on `node:sqlite`. Three tables in one file (`user_version = 3`): `records` keeps the verbatim prompt, the original text and the picture; `turns` keeps one exchange of a spoken conversation with both languages; `captions` keeps one utterance of a continuous session, with the room variety, the channel and the rule that rejected it. `record()` / `recordTurn()` / `recordCaption()`, the paged readers, `clear*()` for each, cap and rotate (D32) |
| `packages/history/src/forwarder.ts` | 88    | `forwardAnalyses()` / `forwardTurns()` / `forwardCaptions()` — turn the `analysis`, `turn` and `sessionCaption` events into rows, survive a dead store with one warning instead of spamming                                                                                                                                                                                                                                                                                                |

### `packages/remote` — the ring (1909 lines)

A Bluetooth ring is a keyboard that happens to be worn on a finger, so it gets
brushed constantly. This package holds the rules that decide which press was
meant, and nothing else: no I/O, no timers, no `node:*`, no DOM, no core types.
Both hosts import it, so a press means the same thing in the terminal and in the
browser (D39).

| File                                | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/remote/src/index.ts`      | 76    | Public surface: the controller, the profiles, the map parser and writer, the describers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `packages/remote/src/types.ts`      | 241   | `RemoteInput`, `RemoteCommand`, `RemoteDecision`, `RemoteCapabilities` (`release` · `mediaKeys` · `mic` · `quit`), `RemoteAppState` (`speech` · `running` · `recording`), the refusal reason codes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `packages/remote/src/controller.ts` | 482   | `createRemoteController()`: the burst rule that swallows auto-repeat and finger chatter, the direction rules (opposite = a bump, perpendicular = the first one counted), a **pair** — two codes that are one press on a ring that answers a release with a second letter, whose half-to-half gap is the hold, so a held press works where release is invisible — a command the surface cannot carry out refused with a reason. `feed()` returns `retryInMs`; the host owns every timer                                                                                                                                                                                                                                            |
| `packages/remote/src/profiles.ts`   | 749   | `REMOTE_PROFILES` (`r1-keys`, the Magicsee R1 in keyboard mode, read off the device; `r1-stick`, the same ring in joystick mode and still `status: 'assumed'`; `custom`), `claimedCodes()` — every code a profile answers to, which is how a host knows a key is the ring's and not its own shortcut; `parseRemoteMap()` with line-numbered errors, including the `pair` line that records what one button does to the keyboard; `writeRemoteMapLine()`, `writeRemotePair()`, `removeRemoteMapLine()` and `renderRemoteMap()` — the same map as text a setup screen can write and read back; `remoteControls()`, the one source of "one control is these codes and this binding"; `profileWarnings()`; the words both hosts print |
| `packages/remote/src/codes.ts`      | 285   | `normalizeCode()` — the aliases a terminal or a browser produces folded onto one canonical name — and which codes are media keys, which are modifiers, and how a key is spelled in a line a person reads (`keyLabel()`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `packages/remote/src/state.ts`      | 76    | `resolveCommand()`: the five commands whose meaning depends on the moment (`stop-or-describe`, `stop-or-repeat`, `pause-or-resume`, `start-or-pause`, `listen-or-send`) against the three facts they read — the speech phase, whether the app runs, whether a recording is open                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

### `apps/web` — browser host (17897 lines)

| File                                               | Lines | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web/src/server/session.ts`                   | 2480  | `WebSession`: one engine + rolling caption/frame/log history, fan-out to N subscribers, per-subscriber throttling, the REST handlers, and the `Conversation` a `/talk` press lands in. Owns the bound remote: the current map, its `RemoteCapabilities` (`mic` on the web, not in the terminal), `setAppState()` per event, and `applyRemote()` for both the ring and the keyboard. Holds the one `ContinuousSession` beside the engine: the audio route feeds it, the caption route reads it, and it forwards captions into the record                                                    |
| `apps/web/src/server/http.ts`                      | 746   | Engine objects → wire DTOs, `json()`/`errorJson()`, the `statusFor()` error map. The talk refusals (`talk-disabled` · `no-mic` · `too-long` · `bad-audio`) live in this one map so a route cannot invent its own status                                                                                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/server/settings.ts`                  | 457   | The web host's settings: env + `~/.privatic/settings.db` merged into `WebSettings`, with a precedence rule no caller can get wrong — **flag > stored > env** (D36). Holds the `talk*` conversation keys, including the optional model that names a language. The Bearer token and the record path are never stored                                                                                                                                                                                                                                                                         |
| `apps/web/src/server/errors.ts`                    | 28    | `RefusedError` / `isRefusal()`: how the session says "a state has to change" without knowing HTTP, so a route answers 409 without matching on message text                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/server/health.ts`                    | 115   | Cached `checkEnvironment()` → `HealthDto`, plus the `speakDefault` note (D22)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/server/shutdown.ts`                  | 45    | `installShutdown()`: SIGINT/SIGTERM → release the camera, force-exit after 3 s (D25)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/server/connection.ts`                | 22    | per-tab connection state for the SSE stream                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/instrumentation.ts`                  | 17    | Next.js `register()` hook — the only reliable server startup point                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/shared/protocol.ts`                  | 649   | `StateDto`, `ServerEvent` (with `turn` and the four `session*` events), `ClientCommand` (the talk commands and the four session commands), `RuntimeDto` with its `talk` and `session` blocks, `TalkRuntimeDto`, `SessionRuntimeDto`, `VarietyDto`, `StatsDto`. `ConversationTurn` and `CaptionRecord` are imported from core and never redeclared — a host that copies a core type drifts                                                                                                                                                                                                  |
| `apps/web/src/shared/connection.ts`                | 144   | the voice-and-notice handoff rules a tab follows when it becomes the speaking tab                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `apps/web/src/app/layout.tsx`                      | 35    | Root layout: `lang`, the title template, no analytics and no web fonts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/app/page.tsx`                        | 21    | `/` — page metadata + the Live board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/app/modes/page.tsx`                  | 12    | `/modes` — page metadata + the Modes board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/app/voice/page.tsx`                  | 12    | `/voice` — page metadata + the Voice board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/app/record/page.tsx`                 | 12    | `/record` — page metadata + the Record board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/app/ring/page.tsx`                   | 12    | `/ring` — page metadata + the Ring board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/app/setup/page.tsx`                  | 12    | `/setup` — page metadata + the Setup board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/app/diagnostics/page.tsx`            | 12    | `/diagnostics` — page metadata + the Diagnostics board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/app/talk/page.tsx`                   | 12    | `/talk` — page metadata + the Talk board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/app/globals.css`                     | 680   | Tailwind v4 entry: `@theme` design tokens (colours, radius, `hud:` breakpoint, fonts) + `@layer base` accessibility rules. Component styling is utility classes in the TSX (D29)                                                                                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/app/translate/page.tsx`              | 12    | `/translate` — page metadata + the phone translation board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/app/conference/page.tsx`             | 12    | `/conference` — page metadata + the continuous conference board                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/src/app/conference/[channel]/page.tsx`   | 25    | `/conference/<channel>` — the one language a second screen shows, addressed by its channel so the address can be handed over and reloaded                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/web/src/components/app-shell.tsx`            | 126   | the frame every page renders in: brand, tagline, status bar, nav rail, the page's `<h1>` and subtitle, the notice list                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/components/nav.ts`                   | 203   | `NAV` — every section with its rail label, its subtitle and its group (the screen / an activity / this machine); `railSections()` lists all of them and marks the one whose feature this server closed (the pages are prerendered, so a runtime answer may change a row’s look, never which rows exist); `isActive()` and `sectionFor()` mark where you are. The rail, the `<h1>` and every page `metadata` come from this one list                                                                                                                                                        |
| `apps/web/src/components/status.ts`                | 273   | `statusItems()`: server state → the pills the bar shows, in order, each with the tone it carries and, for a pill that reports a changeable setting, the page that owns it; `modeLabel()` and `languageLabel()`; `PITCH_CLAIMS` and the action that proves the one the picture on screen supports                                                                                                                                                                                                                                                                                           |
| `apps/web/src/components/status-bar.tsx`           | 106   | the bar that is always on: pills for the state a person cannot hear, each setting pill a link to the page that changes it, plus Start/stop, Describe now and this tab's voice                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/pitch-strip.tsx`          | 72    | the three claims an audience can check on the spot, and the one action that turns the picture on screen into a sentence                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/components/ui.tsx`                   | 147   | `Section`, `Switch`, `Stat`, `Pill`, `Note`, the notice list, `field()` — the frame every card and row uses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/components/prompt-card.tsx`          | 123   | The one card shape every editable rule uses, so a rule on Setup and a rule on `/conference` behave the same: the box is seeded with what is in force, saving sends the text, empty text hands the rule back to the one this build ships with                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/components/controls.tsx`             | 265   | Start/stop, describe now, the voice switch and the question box — the run-state controls the bar and the pages share                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/settings-cards.tsx`       | 818   | every setting as a card that posts a command and shows the server's answer or its reason: source and device, model and address, interval and hazard check, repeat rule, language, vowelling, speech, record, stored values. Each one is used on the page whose feature it changes                                                                                                                                                                                                                                                                                                          |
| `apps/web/src/components/boards/live.tsx`          | 102   | `/`: the pitch strip, the picture and its sentence, the question, the modes drawn as the ring, the last exchange when a conversation is open, the newest rows and what was discarded                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/boards/modes.tsx`         | 51    | `/modes`: the modes drawn as the ring, each card saying what it asks for and when it stays quiet, then the pace of the loop and the repeat rule                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/src/components/boards/voice.tsx`         | 162   | `/voice`: speaking in this browser, the languages this model answers in, the voices it has, Arabic vowelling                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/components/boards/record.tsx`        | 31    | `/record`: the record switch and cap, why frames are dropped, the browser over the stored rows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `apps/web/src/components/boards/ring.tsx`          | 40    | `/ring`: which ring this browser reads, its map, the last keys it received                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/boards/setup.tsx`         | 75    | `/setup`: source and device, model and address, what this machine stores, the endpoint token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/components/boards/diagnostics.tsx`   | 151   | `/diagnostics`: the environment check, the counters, the running configuration, the debug log                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/boards/talk.tsx`          | 437   | `/talk`: the switch, the two languages, the models (hearing, writing, and the optional one that names a language), the microphone and the typed sentence, the exchange list with its own clear button, and the plain words for a server that does not do conversations                                                                                                                                                                                                                                                                                                                     |
| `apps/web/src/components/caption-card.tsx`         | 74    | The sentence itself — the point of the app                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/boards/translate.tsx`     | 416   | `/translate`: the phone shape of the same conversation — a screen split so the far speaker is on top in larger type, one big press-to-talk button, the sentence typed or corrected before it is spoken, and the button that asks for one sentence of text                                                                                                                                                                                                                                                                                                                                  |
| `apps/web/src/components/boards/conference.tsx`    | 788   | `/conference`: the room that never stops — start it with the room's variety and the languages worth reading, follow one channel, decide whether this browser speaks. The captions are a table: a row per part of the room with the time it was said, the words as the room said them first, then their standard form and one column per language, each column named for what it holds and linking to its full-screen page. The segment and gap lines explain a silence, and one card counts and erases what was kept. Follow and speak are this browser's own choice, not a server setting |
| `apps/web/src/components/ring-pad.tsx`             | 335   | the picker drawn in the ring's own positions: the front, the gear and the top surface stacked in that order, each button a cell, its two letters in the tooltip and the accessible name only. The microphone cell appears with the conversation, and what it says depends on whether a sentence is being held                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/ring-layout.ts`           | 197   | where the ten buttons sit, the order the page lists the three groups in, and what each one is to this app — the ten include the one button that opens the microphone — and the letters the map in force names them by. The arrangement behind the pad, not a setting any host stores                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/frame-view.tsx`           | 131   | thumbnail + an honest "what is happening right now" line, the meta line, the frame counter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/health-panel.tsx`         | 95    | `HealthReport` rendering                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/components/stats-strip.tsx`          | 116   | the counters and latencies on `/diagnostics`, including why the browser knows what the engine counted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/discarded-card.tsx`       | 70    | why frames were dropped, from `stats.discarded`, on `/record`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/history-panel.tsx`        | 188   | the newest rows on `/`: last picture plus the latest answers, each linking to its row on `/record`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/exchange-card.tsx`        | 95    | one exchange as two lines — what was said and what it came back as — each marked with its language, direction following the line, and the reason printed when a turn stayed quiet. `farFirst` puts the speaker the listener is not on top and sets that line larger; `bigRole` is the larger label the phone page asks for                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/history-browser.tsx`      | 329   | the `/record` list and detail: thumbnails, mode and outcome filters, "Older" paging, the exact prompt that was sent                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/remote-panel.tsx`         | 100   | the ring as words on `/ring`: the map, the codes this browser received, what it cannot do here, and the fact that the setup is holding the keys right now                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/web/src/components/remote-settings-form.tsx` | 301   | the ring setup on `/ring`: name a button by pressing it, then the profile, the logger, and the same map as text under Advanced, with its line errors and unavailable commands                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/remote-learn-form.tsx`    | 162   | one step of the naming session on the screen and out loud: the question, its answers, focus on the question                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web/src/components/remote-learn.ts`          | 395   | The naming session as a state machine — press, name, short or held, saved — with the words each step says; every binding is written into the map text itself, so no second copy of a mapping exists                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/use-hud.ts`               | 1012  | The only component that talks to the server: EventSource, reconnect, commands, speech, thumbnails, keyboard shortcuts, the ring bridge, and the microphone — it owns `useTalk()`, so a ring press can start a turn from any page, and it keeps the last exchange for Live. It also holds the session block: the four `session*` events, the room state and the setters the `/conference` page drives                                                                                                                                                                                       |
| `apps/web/src/components/use-history.ts`           | 114   | `useRecentHistory()` for the panel, `useHistoryBrowser()` for the paged list; both follow `stats.stored`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/src/components/use-talk.ts`              | 359   | The microphone: `getUserMedia`, the live level, silence and the 12 s cap, the `multipart/form-data` POST, the phases (`off` / `idle` / `listening` / `sending`) the ring reads, and the release on switch-off and page hide. Held by `useHud`, so a ring press works from any page                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/use-room-audio.ts`        | 424   | The room microphone: `getUserMedia`, a `ScriptProcessorNode` reading raw PCM, and a bounded send loop to `POST /api/session/audio` with a sequence number, so a dropped request shows as a gap rather than a wrong caption. Stops on unmount; a background tab keeps sending, and a stalled audio clock is reported and prodded (`room-audio-stall.ts`)                                                                                                                                                                                                                                    |
| `apps/web/src/components/use-transcript.ts`        | 81    | The exchange list: turns this page watched happen merged with the stored page, newest first, per exchange — a witnessed turn is never refetched, because the server writes the row after it answers                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/read-press.ts`            | 133   | What one press of "Read this" waits for: the caption that answers it, the deadline, the four ways a press can end and the plain words for each, said per frame source                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/use-sources.ts`           | 56    | `useSources()`: load, apply a command, adopt the server's response                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/use-remote.ts`            | 524   | Ring bridge: the controller, `keydown`/`keyup`, the media-session buttons handed to the naming session while it waits, the `tick()` timer, decisions sent to the existing HUD callbacks, the key log, the map in force for a page that draws the ring, and `webRemoteCapabilities()` — whether this browser can open a microphone                                                                                                                                                                                                                                                          |
| `apps/web/src/components/history-api.ts`           | 99    | typed `fetch` of the three history endpoints; no component calls `fetch` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/src/components/sources-api.ts`           | 34    | typed `fetch` of `/api/sources`; no component calls `fetch` itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/components/remote-keys.ts`           | 279   | Pure key facts → remote input: who owns a key (focus, text field, the page's own shortcuts), and the display name the log prints                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/components/use-key-capture.ts`       | 155   | One question, every key: a capture-phase listener that takes the press before the page or the ring sees it, and the media-button hand-off, with a holder count a key handler reads synchronously                                                                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/components/remote-settings.ts`       | 125   | The per-browser choice in `localStorage` (`privatic.remote`): profile, key logger, custom map                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/conference-channels.ts`   | 110   | The channel list the conference page draws, apart from React so it can be tested: one option per language worth offering, the room's own words first and its standard form next, and the short label a column header or the follow list shows. A dialect room never offers its standard variety twice                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/room-audio-stall.ts`      | 94    | when a room that is being sent counts as gone quiet, apart from the DOM so it can be tested: three seconds with no audio is a stall, the page is told once, the browser is nudged on a cooldown while it stays quiet, and returning audio clears the warning. A background tab is not a stall (D51)                                                                                                                                                                                                                                                                                        |
| `apps/web/src/components/conference-settings.ts`   | 112   | The per-browser session choice in `localStorage` (`privatic.conference`): which channel this tab follows and whether it speaks. Deliberately not in the settings database — one shared row would let a listener change what every listener hears                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/components/conference-viewer.tsx`    | 303   | the screen a second display shows: one language, no shell and no rail, the newest sentence large, whether this browser says it out loud, and the address to paste into the other screen. The room's microphone deliberately stays on `/conference` — two tabs sending one room would feed the session every sentence twice                                                                                                                                                                                                                                                                 |
| `apps/web/src/components/caption-lines.ts`         | 84    | the caption table's grouping, apart from React so it can be tested: the captions of one part of the room become one row (ordered by segment, since several parts share a start time when the room talks over a silence), a gap takes the middle of the range it covers, and the words as heard lead the columns                                                                                                                                                                                                                                                                            |
| `apps/web/src/components/speech.ts`                | 272   | `speechSynthesis` wrapper: `speak()` and its priority ladder, the per-browser voice choice and its own persistence, `turnSpeech()` — the two lines of one exchange, each read in its own language, no pinned voice — `captionSpeech()` — one caption of the room, read only when this browser follows that channel and asked for speech — `voiceState()` / `pauseSpeech()` / `resumeSpeech()` for the ring, `speakableLanguages()` for the picker                                                                                                                                          |
| `apps/web/src/components/cue.ts`                   | 216   | Three short WebAudio tones plus `navigator.vibrate` where it exists; a browser with neither still answers in the log                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/labels.ts`                | 314   | Source/model display names, `SHORT_NAMES`, the record time labels (`entryTime`, `spokenTime`), `turnLines()` (one exchange as two lines of text, for a reader and for a name), `lineOrder()` (the same two lines in the order a page shows them), `TURN_OUTCOME_LABEL` for the four states a turn can end in, and the session labels: `captionOutcomeLabel()`, `segmentOutcomeLabel()`, `gapReasonLabel()`                                                                                                                                                                                 |
| `apps/web/src/app/api/state/route.ts`              | 18    | Full state snapshot for the initial render                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/app/api/events/route.ts`             | 70    | SSE stream: initial `state`, then live events, 15 s heartbeat (D23)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `apps/web/src/app/api/frame.jpg/route.ts`          | 27    | Latest thumbnail as `image/webp`, long private cache                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/app/api/health/route.ts`             | 21    | `?refresh=1` bypasses the cache                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/src/app/api/sources/route.ts`            | 23    | GET `SourcesDto`: live runtime values, the camera list and the model list, in one response                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/app/api/command/route.ts`            | 38    | `POST` → `validateCommand()` (Zod `commandSchemas`) → session action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/app/api/history/route.ts`            | 44    | GET `/api/history` page: id, time, mode, outcome, text, latency and the stored-row count; filters `mode` / `outcome` / `before` / `limit`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/web/src/app/api/history/[id]/route.ts`       | 34    | one stored analysis, including the verbatim `system` + `prompt` that produced it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/app/api/history/[id]/image/route.ts` | 38    | the stored picture as `image/webp`, long private cache; 204 when there is none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `apps/web/src/app/api/talk/route.ts`               | 127   | `POST` `multipart/form-data` — an `audio` file or a `text` field — → one turn. Same-origin only, a 2 MB cap on a recording (413 above it), a typed sentence cut to 2000 characters. The turn's **state** is in the response; the two sentences are not: they arrive as a `turn` event, so no tab reads an exchange twice. 200 / 400 / 403 / 409 / 413 / 502                                                                                                                                                                                                                                |
| `apps/web/src/app/api/turns/route.ts`              | 39    | GET `/api/turns` page of stored exchanges (`turns` + `total`), filters `before` / `limit` (1–500); 404 with an explanation when there is no record                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/app/api/session/audio/route.ts`      | 104   | `POST` `application/octet-stream` — one raw 16 kHz mono PCM block of the room — pushed into `ContinuousSession.pushAudio()`. Refused when the session is off or the room has no microphone                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/src/app/api/captions/route.ts`           | 46    | GET `/api/captions` page of stored captions (`captions` + `total`), newest first, filtered by `limit`, `offset`, `outcome`, `channel` and `since`; a row per channel per part of the room, including a caption that fell back to the words as heard, so a reader can see a channel fail instead of guessing from a missing row                                                                                                                                                                                                                                                             |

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

POST /api/session/audio?... → { ok: true, accepted } (application/octet-stream: raw 16 kHz mono PCM)
GET  /api/captions    → CaptionPageDto              (stored captions + filters)
```

`POST /api/talk` is not JSON: a recording is a file, so the body is
`multipart/form-data` with one `audio` part or one `text` part. It waits for the
turn and answers with its **state** — `turn`, `silent`, `busy`, `refused` or
`failed` — and never with the sentences. Those come back over `/api/events` like
every other outcome, so a tab that is showing the conversation sees the exchange
exactly once whichever way it was opened, and a second tab sees it too (D43).

`POST /api/session/audio` is the other non-JSON route, and the only one called many
times a second. Its body is raw 16 kHz mono signed 16-bit PCM — the samples the
capture hook resampled, with no container — because `MediaRecorder` emits Opus or
AAC on a schedule no caller controls, and a stream that has to keep up with a
person talking cannot afford one decoder per browser. The route takes the samples,
answers `200` with nothing but an acknowledgement, and never waits for a model:
captions reach every page as `sessionCaption` events, so a body that carried them
would show the presenter their own sentence twice.

`ServerEvent` is a tagged union:
`state | mode | language | caption | silent | discarded | turn | sessionCaption |
sessionSegment | sessionGap | session | stats | frame | log | health`. The four
`session*` events are the continuous room: one caption per utterance, the state of
the segment being bounded, a gap (a dropped chunk, a stage over budget, a refused
rewrite) that explains a silence, and the room's own state after a change.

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
  | { type: 'talkLanguageModel'; model: string }
  | { type: 'talkSpeakTheirs'; on: boolean }
  | { type: 'sessionStart'; variety: VarietyId; channels: string[] }
  | { type: 'sessionStop' }
  | { type: 'sessionChannels'; channels: string[] }
  | { type: 'sessionClear' }
  | { type: 'clearTurns' }
  | { type: 'resetSettings' };
```

The commands after `health` are the ones the CLI sets with a flag before
startup. Here they change the running engine in place (§5), so trying something
never means restarting the demo. `GET /api/sources` answers both halves the
pages need in one request — the cameras and models the machine can offer, and
what the engine is using right now. Every command is written to the settings
file, so the next start of either host begins from what you chose;
`authorization` is the one exception: a secret is never stored. The `talk*`
commands are the conversation: the page's switch, the pair of languages,
the models the turn names, and whether the other person's sentence is read aloud.
The `session*` commands are the room: start it with the variety the room is
speaking and the channels worth reading, stop it, change the channels while it
runs, or erase what it stored. A channel is named by its id alone (`ar` is the words
as heard, `ar!` their standard form) and the server derives the variety and the mode
from it — the id is what every caption is filed under. The room's variety does not change under a running
session: captions before the change would be standardised from a different
declaration than the ones after it. Four things can be erased and each has its
own button, because they are four different fears: `clearRecord` the analysed
frames, `clearTurns` the spoken exchanges, `sessionClear` the room's captions,
`resetSettings` the whole setup.

The history, turns and captions endpoints are **not** part of `ServerEvent` and the
browser does not subscribe to them. A panel is collapsed, so pulling it on demand is
cheaper than pushing it: `stats.stored` already rides every event, and a panel
reloads its list when that number changes. A turn is the exception in one
direction — an exchange is pushed, because a person who pressed a button is
waiting for it, and `/api/turns` exists for a tab that opens afterwards. The
newest exchange is process memory, so after a restart Live shows nothing until
the next turn while `/talk` rebuilds the whole conversation from the file. A
conference page keeps only the last few sentences in the tab — an hour of a talk
does not belong in browser memory — so everything older is in the record alone, and
`/api/captions` answers it paged by an `offset` a reader walks backwards through. Each endpoint answers `404` with an
explanation when nothing is being kept.

Two rules learned the hard way:

- **Every event carries live `stats`.** `state.settings.*` is _configuration
  captured at startup_; `stats.*` is the live truth, and `stats.runtime` (a
  `RuntimeDto`) holds the values the user can change while the app runs: source
  kind, device, interval, model, Ollama URL, hazard frequency, dedup, recording,
  the conversation (`talk`: whether it is allowed here, whether this page
  switched it on, the two languages, and the models the turn names) and the room
  (`session`: whether it is running, the variety it is reading, the channels, the
  models it uses and the counters). Which channel this browser follows and whether
  it speaks are deliberately **not** in `RuntimeDto` — they live in that browser's
  `localStorage`, because one shared row would let a listener change what every
  listener hears.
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
and the conversation's two languages and its models; a command updates it and
then repairs the engine in place —
`setSource()` reopens only the frame source and keeps the frames already
analysed, `updateVision()` rebuilds the Ollama client, and the record opens or
closes without touching the loop. If a new source cannot start, the previous one
is reopened, so a failed switch never leaves a running session without frames.
A `Conversation` is built from those values on the first turn and rebuilt when
any of them changes: the pair is what every answer is checked against, so a turn
must not be answered by a model the page stopped naming. The `ContinuousSession`
sits beside it on the same object — one room per process, not one per tab, because
the room is a property of the place, not of the person looking at it: every tab
sees the same captions and each chooses which one to follow. Starting or stopping
it never touches the engine or the camera.
The web build log prints an `Instrumentation:` block listing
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

| Target                                  | Frame source                                                                              | Speech and hearing                                                                                                                                                                                                                                                        | Host UI                                | Status                                                                                                                                     |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS / Linux terminal                  | `webcamSource` (ffmpeg)                                                                   | `say` / `espeak-ng`; no microphone — a conversation needs the CLI to record, which it does not do yet                                                                                                                                                                     | CLI + ANSI                             | shipped                                                                                                                                    |
| Windows terminal                        | `webcamSource` (dshow)                                                                    | PowerShell / SAPI; same, no microphone                                                                                                                                                                                                                                    | CLI + ANSI                             | shipped (by construction)                                                                                                                  |
| Browser (any OS, incl. mobile browsers) | the **server's** source; the browser shows thumbnails                                     | `SpeechSynthesis`, plus `getUserMedia` → `POST /api/talk` for a conversation and `getUserMedia` → `POST /api/session/audio` for a room that never stops; a page with no microphone can still hold one (`/translate`) or read one (`/conference`)                          | React HUD + `/talk`                    | shipped                                                                                                                                    |
| iOS / Android                           | `AVCaptureSession` / `CameraX` → a `FrameSource`                                          | `AVSpeechSynthesizer` / `TextToSpeech`, plus the microphone → `Conversation.submit({ audio })`, and a continuous PCM feed → `ContinuousSession.pushAudio()`; a recorder that already yields 16 kHz mono PCM skips `decodeToWav16kMono()` and feeds the segmenter directly | SwiftUI / Compose over the same events | needs `FrameSource` + `SpeechEngine` + a recorder; the engine, prompts, dedup, hazard logic, conversation and session are reused unchanged |
| smart glasses / embedded                | the device camera through a `FrameSource` over `FfmpegStreamSource` (or a native grabber) | any `SpeechEngine`; a microphone only if the device has one to offer                                                                                                                                                                                                      | minimal HUD or audio only              | needs a source implementation; the engine is unchanged                                                                                     |
| cloud / multi-user                      | any source                                                                                | any engine                                                                                                                                                                                                                                                                | web host behind a real login           | needs auth + one session per user (M6)                                                                                                     |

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
