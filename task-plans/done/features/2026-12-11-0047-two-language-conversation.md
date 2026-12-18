---
created: 2026-12-11 00:47
edits:
  - date: 2026-12-18 07:12
    author: '[AI: Copilot SDK]'
---

# Two-language conversation (spoken translation)

## Objective

Two people who do not share a language stand in front of one PrivaticEye. One speaks; the
other hears and sees the same sentence in their own language, about a second later. The
whole exchange is written to the local record, and a new page shows the full conversation.

What changes for a blind user: today the app only answers questions about a scene. A
stranger speaking is not a scene. This gives them a voice that carries across a language
barrier, still on the same laptop, still with no account and no cloud call.

## Why this is not an `AssistMode`

The six modes in `MODES` (`packages/core/src/vision/prompts.ts`) all share one shape: a
camera frame goes in, one sentence comes out, the engine loop runs them on a timer, the
deduper mutes repeats. A conversation has no frame, no timer, and no repeat to mute — a
reply is never a loop. Adding a mode would force the engine to run something that has no
frame, and would add `if (mode === …)` branches in both hosts, which AGENTS.md forbids.

So the feature is a second capability next to the engine: a new core module, its own
settings keys, its own SSE event, its own page. The engine is not changed.

## Requirements (contract)

| #   | Requirement                                                 | Evidence it is met                                                                           |
| --- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| R1  | Speech goes in; the same sentence in the other language out | `/talk` page: press, speak, both lines appear                                                |
| R2  | Both directions, chosen language pair, no fixed pair        | the two languages are two settings; a press works in either one                              |
| R3  | Local only — no cloud API, no account, no telemetry         | every request goes to the Ollama endpoint the setup already names                            |
| R4  | A page with the whole conversation                          | `/talk`: newest first, paged, survives a reload                                              |
| R5  | The last exchange is on Live                                | one card on `/`, read back after a reload                                                    |
| R6  | Usable without sight                                        | a ring button starts and stops a turn; every state change is spoken or announced             |
| R7  | Nothing the model "thinks" may be spoken or shown           | the text path uses the same strip floor as `OllamaVision` (`docs/DESIGN-DECISIONS.md` D3/D4) |
| R8  | A broken conversation never breaks an analysis              | separate module, separate table, one shared warning line                                     |

## Non-goals

- No streaming ASR and no full-duplex (both people at once). One turn at a time.
- No speech synthesis in core. Hosts speak, as they do today.
- No saved audio. The record keeps text, not recordings.
- No CLI host in this pass. The core module is host-agnostic; a port adds the mic later.
- No new runtime dependency anywhere.

## Verified on this machine (2026-12-11)

All of these were measured, not assumed. Ollama 0.40.21, `http://127.0.0.1:11434`.

| Fact                                                           | Result                                                                                        |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `POST /api/transcribe`                                         | **does not exist** — `404 page not found`                                                     |
| `POST /v1/audio/transcriptions` (OpenAI-compatible, multipart) | **works** — `{"text":…,"segments": […],"language":…}` with `response_format`                  |
| `POST /v1/audio/translations`                                  | works, English only (`{"task":"translate","text":…}`)                                         |
| Which models accept audio                                      | `gemma4:e4b` yes; `qwen3-vl:2b-instruct` → `400 "…" does not support audio input`             |
| `GET /api/tags` `capabilities`                                 | reports `audio` for `gemma4:e4b`, so the picker can filter on it                              |
| Warm transcribe latency (`gemma4:e4b`, 3.4 s clip)             | 0.13–0.41 s (first call after load: 5.9 s)                                                    |
| Warm text call latency (`gemma4:e4b`, 7 tokens)                | 0.14 s                                                                                        |
| Transcription accuracy on `say`-generated clips                | English, Turkish and Arabic all correct                                                       |
| Translation by the **vision** model (`qwen3-vl:2b-instruct`)   | **unusable** — `Eczane nerede?` → `أينarmacy؟`; `أين أقرب صيدلية؟` → a wrong Turkish sentence |
| Translation by `gemma4:e4b`                                    | 5/5 correct and natural, including `أين أقرب صيدلية؟` → `En yakın eczane nerede?` and back    |
| macOS voices for the two languages                             | `Yelda tr_TR`, `Majed ar_001` exist, so both directions can be produced                       |

Three consequences, and they drive the whole design:

1. The transcription call is the OpenAI-compatible multipart endpoint, not an Ollama-native
   one. Nothing in the repo speaks multipart today.
2. **The vision model must not be the translator.** It is small and it garbles Arabic and
   Turkish. A separate text model is a requirement, not an optimisation.
3. One model does both jobs well here: `gemma4:e4b` (9.46 GB, already pulled). The default
   for both talk settings is that model, and the health check says so when it is missing.

## Key decisions

| Decision                                                        | Why                                                                                                                                                                                                                                                                                    | Alternative considered and rejected                                                                                                                                                 |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser microphone, decoded server-side, transcribed locally    | The browser already holds the microphone and permission. The terminal has no capture path and no `mic` capability.                                                                                                                                                                     | Web Speech API — sends audio to Google on Chrome, fails R3. Typed-only — fails R6.                                                                                                  |
| A `Conversation` module in core, not a mode                     | See "Why this is not an `AssistMode`" above.                                                                                                                                                                                                                                           | A seventh `AssistMode` — would force a frame-shaped loop and host branches.                                                                                                         |
| Second SQLite **table** in `packages/history`                   | `History.record()` trims `records` against one shared `maxRows` on **every insert** (`recorder.ts:327`). Turns in the same table would evict frame analyses, images included, and vice versa. `records` columns and `HistoryQuery` are frame-shaped (`mode`, `question`, `has_image`). | A `packages/conversation` package — one more package, one more file, and the setup stays in `packages/settings` either way. A new `outcome` kind in `records` — hits the same trim. |
| Language direction is decided per turn                          | On the web one browser holds one microphone, so either person may speak.                                                                                                                                                                                                               | A per-press direction switch — a blind user cannot see or reach for it reliably.                                                                                                    |
| Arabic output goes through the existing tashkeel pass           | `addTashkeel()` exists for exactly this reason: a voice reads unvowelled Arabic wrongly. A translated Arabic reply has the same problem as a described scene.                                                                                                                          | Speak it as written — the reason `vision/tashkeel.ts` exists says this is not good enough.                                                                                          |
| The mic is armed once by a real press, then the ring can use it | `getUserMedia` needs the page's permission first. A ring press before that has nowhere to record to.                                                                                                                                                                                   | A ring press that opens the permission prompt — it cannot be answered without sight.                                                                                                |
| Two model settings (speech + text), both default `gemma4:e4b`   | Verified: one model does both, the vision model does not translate.                                                                                                                                                                                                                    | Reuse `model` — verified to produce garbage. One setting for both — blocks the cheaper split where the audio model differs from the translator.                                     |

## Data contract

Declared once in `packages/core/src/types.ts`, exported through `@web3web4/privatic-core/types`.

```ts
/** One exchange: what was said, in what language, and what it became. */
export interface ConversationTurn {
  id: string;
  at: number;
  from: SpokenLanguage;
  to: SpokenLanguage;
  input: 'voice' | 'text';
  /** What was said, in `from`. */
  heard: string;
  /** The translation, in `to`. '' when the turn produced nothing. */
  said: string;
  heardMs: number;
  saidMs: number;
  outcome: 'said' | 'silent' | 'error';
  /** Explained, redacted, and safe to show or speak. */
  error?: string;
}
```

`packages/remote/src/types.ts`:

```ts
export type RemoteCommand = … | 'talk';            // start, or stop while listening
export interface RemoteCapabilities { …; mic: boolean }
```

## Build order

Each phase ends green on its own package tests plus `node packages/cli/dist/main.js --demo
--once --plain --mute`.

### Phase 0 — shared Ollama helpers (`packages/core/src/llm/`)

`vision/ollama.ts` holds four pure pieces that a second client needs and nothing outside
core imports today (verified by grep): `redactEndpoint`, `redactSecrets`, `isReasoningModel`,
`REASONING_VARIANTS`, and the local-endpoint rule inside `authHeader()`.

- New `llm/endpoint.ts`: those five, unchanged, plus `authHeaders(token, baseUrl)`.
- `vision/ollama.ts` imports them and re-exports nothing. Update the importers —
  `packages/core/test/ollama.test.ts` only.
- **Not** shared: the request and response handling. `OllamaVision` carries the D3/D4 traps
  and the whole assistive path depends on them; a shared client would put both features in
  one blast radius for no user-visible gain. The new text client repeats the floor rules and
  a test in each file locks the same behaviour for both.

Depends on: nothing.

### Phase 1 — audio in (`conversation/audio.ts`)

Browsers send `audio/webm;codecs=opus` (Chrome, Firefox), `audio/mp4` (Safari) and
`audio/ogg` — never a format Ollama's decoders are known to take. So the server normalises.

- `decodeToPcmWav(bytes, mime): Promise<Uint8Array>` → ffmpeg `pipe:0 → pipe:1`,
  `-f lavfi -i anullsrc` silence-padded, `-ar 16000 -ac 1 -f wav`. `findFfmpeg()` from
  `sources/ffmpeg.js` already resolves the binary (it is not on `PATH` on this machine).
- A WAV/PCM input is passed through when the header says 16 kHz mono s16le, so the path
  works on a machine with no ffmpeg and a test needs no binary.
- `MAX_UPLOAD_BYTES` and `MAX_SECONDS` guards, both stated in the error text.
- Errors go through `explainError()`, the ffmpeg path is redacted like the camera path.

Depends on: nothing. Tests: the pass-through sniffer, both guards, the argv ffmpeg would
run, a real decode when ffmpeg is present (skipped otherwise, like `sources/ffmpeg.test.ts`).

### Phase 2 — speech to text (`conversation/transcribe.ts`)

```ts
export interface Transcript { text: string; ms: number; model: string }
export interface SpeechToText {
  readonly model: string;
  transcribe(audio: Uint8Array, opts?: { language?: string; signal?: AbortSignal }): Promise<Transcript>;
}
export class OllamaTranscribe implements SpeechToText { … }
```

- `POST {base}/v1/audio/transcriptions` with a `FormData` body: `model`, `file` (a `Blob`
  named `speech.wav`, type `audio/wav`). `Authorization` only through `authHeaders()`.
- No `language` by default: the server detects, and forcing the wrong language corrupts the
  text. The field is there for a caller that already knows.
- Response is read as `{ text }`; empty or whitespace-only text is a `silent` turn, not an error.
- `listModels()` in `vision/ollama.ts` gains `audio: boolean` from `/api/tags`
  `capabilities`, so a host can offer only models that accept audio. `ModelInfo` grows the
  field; `apps/web/src/server/session.ts`'s `sources()` passes it through and the pickers use it.

Depends on: Phase 0. Tests: fetch stub — form fields, localhost sends no `Authorization`,
a non-localhost endpoint sends the token, `400 … does not support audio input` becomes a
one-line explanation, a timeout aborts, empty text is `silent`.

### Phase 3 — detect and translate (`conversation/translate.ts`)

- `detectLanguage(text, candidates)` — Arabic script is decided locally (exact and free);
  anything else is one short text call: answer with the code of the language this sentence is
  in, from these two, nothing else. An answer outside the two candidates falls back to the
  configured other-language and logs at debug.
- `translate(text, from, to)` — system prompt in the house style: translate one spoken
  sentence, write only the translation in `<to>`, never answer it, never explain it, never
  add anything. `temperature: 0`, `num_predict` capped, `think: false` for known thinkers,
  the thinking strip from Phase 0, and `logger.debug` showing only the first 80 characters.
- Output guards, each one a test: empty; unchanged text (the model echoed); letters from the
  wrong script, reusing `isScriptContaminated()` from `vision/prompts.ts`; longer than the
  input by more than a fixed factor (the model started a conversation).
- `PREFERRED_TALK_MODEL = 'gemma4:e4b'` next to `PREFERRED_MODEL`.
- The capability table in `audio/languages.ts` gains a translation column or a
  `translationSupport(model)` helper: the same problem shape as `modelLanguageSupport()` —
  a static table so a weak model is not silently chosen. Measured: `gemma4` known-good for
  en/tr/ar; `de` untested, marked as such.

Depends on: Phase 0. Tests: the four guards, the detect short-circuit for Arabic script, the
prompt carries both language names, a thinking payload returns only the answer.

### Phase 4 — `Conversation` (`conversation/conversation.ts`)

```ts
new Conversation({ stt, text, myLanguage, theirLanguage, tashkeel?, vowellingModel? })
```

- `turn(audio)` and `sayText(text, language)`; both end in one `ConversationTurn`.
- Extends `Emitter` from `events.js` and emits `turn`, `silent`, `error`, `status` — the same
  event vocabulary as `Engine`, so a host handles both the same way.
- Direction: transcribe → `detectLanguage` against the two configured languages → the
  translation goes to the other one. A detected language equal to both (the pair is the same
  language, which the page must not allow) is an error, not a silent turn.
- Arabic is vowelled before it is returned, through `addTashkeel()`, only when the output
  language is Arabic.
- One turn at a time. A second call while one runs is refused with a `status` notice; there
  is no queue, because two people talking over each other is not two turns.
- No dedup, on purpose. `pipeline/dedup.ts` exists to stop a narration loop; a reply that is
  said twice was still asked for.
- Core never speaks and never prints. It records nothing itself: it emits, like `Engine`.

Depends on: Phases 1–3. Tests: fake `SpeechToText` + fake text model — both directions, the
refusal while busy, the tashkeel hook only for Arabic output, a failed translation still
emits a turn with `outcome: 'error'` and the source text, an empty transcript is `silent`.

### Phase 5 — the record (`packages/history`)

```sql
CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  from_lang TEXT NOT NULL,
  to_lang TEXT NOT NULL,
  input TEXT NOT NULL,
  heard TEXT NOT NULL,
  said TEXT NOT NULL,
  heard_ms INTEGER,
  said_ms INTEGER,
  outcome TEXT NOT NULL,
  error TEXT
);
CREATE INDEX IF NOT EXISTS turns_at ON turns(at DESC);
```

- `recordTurn()`, `listTurns({ limit, before })`, `countTurns()`, `clearTurns()`.
- `recordTurn()` trims `turns` against `maxTurns` (default 2000). `record()` keeps trimming
  `records` against `maxRows`. Neither can evict the other — that is the point of the table.
- `prune()` deletes from both tables by age, so "older than N days" means the same thing twice.
- `clear()` still clears `records` only; the `/talk` page owns `clearTurns()`. One page owns
  its own data, the same rule the settings pages follow.
- `HistoryStats` gains `turns`. `count()` stays records-only so the badge on Record means
  analyses.
- `packages/history/README.md` and the package docstring widen from "every processed frame"
  to frames and turns: one file, one place to find out what happened.

Depends on: Phase 4's `ConversationTurn`. Tests: both tables in one file, the eviction
regression (many turns leave every record row and its image intact), paging, `clearTurns`
leaving records, `prune` reaching both tables.

### Phase 6 — the web host

- `shared/protocol.ts`: `ConversationTurnDto`, `ServerEvent` gains `turn`, `RuntimeDto` gains
  `talk: { state: 'off' | 'armed' | 'listening' | 'working'; my: SpokenLanguage; their:
SpokenLanguage; speechModel: string; textModel: string; voiceForTheirs: string }`. The
  status line and both boards read `stats.runtime.talk`, never `state.settings`.
- `server/settings.ts`: `talk.enabled` (default **false** — a microphone is never on by
  default), `talk.myLanguage` (default: `language`, the machine's own), `talk.theirLanguage`,
  `talk.speechModel`, `talk.textModel`, `talk.speakTheirs`. Env names `PRIVATIC_TALK_*`, each
  with `.catch()` and a comment, as every other key there. `PRIVATIC_TALK=0` disables the
  page entirely, mirroring `PRIVATIC_HISTORY=0`.
- `app/api/talk/route.ts`: `POST` reads `request.formData()` — the one non-JSON route, so it
  carries its own size cap, a same-origin check, and a 409 when a turn is already running.
  A new `ClientCommand` for the settings and the erase action means four places in
  `server/http.ts`, all of them: the `commandSchemas` entry, the matching `commandErrors`
  message, the `validateCommand` case, and the `applyCommand` case.
- `server/session.ts`: builds the `Conversation` lazily on first use, forwards `turn` into
  the SSE fan-out and into `History.recordTurn()`, swallows every record failure as one
  warning line (D32), and puts `talk` in `WEB_CAPABILITIES` as `mic: true`.
- `app/api/turns/route.ts`: the paged conversation, same shape and 404-when-off behaviour as
  `app/api/history/route.ts`.
- `components/use-talk.ts`: `getUserMedia`, a `MediaRecorder` capture, a WebAudio RMS gate
  that ends the recording after ~700 ms of silence with a 12 s cap, the upload, and the
  append. Reuses the `storedRef` guard pattern from `use-history.ts` so a reload does not
  double-append.
- `components/boards/talk.tsx` inside `<AppShell>`: the two languages, the big Talk button,
  live rows newest-first, the erase action. `components/boards/live.tsx`: one "Last
  exchange" card with both lines.
- `components/nav.ts`: a `{ href: '/talk', title: 'Talk', sub: '…' }` entry; `labels.ts`
  owns every string; `globals.css` gets the row styles in the existing tokens.
- `tools/health.ts`: a `conversation` check — the speech model is installed and reports
  `audio`, the text model answers a translation probe, a voice exists for both languages.

Depends on: Phases 2–5. Tests: the DTO, the route's limits and origin rule, `turn` reaching
the SSE buffer and the store, the nav entry, the board's source shape, `labels.test.ts`, the
shell test for the new board.

### Phase 7 — the ring button (`packages/remote` + docs)

- `RemoteCommand` gains `'talk'`; `CUES.talk = 'command'`; `RING_COMMAND_KEYS`,
  `RING_DEFAULT_KEYS`, `RING_COMMANDS`, `ring-controls.ts` (the free centre-bottom cell),
  both profiles bind **`KeyO` + `KeyG`** — the one pair documented as never bound — and
  `mic: false` refuses the press with a reason instead of dropping it.
- `apps/web/src/components/use-remote.ts`: `mic: true` only while the page holds mic
  permission, so an unarmed page answers "arm the microphone first".
- `packages/cli/src/remote.ts`: `TERMINAL_CAPABILITIES.mic = false`; confirm `KeyO`/`KeyG`
  are free in `terminal-keys.ts` so a bound ring press is refused, not swallowed.
- `docs/RING-MAP.md`: the pair moves from "no button here can start a microphone" to a row
  that says what it does, and the host-support table gains the `mic` capability. The `O G`
  row in README section 3 and `ring-controls` follow.

Depends on: Phase 6. Tests: the pair resolves to `talk`, a half press does nothing, a bump
does nothing, `mic: false` refuses, `remoteControls()` lists Talk, `ring-layout.ts` places it.

### Phase 8 — docs and the last gate

`README.md` (the new page, its env vars, section 3 row), `docs/REQUIREMENTS.md` (capability +
acceptance criteria), `docs/ARCHITECTURE.md` (module map, and the porting table: a port
implements `SpeechToText` the way it implements `FrameSource`), `docs/SPEECH-LANGUAGES.md`
(a voice for the other language), `docs/DESIGN-DECISIONS.md` (the four decisions above as
D42+), `AGENTS.md` (the `packages/history` and `apps/web` lines, the docs map, the verified
numbers), `.env.example`. Then the full gate: `pnpm typecheck build lint format lint:md
test` and the smoke run.

## Acceptance criteria

1. `pnpm run once -- --demo --plain --mute` exits 0, and the six modes behave as before.
2. `/talk`, mic armed: speak English → within ~2 s the page shows the English line and the
   Turkish line, and the browser speaks the Turkish line.
3. The same, speaking Turkish: the English line is shown and spoken.
4. The same exchange is on `/` as one card, newest first, and both pages still show it after
   a reload.
5. `GET /api/turns?limit=20` returns the turns; the Record page's analysis count is
   unchanged by 100 turns — locked by the Phase 5 eviction test.
6. A turn with no audio model configured produces one explained line and never an unhandled
   rejection; the analysis loop keeps running while a turn is in flight.
7. `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md` all green;
   the new test total recorded here in the Outcome section.
8. One press of the ring's `KeyO`+`KeyG` pair starts a turn and the next press ends it, and
   on a page where the mic is not armed the press says so out loud.

## Open questions

1. **Language pair.** Proposed: both endpoints chosen freely from `SUPPORTED_LANGUAGES`
   (en, de, ar, tr). German is untested for translation on this machine; it ships marked
   untested rather than removed.
2. **Typing as an input.** A text box on `/talk` that skips the microphone makes the page
   work with no audio model and in CI. It is ~40 lines on the same translate path. Proposed:
   include it.
3. **Speaking the other person's language.** When the user speaks, the reply is in the other
   language and needs a voice for it, which may not be installed. Proposed: show the text
   large either way, and say so once when the voice is missing (`talk.speakTheirs`).

## Risks and mitigations

- **`gemma4:e4b` is 9.46 GB.** The page says what is needed and what is installed rather
  than failing at the first press. `PRIVATIC_TALK_MODEL` and `PRIVATIC_TALK_TEXT_MODEL` let a
  machine split the two jobs.
- **A microphone that answers any local page.** The server binds loopback, but no existing
  route checks `Origin`, so any page in a browser on this machine can already POST commands.
  The new route checks same-origin; the gap in the existing routes is filed to
  `task-plans/todo/scratch.md` rather than fixed here.
- **The first press after idle pays the model load** (5.9 s measured). The page warms the
  speech model when it is armed, the same trick the engine uses for the vision model.
- **ffmpeg is not on `PATH`.** `findFfmpeg()` already handles it; the WAV pass-through keeps
  the path testable without it.
- **Silence detection cutting a sentence short.** Tuned in the browser, bounded by the 12 s
  cap, and the Talk button ends a turn early.

## Outcome

Shipped on 2026-12-11. Every gate is green, and a real model pair carried a spoken turn on
this machine.

### What is in the tree

- **`packages/core/src/conversation/`** — `Conversation` (one input → one
  `ConversationTurn`), `language.ts` (script-first direction detection),
  `translate.ts` (the prompt, and the check an answer has to pass before it is spoken).
  Beside it: `llm/transcribe.ts` (`POST /v1/audio/transcriptions`), `audio/pcm.ts` (a
  browser recording → 16 kHz mono WAV), `vision/language.ts` and `tools/health.ts`
  extended. Runtime dependencies in core: still 1 (`sharp`).
- **`packages/history`** — the `turns` table (`user_version = 2`),
  `recordTurn` / `listTurns` / `countTurns` / `clearTurns`. `clear()` still means the
  record only.
- **`packages/settings`** — `talkEnabled`, `talkMyLanguage`, `talkTheirLanguage`,
  `talkSpeechModel`, `talkTextModel`, `talkSpeakTheirs`.
- **`apps/web`** — `POST /api/talk` (multipart, same-origin, 2 MB), `GET /api/turns`, the
  `turn` SSE event, five commands, `TalkRuntimeDto` inside `stats.runtime`, `lastTurn` on
  `GET /api/state`, the `/talk` page, the last-exchange card on `/`, and
  `speechSynthesis` reading both lines. Eight pages now; the rail hides Talk when the
  server closes it.
- **`packages/remote`** — the composite `listen-or-send` (leaves `listen` / `send`),
  `RemoteCapabilities.mic`, `RemoteAppState.recording`, `profileWarnings()`'s mic section,
  and the `G` cell in the web ring picture.
- **Docs** — `README.md`, `.env.example`, `docs/REQUIREMENTS.md` (X4, A13–A16),
  `docs/ARCHITECTURE.md` (module map, the protocol, "state, not sentences"),
  `docs/DESIGN-DECISIONS.md` (D42–D46), `docs/SPEECH-LANGUAGES.md`, `docs/RING-MAP.md`,
  `docs/VERIFICATION.md` (the pass below), `AGENTS.md`.

### Acceptance criteria

| #   | Result                                     | Evidence                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | ✅                                         | `pnpm run once -- --demo --plain --mute` → `exit 0`; the modes are untouched (`MODES` gained nothing)                                                                                                                                                                                                                                                                       |
| 2   | ✅ server side, ⚠ not watched in a browser | A recording of "Where is the nearest pharmacy?" → `turn #6: heard=en answer=ar via=voice outcome=ok speak=true in 660ms`, answered `أَيْنَ أَقْرَبُ صَيْدَلِيَّةٍ؟`, request 200 in 702 ms. Nobody has sat in front of the page with a microphone.                                                                                                                                        |
| 3   | ✅ typed, ⚠ not spoken                     | `turn #8 via=text ar->en outcome=ok in 110ms`: `أين أقرب صيدلية؟` → `Where is the nearest pharmacy?`                                                                                                                                                                                                                                                                        |
| 4   | ✅                                         | `GET /api/state` → `lastTurn` with the same turn; `/talk` reads `/api/turns`, so a reload re-renders the whole exchange from the file                                                                                                                                                                                                                                       |
| 5   | ✅                                         | `/api/turns?limit=5` → `5 of 5: #10/language-mismatch/text #9/ok/text …`; `offset`, `outcome` and the 1–500 page size all behave; the Phase 5 eviction test locks that turns never touch the record's cap                                                                                                                                                                   |
| 6   | ✅                                         | Live: bytes that are not audio → `409 {"state":"refused","error":"that recording could not be read (Could not read the recording)"}`, and the run went on answering the next turn. Not live: a recording with no words → `{state:"silent"}` plus a `silent` event, and no unhandled rejection — `talk-session.test.ts` proves those, because no fixture sat in a quiet room |
| 7   | ✅                                         | See the gates below                                                                                                                                                                                                                                                                                                                                                         |
| 8   | ⚠ partially                                | The press works and a surface without a microphone refuses it (`shipped-map.test.ts`: a terminal press of the mic button → `command-unavailable`). It is **shown**, not spoken: an ignored press becomes the log line `G ignored: this app cannot do that action here`, the same treatment `quit` already had. Nothing new speaks a refusal                                 |

### Gates, as run

```text
pnpm typecheck     10/10 tasks
pnpm build         6/6 tasks
pnpm lint          clean
pnpm format        clean
pnpm lint:md       0 issues
pnpm test          1155 passed — core 419 · cli 173 · web 401 · remote 112 ·
                   history 36 · settings 14
pnpm run once -- --demo --plain --mute     exit 0
```

The full capture, including every guard's real status and body, is
`docs/VERIFICATION.md` → "Two-language conversation pass deltas (2026-12-11)".

### Deviations from this plan

1. **Not `pair O G → listen-or-send`.** The plan sketched a pair line; a pair is never the
   place a command is written. The front button is the `O`/`G` pair and its line sits on
   `KeyG`, the half the shipped map writes every control against, so the binding is
   `KeyG: { single: { action: 'listen-or-send' } }` — exactly where `docs/RING-MAP.md`
   shows it, and either half may arrive first. Pressing `KeyO` on its own is
   `pair-incomplete`, which is correct: that half never means anything alone.
   `readRemoteKeys()` was widened to include the two new actions, so a custom map that puts
   one of them on a media key is still seen by `usesMediaButton()`.
2. **A typed turn is multipart too.** `POST /api/talk` reads `req.formData()`, so a JSON
   `{"text": …}` body is a 400. The page sends `FormData` either way; the probe that sent
   JSON was wrong, not the route.
3. **A garbage file is refused, not answered.** The plan expected a turn with
   `outcome: 'no-speech'`. A body ffmpeg cannot decode never reaches a model: the route
   answers `409 refused`. `no-speech` is reserved for a real recording whose transcription
   came back empty, which is the `silent` event.
4. **The equal-pair guard is on the setting, not on the turn.**
   `{"type":"talkPair","my":"tr","their":"tr"}` is a 400, so no conversation can ever be
   configured with one language; a turn spoken in a _third_ language is still answered,
   because "wrong language" for the person who pressed the button is not the same thing as
   "wrong language" for the pair. `talkRefusal()` still guards a turn whose stored pair
   became equal.
5. **`mic: true` means "this page can try to record"**, not "the microphone is granted".
   `getUserMedia` can still fail after the button is shown, so the recorder reports that
   failure itself; a capability cannot promise a permission.
6. **Model warming on arm was not implemented.** The risk table's mitigation ("the page
   warms the speech model when it is armed") is not in the tree: `grep -rn warm apps/web/src
packages/core/src/conversation` is empty. Measured later, with `ollama ps` empty before the
   first request: the first spoken turn took **6.49 s**, the next two 878 ms and 667 ms. The
   cost is real and it is paid once per session — Ollama keeps a loaded model for a few
   minutes — and the page only explains it, by naming the model that hears. Filed as its own
   item in `task-plans/todo/scratch.md`.
7. **The `@typescript-eslint/no-unsafe-declaration-merging` override was widened** to
   `packages/core/src/conversation/index.ts`. It is the same typed-`EventEmitter` pattern
   `pipeline/engine.ts` already used and already carried the exemption for.
8. **The origin gap in the other routes is filed, not fixed.** `/api/talk` checks
   `sameOrigin()`; `/api/command` still does not, and `readJson()` ignores
   `content-type`. Written up in `task-plans/todo/scratch.md`.

### What is worth keeping from this pass

- **A `POST` that reads its own body owns its own origin check.** It is one line, and
  without it a route is reachable from any page the user happens to have open.
- **`state`, not sentences, in a response body.** The response says `turn` / `silent` /
  `busy` / `refused` / `failed`; the two sentences arrive only as an event. That removes a
  whole class of "why does this tab show the exchange twice", and one place where a
  half-produced answer could leak.
- **Refusals need their own labels.** `TURN_OUTCOME_LABEL` exists because "no speech" and
  "not a translation" read as nonsense in a caption label set written for camera frames.
- **The machine was restored after the probes:** `recording` and `talkEnabled` were switched
  back off, the `en`/`ar` pair rows and the probe's `turns` rows were deleted, and the
  process table is empty — no `next-server`, no `ffmpeg`, no `/usr/bin/say`.

### Still open, on purpose

- Nobody has run a turn with a real microphone and a real installed voice, which is the one
  thing a unit test cannot stand in for. That is the first thing to do on the next visit.
- The client half has no automated test at all: `apps/web`'s Vitest is a node environment with
  no DOM, so `use-talk.ts` (permission, the level gate, the three ways a recording ends, the
  microphone always being released) and `speech.ts` are untested. Filed in
  `task-plans/todo/scratch.md`.
- German is configured but untested for translation, as the plan said it would be.
- The CLI has no conversation: `TERMINAL_CAPABILITIES.mic = false`, so the ring's mic
  button is correctly refused there. A terminal turn needs a recorder and is its own task.

---

## Review (2026-12-11, after the artifact was closed)

The plan, the code, the tests and every written claim were read together. Each number in a
live doc was traced back to a capture on disk; each "this is covered" was traced to a test
name. Four written claims did not survive and were corrected where they were written. Four
defects were found: three are filed in `task-plans/todo/scratch.md`, one is a design
consequence now written into `docs/ARCHITECTURE.md`, and two of the four predate this feature.

### What holds up

| Claim                                            | Asserted in                          | Proven by                                                                                        |
| ------------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| A spoken turn works against the real models      | VERIFICATION → the pass, row 2       | probe-a: turn #6, 660 ms, vowelled Arabic, `200 {"state":"turn"}`                                |
| Both directions of the pair                      | row 3                                | probe-b: #7 `en→ar` 565 ms, #8 `ar→en` 110 ms                                                    |
| The response body carries state, never sentences | D43, the route header, `protocol.ts` | `talk-routes.test.ts:70`, and every probe body                                                   |
| An answer that was not produced is never spoken  | Non-negotiable 1, D3/D4              | `conversation.test.ts:428`, `:447`, `:466`                                                       |
| Turns live beside frames without eating them     | `docs/ARCHITECTURE.md`               | `recorder.test.ts:445` (own cap), `:458` (survives a frame trim), `:468` and `:482` (each erase) |
| A v1 record file gains the turns table           | the plan's Phase 5                   | `recorder.test.ts:534`–`:559` (drops `turns`, sets `user_version = 1`, reopens at 2)             |
| Eight pages, the rail, the shell                 | `AGENTS.md`, D46                     | `shell.test.ts:110`–`:127`                                                                       |
| The letters decide the direction, not a guess    | D44                                  | `conversation.test.ts:116`, `:124`, `:155`, `:165`, `:513`                                       |
| The route's guards                               | the route header, VERIFICATION       | probe-a (400, 403), probe-b (400, 409, 413), `talk-routes.test.ts:87`–`:128`                     |
| A terminal refuses the microphone button         | `TERMINAL_CAPABILITIES.mic`, D46     | `shipped-map.test.ts:89`                                                                         |
| A turn result no turn has is a page of nothing   | VERIFICATION → the record section    | `http.ts:343`–`:351` lists `none` as a turn result, so `0 of 0` is the right answer, not a 400   |
| One turn at a time, and a turn never rejects     | the session's `turnBusy`, D43        | `conversation.test.ts:530` (one at a time), `:548` (never a rejection), `:554` (no listener)     |

### What did not hold up, and what it says now

1. **"The first turn took 5.1 s, later ones 0.6–0.9 s."** Written from memory, with no
   capture behind it. Re-measured with `ollama ps` empty before the first request: **6.49 s**,
   then 878 ms and 667 ms. `docs/VERIFICATION.md` and this artifact now carry the measured
   numbers, and the missing model warming is filed with them — the gap is ~10×, on the exact
   press this feature is built around.
2. **"`/talk` says the feature is closed, so an old bookmark explains itself."** The 200 was
   measured; the sentence never was. The copy is inside a client component
   (`components/boards/talk.tsx:43`), so a `curl` of `/talk` with `PRIVATIC_TALK=0` returns 200
   with neither the sentence nor a removed rail link in the HTML. VERIFICATION now says what
   only a browser can show. The same error, one round earlier, was "the recorder is covered
   against a fake microphone in `use-talk.test.tsx`" — that file never existed.
3. **"A recording with no words → `silent`" as probe evidence.** No fixture ever sat in a
   quiet room; `talk-session.test.ts:223`–`:233` is what proves it. Row 6 now keeps live
   evidence and test evidence apart.
4. **"`next dev`/`next start` bind to `127.0.0.1` … so the one route that takes a recording is
   same-origin-only"** (`docs/ARCHITECTURE.md`). Both halves are true and the pairing was not:
   it read as if the guard closed the surface. It closes the recording route. The paragraph
   now says which routes are guarded, which are not, and that the localhost binding — not the
   origin check — is what keeps the rest off the network.

### Defects found in this review

1. **Every mutating route except `/api/talk` accepts a cross-site write.** `/api/command`
   reads JSON without `sameOrigin()` and `readJson()` ignores `content-type`, so a plain
   `<form enctype="text/plain">` from any page the person has open can start the camera, swap
   the model, or erase the record. Write-only — no CORS headers, so the response cannot be
   read — but the write is real. Filed in `scratch.md` with the one-line fix.
2. **`/api/talk` applies its own cap after it has the whole body.** `MAX_AUDIO_BYTES` is
   checked on the parsed `audio` part, so an oversized POST is fully buffered before the 413.
   The cap stops a stranger spending the models, not a stranger filling the memory. Fix:
   reject on `content-length` before `req.formData()`. Filed.
3. **A refused command answers 500.** `PRIVATIC_TALK=0`, an equal pair, and "recording is off,
   so there is nothing to erase" all leave `applyCommand()` as a thrown error and become
   `serverError()`. It is the host's existing pattern (`session.ts:573`, `:1095`, `:1608`), so
   the new refusal is consistent, and the message is honest — but a policy refusal with a
   server-error status is wrong, and any client that ever branches on the status will branch
   wrongly. Left alone on purpose: the fix belongs to every refusal in the host, not to this
   one feature. Filed in `task-plans/todo/scratch.md`.
4. **`lastTurn` is process memory** (`session.ts:331`, read at `:1263`). Restart the server
   and Live shows no last exchange while `/talk` rebuilds the whole conversation from SQLite.
   Both pages tell the truth about their own source, so this is a design consequence rather
   than a bug. `docs/ARCHITECTURE.md` now states what a restart keeps and what it does not.

### Where the probes themselves were sloppy

Two labels in the probe scripts said something the request did not do, which is how claim 2
was caught. The `same pair` sections of probe-a and probe-b posted to `/api/talk` rather than
storing a pair, so they proved nothing about the guard — probe-c is the capture that does. And
probe-b's `state.lastTurn = null` printed the `translation` of turn #10, a `language-mismatch`
turn whose translation is null by design, not a null turn. Neither line is quoted in a live
doc.

### Verdict

Ship it. The requirement is met, and the guards that matter are held by tests rather than by
prose: an answer that was not produced is never spoken, the record is opt-in and erased one
table at a time, and nothing leaves the machine. The one defect with a real consequence
(`/api/command`) predates this work and is filed. What is still owed, in order: a real
microphone with a real installed voice; the first press's 6.5 s; and a DOM test environment so
the client half stops being invisible to `pnpm test`.
