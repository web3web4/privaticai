# VERIFICATION

Everything below was **actually run** and the output is real (trimmed only where
marked). Last full pass: **2026-11-27** on the M4 Pro MacBook described in
`AGENTS.md`, after the org-standards adoption (D29); the sections below that
block carry the 2026-11-26 monorepo-split captures. Section 11 is the recipe to
re-run the whole matrix.

The project now has a real test suite (`pnpm test`, 294 tests) — this document is
no longer the test suite. It covers what unit tests cannot: real ffmpeg, a real
camera, a real model, real HTTP, a real browser, and the process table. If you
change behaviour, re-run the sections that cover it.

## Standards-pass deltas (2026-11-27)

The org engineering standards were adopted in full (D29). What differs from the
2026-11-26 baselines:

- **New quality gates, all green** (observed 2026-11-27):

  ```text
  pnpm lint          # root eslint flat config -> no output, exit 0
  pnpm format:check  # prettier --check .      -> "All matched files use Prettier code style!"
  pnpm lint:md       # markdownlint-cli2 .     -> "18 files, 0 issues"
  actionlint         # .github/workflows/ci.yml, standards.yml -> exit 0
  ```

- **Tests: 292 → 294.** The CLI grew two Zod cases (`config.test.ts` 38 → 40:
  env values parsed through the Zod schema, `.catch()` fallbacks keep bad env
  from killing startup). Core and web counts are unchanged.
- **`pnpm test` is still "4 successful, 4 total"** — turbo now also runs the
  root-level tasks; nothing was removed.
- The whole repo was reformatted with Prettier and the web app moved to
  Tailwind utilities. Both are style-only: no behaviour test changed, which is
  why every older section still applies verbatim.

## Monorepo-pass deltas (2026-11-26)

The engine moved to `packages/core` unchanged in behaviour. Everything that
differs from the pre-split baselines is intentional:

- **Commands are `pnpm`, not `npm`,** and the CLI entry point is
  `packages/cli/dist/main.js` (was `dist/index.js`). Every `npm run ...` /
  `node dist/index.js ...` in the older sections was re-run and replaced.
- **`--help` is byte-identical to the pre-split capture except for the word
  `pnpm`** in the USAGE block — the `FLAGS` table that generates it was not
  touched.
- **`--doctor` prints `Run: pnpm start`** instead of `Run: npm start`, and it is
  now rendered by the CLI from `checkEnvironment()`, which _returns_ a
  `HealthReport` instead of printing (D20). The web HUD renders the same report
  (section 10).
- **`pnpm run <script> -- --flags` used to fail with exit 2.** pnpm injects a
  literal `--`, which the parser reported as `Unknown option "--"`. Fixed at the
  parser root; covered by the `argv separator` tests in
  `packages/cli/test/config.test.ts` and by section 3.

Eleven bugs were found across the review passes, all with regression tests. Six
came out of the monorepo pass: `normalize()` stripped quotes before trimming,
`nearKey()` dropped 1-2 character number words, `loadSpeechSettings()` accepted a
JSON array, `describe` silently ignored an invalid one-shot `mode`, pnpm's `--`
separator, and a one-shot web `describe` changing the _standing_ mode (D26). The
four suspects that pass left open are now fixed too — a dead vision model was
re-pinged on every tick, a failed `describeNow()` opened a backoff window that
swallowed the next scheduled description, a timeout could be reported before the
request had expired, and the per-request deadline could be overrun by a whole
extra timeout — and fixing the second of those exposed a defect in the fix
itself (the "this model cannot see" park was never cleared by a later success).
`DESIGN-DECISIONS.md` D27 and `HANDOVER.md` have the details.

The same pass removed the network-camera sources: `--source` is now
`webcam | file | demo` only, which deleted `rtspSource.ts`, `snapshotSource.ts`
and `credentials.ts` (and their 12 tests). Anything this document used to say
about V720 cameras, RTSP, HTTP snapshot URLs or camera credentials no longer
applies.

## 1. Build, typecheck, tests

```text
pnpm typecheck      # turbo: 4 tasks  -> "4 successful, 4 total", exit 0
pnpm build          # turbo: 3 tasks  -> "3 successful, 3 total", exit 0
pnpm test           # turbo: 4 tasks  -> 294 tests, exit 0
pnpm lint           # eslint over the workspace -> clean, exit 0
pnpm format:check   # prettier --check .        -> exit 0
pnpm lint:md        # markdownlint-cli2         -> "18 files, 0 issues"
```

Observed test roll-up (captured with
`pnpm exec vitest run --reporter=json --outputFile=…` per package, because turbo
hides the per-file lines):

```text
@web3web4/privatic-core:test   prompts.test.ts 20   dedup.test.ts 13   engine.test.ts 36
                       jpegParser.test.ts 9 health.test.ts 24  ollama.test.ts 34
                       Test Files 6 passed (6)   Tests 136 passed (136)

privaticai:test       config.test.ts 40
                       Test Files 1 passed (1)   Tests 40 passed (40)

@web3web4/privatic-web:test    speech.test.ts 25  labels.test.ts 6   shutdown.test.ts 3
                       health.test.ts 18  session.test.ts 13 config.test.ts 34
                       http.test.ts 19
                       Test Files 7 passed (7)   Tests 118 passed (118)
```

Two things changed these numbers. The network-camera removal deleted
`credentials.test.ts` (11 tests) and three source-credential cases from the CLI
and web config suites. The engine/vision fixes added six regression tests to
`engine.test.ts` (34 -> 36) and three to `ollama.test.ts` (31 -> 34):

```text
engine.test.ts   "stops polling a model that cannot see images, and still
                  answers a key-press"            (bug: ping storm every tick)
                 "does not double-fail on a schedule, but a key-press still
                  gets answered"                  (bug: backoff swallowed a tick)
                 + the recovery case that clears the park after a successful
                   key-press                       (bug in the first fix)
ollama.test.ts   "aborts on the deadline and reports the time it really waited"
                 "stops retrying instead of overrunning the deadline"
                 ping() now needs a 2xx            (a 500 is not "ok")
```

`ollama.test.ts` deliberately uses real timers, so it costs ~3.2 s of wall clock;
that is the price of testing an actual deadline. It is not a hang:

```text
Test Files  1 passed (1)
     Tests  34 passed (34)
  Duration  3.22s (transform 32ms, setup 0ms, import 50ms, tests 3.09s)
```

`pnpm build` prints the web route table, which is the cheapest proof that the app
router and the server-only modules are wired:

```text
Route (app)
┌ ○ /
├ ○ /_not-found
├ ƒ /api/command
├ ƒ /api/events
├ ƒ /api/frame.jpg
├ ƒ /api/health
├ ƒ /api/state
└ ○ /icon.svg
```

The same build lists `packages/core/dist/tools/health.js`,
`apps/web/src/server/session.ts`, `apps/web/src/server/shutdown.ts` and
`apps/web/src/instrumentation.ts` under `Instrumentation:` — proof the graceful
shutdown hook ships in the production bundle (D25).

Expected, and deliberately not worked around: about 18 Turbopack _warnings_ that
`process.arch` (core health) and `process.exit` (shutdown) are Node-only, traced
through `apps/web/src/instrumentation.ts`. They are warnings; the build exits 0
and the instrumentation runs on the Node runtime.

## 2. `--doctor` (environment self-check)

```text
node packages/cli/dist/main.js --doctor
```

```text
  ✓ ffmpeg 9.0.2 (/opt/homebrew/bin/ffmpeg)
  ✓ capture format for this OS: avfoundation
  ✓ capture devices: [0] MacBook Pro Camera, [1] MacBook Pro Desk View Camera
  ✓ Ollama reachable at http://127.0.0.1:11434
  ✓ model qwen3-vl:2b-instruct is present and supports images
  ✓ text-to-speech: say (184 voices; default "Albert")

  All checks passed.  Run: pnpm start
```

Exit code 0. With a dead Ollama the same command reports
`✗ Ollama not reachable at http://127.0.0.1:14999: connect ECONNREFUSED ... (ECONNREFUSED)`
plus `1 problem(s). See hints above.` and exits **1**. (The unwrapped
`ECONNREFUSED` comes from `packages/core/src/errors.ts` `explainError()`;
undici's raw message is just `fetch failed`.)

`--list-devices` (alias `--devices`) prints exactly
`[0] MacBook Pro Camera` / `[1] MacBook Pro Desk View Camera`, exit 0.

## 3. CLI invocation styles

All three must work; the second one is a regression test for the pnpm separator
bug:

```text
node packages/cli/dist/main.js --demo --once --plain --mute    # exit 0
pnpm run once -- --plain --mute                                # exit 0
pnpm once --plain --mute                                       # exit 0
```

Observed (demo source for the first, real webcam for the second, because the
`once` script has no `--demo`):

```text
  PrivaticEye  private assistive vision
  source  demo:synthetic
  model   qwen3-vl:2b-instruct @ http://127.0.0.1:11434
  voice   none
  mode    guide — keys: g r f p s h a switch · tab next · m mute · space analyse now · q quit

12:10:16.166 [demo-src] rendering 5 synthetic scenes every 4s
12:10:20.578 [hud] A dark rectangular object is on the brown floor, and a gray bar is above it, both to the left of the person.  [guide 4.4s]

  stopped — 1 analyses, 1 descriptions
```

```text
packages/cli once:   source  avfoundation:0
packages/cli once: 12:10:24.769 [hud] A black pull-up bar mounted on a white wall, with a wooden door frame visible to the right.  [guide 1.8s]
packages/cli once:   stopped — 1 analyses, 1 descriptions
```

`pnpm exec privatic ...` does **not** work from the repo root (the bin is not
linked there) — use the compiled path or a package script.

## 4. Assist modes (`--demo --once --plain --mute --mode <m>`)

Re-run 2026-11-26, one process per mode; all seven exit **0** (D7: a legitimate
silence is a success):

| Mode                  | Result                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| guide                 | `A dark rectangular object is on the brown floor, and a gray bar is above it, both in front of the person.  [guide 0.3s]` |
| read                  | `nothing to report (read)  [read 0.1s]` — first demo scene has no text; correct silence, counted as `1 nothing-to-report` |
| find                  | `...of you, at 7 o'clock  [find 0.1s]`                                                                                    |
| person                | `nothing to report (person)  [person 0.1s]` — correct silence                                                             |
| social                | `nothing to report (social)  [social 0.1s]` — demo scene has no people; correct silence                                   |
| hazard                | `nothing to report (hazard)  [hazard 0.2s]` — correct silence                                                             |
| ask (no `--question`) | `A dark square is on the brown surface, below the grey bar.  [ask 0.2s]` — falls back to a general description            |

`guide` is the only mode that always speaks. Wording shifts run to run (the model
is not deterministic); the exit code and the speaks/silent decision are what is
checked. `ask` with a real question answers it:

```text
--mode ask --question "What colour is the box?"
  Brown  [ask 0.1s]
```

`social`/`ask` on a person cannot be shown by the demo scenes; they were verified
against a saved frame of a person seated in a chair (`--source file --device
DIR`) during the earlier pass, and those prompts have not changed since:
`One person is sitting in a chair, looking to the right with a thoughtful
expression.  [social 1.9s]` / `The person is sitting in a chair and looking to
the right.  [ask 1.8s]`. A question the synthetic image cannot answer produces
`nothing to report (ask)` — the model refused to guess and the app stayed silent
(D16).

## 5. Live internal webcam

```text
node packages/cli/dist/main.js --source webcam --duration 22 --interval 4 --plain --mute
```

```text
  source  avfoundation:0
  model   qwen3-vl:2b-instruct @ http://127.0.0.1:11434
  voice   none
  mode    guide — keys: g r f p s h a switch · tab next · m mute · space analyse now · q quit

15:05:05.020 [hud] opening camera…
15:05:08.053 [hud] A pink garment hangs on a black rack against a white wall, positioned at the right side of the room.  [guide 1.8s]
15:05:13.625 [hud] A pink garment hangs on a black rack against a white wall, with the ceiling visible above.  [guide 1.7s]
15:05:21.640 [hud] The person is standing in a room with a white wall, a black rack with a pink garment, and a light source on the ceiling.  [guide 1.8s]
15:05:28.284 [hud] --duration 22s reached

  stopped — 6 analyses, 3 descriptions, 3 nothing-to-report
```

Exit 0; process table verified clean afterwards (no orphaned ffmpeg holding the
camera). This run also shows fuzzy dedup in the wild (D6): near repeats were
suppressed while a description adding new information passed. Capture used the
probed mode (`-framerate 30 -pixel_format uyvy422 -i 0:none`, D9); `-video_size`
is sent only because the probe proved the camera supports it.

## 6. De-duplication and silence accounting

```text
node packages/cli/dist/main.js --demo --duration 8 --interval 1 --plain --mute
```

```text
12:10:24.883 [demo-src] rendering 5 synthetic scenes every 1s
12:10:25.182 [hud] A dark rectangular object is on the brown floor, and a gray bar is above it, both in front of the person.  [guide 0.3s]
12:10:29.254 [hud] A tall brown rectangle is centered in front of you, on a gray floor, with a light gray background.  [guide 1.7s]
12:10:32.913 [hud] --duration 8s reached

  stopped — 5 analyses, 2 descriptions, 2 nothing-to-report
```

The 5 demo scenes cycle; a longer run produced 6 analyses and 4 distinct
descriptions (brown floor + gray bar, red rectangle, tall brown rectangle, blue
rectangle with white bars). Repeating identical output across cycles would mean
dedup is broken; distinct scenes collapsing into one another would mean it is too
aggressive. Analysis counts vary run to run because how many frames arrive
depends on model latency; what is stable is that every description that appears
names a _different_ scene. Unit-tested separately: `A door.` suppresses
`A door, on the left, open.` (fuzzy) but `at 2 o'clock` does not suppress
`at 3 o'clock` (digits preserved).

## 7. Error paths (each one self-explains)

| Scenario                                         | Observed                                                                                                                                                                                                                                                | Exit |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| dead Ollama (valid URL, refused)                 | `frame 1: Ollama not reachable at http://127.0.0.1:14999: connect ECONNREFUSED 127.0.0.1:14999 (ECONNREFUSED)`                                                                                                                                          | 1    |
| `--source webcam --device nope-xyz`              | `ffmpeg exited early (code 251): Error opening input files: Input/output error` after ~0.3 s (ffmpeg's own `Video device not found` is logged above it, redacted) — proves the bounded first-frame wait in `spawnOnce()` does not swallow real failures | 1    |
| `--interval 0`                                   | `--interval must be a number between 0.2 and 3600 (got "0").`                                                                                                                                                                                           | 2    |
| `--question --demo` (flag where a value belongs) | `--question needs a value (found option "--demo" instead).`                                                                                                                                                                                             | 2    |
| unknown flag `--nope`                            | `Unknown option "--nope". Run: pnpm start -- --help` followed by the generated help                                                                                                                                                                     | 2    |
| model not pulled                                 | `frame 1: Ollama 404: {"error":"model 'does-not-exist:1b' not found"}` (reported once, then 30 s back-off)                                                                                                                                              | 1    |
| text-only model (`gemma3:1b`)                    | `Model "gemma3:1b" cannot read images.` + `Fix: ollama pull qwen3-vl:2b-instruct`                                                                                                                                                                       | 1    |
| `--source file` with no `--device`               | `--source file needs a folder of images: --device ./photos   (see --help)`                                                                                                                                                                              | 2    |
| `--source file --device` missing dir             | `No such directory: /tmp/nope  (--source file wants a folder of jpg/png/webp images, e.g. --device ./photos)`                                                                                                                                           | 1    |
| `--source file --device FOLDER` of 3 jpgs        | replays the folder, analyses                                                                                                                                                                                                                            | 0    |
| `--help`                                         | documents every implemented flag (verified as a set difference against `config.ts`)                                                                                                                                                                     | 0    |

Every row except the model rows was re-run literally on 2026-11-26 with the exit
codes recorded, including the two `--source file` rows (the folder replay is also
section 9). The two model rows were established in the earlier pass and are
covered by `packages/core/test/ollama.test.ts` and `test/engine.test.ts`.

## 8. Speech behaviour (CLI)

- `--mute` / `m`: analyses run, nothing is spoken.
- Hazard (`priority: high`) clears the queue and interrupts the in-flight
  `/usr/bin/say` child via SIGTERM, escalating to SIGKILL after 150 ms (D10).
  Never `killall` — that would silence VoiceOver too.
- Queue length >= 2 drops new normal-priority sentences rather than speaking the
  past (D1).
- Verified manually during a live run: two queued sentences, then a hazard
  cut-through; only the hazard was audible.

## 9. Archive and replay (the two "camera-less" sources)

`--save-frames` and `--source file` are the only ways to test the pipeline with
stored pictures, so they are verified end to end rather than only in unit tests.

```text
$ mkdir -p /tmp/savefr && node packages/cli/dist/main.js --demo --duration 3 \
    --interval 1 --save-frames /tmp/savefr --plain --mute
14:48:24.021 [hud] A dark rectangular object is on the brown floor, and a grey bar is above it, both to the left of the person.  [guide 0.3s]
14:48:26.762 [hud] --duration 3s reached

  stopped — 2 analyses, 1 descriptions, 1 nothing-to-report      # exit 0

$ ls /tmp/savefr
frame-00001-2026-11-26T14-48-23-749Z.jpg
frame-00002-2026-11-26T14-48-24-815Z.jpg
$ file /tmp/savefr/*
frame-00001-2026-11-26T14-48-23-749Z.jpg: PNG image data, 640 x 480, 8-bit/color RGB, non-interlaced
frame-00002-2026-11-26T14-48-24-815Z.jpg: PNG image data, 640 x 480, 8-bit/color RGB, non-interlaced
```

The `.jpg` name with PNG contents is not a bug: the archiver writes the frame's
bytes verbatim, and the synthetic `demo` source draws PNGs. A webcam frame
landing in the same folder is a real JPEG — `FileFrameSource` accepts jpg, png
and webp by magic number, not by extension.

Replaying a folder proves the read side. This folder holds three flat-colour PNGs
(640×480 `#444444`, `#7a5c3e`, `#2f6b2f`, built with `sharp`):

```text
$ node packages/cli/dist/main.js --source file --device /tmp/photos --duration 9 --interval 3 --plain --mute
14:48:35.859 [file-src] replaying 3 image(s) every 3s
14:48:37.649 [hud] nothing to report (guide)  [guide 1.7s]
14:48:42.138 [hud] nothing to report (guide)  [guide 1.6s]
14:48:44.976 [hud] --duration 9s reached

  stopped — 2 analyses, 0 descriptions, 3 nothing-to-report      # exit 0

$ node packages/cli/dist/main.js --source file --device /tmp/photos --once --plain --mute
14:48:51.980 [file-src] replaying 3 image(s) every 4s
14:48:52.227 [hud] nothing to report (guide)  [guide 0.1s]

  stopped — 1 analyses, 0 descriptions, 1 nothing-to-report      # exit 0
```

`nothing to report` is the model's correct answer for three flat colour fields;
the point of the run is that each picture was read from disk, encoded, analysed
and accounted for, and that the source loops the folder on a schedule.
`--source file --device /tmp/nope` fails with `Error: No such directory: /tmp/nope
(--source file wants a folder of jpg/png/webp images, e.g. --device ./photos)`,
exit `1`, after the HUD banner.

Delete `/tmp/savefr` and `/tmp/photos` afterwards.

## 10. Web application

Built and served the way production would — `rm -rf .next && next build`, then
`next start` — on `127.0.0.1:3151`, quiet and on the demo source:

```text
cd apps/web && PRIVATIC_SOURCE=demo PRIVATIC_INTERVAL=2 PRIVATIC_SPEAK=0 \
  pnpm exec next start -H 127.0.0.1 -p 3151
```

Everything below was captured against that freshly built server, before and after
one `run` command, so the "cold" rows really are cold.

### 10a. `GET /api/state` on boot, before any command

```json
{
  "settings": {
    "source": "demo",
    "model": "qwen3-vl:2b-instruct",
    "ollamaUrl": "http://127.0.0.1:11434",
    "intervalSec": 2,
    "question": "What is directly in front of me?"
  },
  "mode": "guide",
  "question": "What is directly in front of me?",
  "speak": false,
  "stats": {
    "running": false,
    "source": "demo starting…",
    "sourceError": null,
    "analyses": 0,
    "descriptions": 0,
    "noResult": 0,
    "empty": 0,
    "lastLatencyMs": null
  },
  "caption": null,
  "frameSeq": null,
  "modes": [
    {
      "key": "guide",
      "label": "Describe scene",
      "hint": "describe the whole scene",
      "keyHint": "g"
    },
    "... 7 modes total"
  ]
}
```

Three rules worth re-checking:

- `settings.source` is the _configured kind_ (`demo`) while `stats.source` is the
  _live id_ — before start it is `demo starting…` (`SOURCE_PENDING`), after start
  `demo:synthetic`.
- `running:false` on a freshly started server **and** after a full page load. The
  engine starts on the first _command_, never on boot and not merely because a
  tab opened `/api/events` (ARCHITECTURE §5). `subscribe()` pushes `state` +
  `health` and triggers the health check only — so the camera stays free until
  someone presses Start. Two earlier readings of "the page load started it" were
  stale servers already started by an earlier curl.
- `speak:false` proves `PRIVATIC_SPEAK=0` reaches the browser (it was dead config
  before the pass that found it).

### 10b. `GET /api/health?refresh=1`

`ok true, problems 0, cached false`, 4 items and 3 notes:

```text
ok ffmpeg   ffmpeg 9.0.2 (/opt/homebrew/bin/ffmpeg)
ok ffmpeg   capture format for this OS: avfoundation
ok ollama   Ollama reachable at http://127.0.0.1:11434
ok ollama   model qwen3-vl:2b-instruct is present and supports images
```

`problems` is a **count**, and each item is `{status,group,text}` — the field is
`text`, not `message`. Notes (browser-specific, replacing core's `speech` group —
D20/D24): speech runs in the browser not the server; the voice starts on and is
remembered per browser (`PRIVATIC_SPEAK=0` for a quiet one); frames come from the
server, choose the source with `PRIVATIC_SOURCE`. There is deliberately **no**
server TTS row — that check is CLI-only. The panel auto-populates on first page
load (`ensureHealth()`); the bug found in the pass that added it was that it said
"Not checked yet" forever.

### 10c. `POST /api/command`

Literal bodies against the running server:

| Body                                                       | HTTP | Response                                                                                         |
| ---------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------ |
| `{"type":"run","run":true}` / `{"type":"run","run":false}` | 200  | `{"ok":true}`                                                                                    |
| `{"type":"describe"}`                                      | 200  | `{"ok":true}`, and a caption appears on the stream                                               |
| `{"type":"describe","mode":"hazard"}`                      | 200  | `{"ok":true}` — and `/api/state` still reports `mode:"guide"`: a one-shot mode is **not** sticky |
| `{"type":"describe","mode":"nope"}`                        | 400  | `{"error":"Unknown mode."}` — a bad one-shot mode is _not_ silently dropped                      |
| `{"type":"nope"}`                                          | 400  | `{"error":"Unknown command \"nope\"."}`                                                          |
| `nonsense` (not JSON)                                      | 400  | `{"error":"Expected a JSON body with a \"type\" field."}`                                        |

### 10d. `GET /api/frame.jpg`

Before the first frame it is `204 No Content` with an empty body, by design:

```text
frame.jpg -> 204, 0 bytes          # on boot, before any command
```

Once a frame exists:

```text
200 image/webp 1142b
/tmp/f5: RIFF (little-endian) data, Web/P image, VP8 encoding, 640x480
```

The route is named `.jpg` but serves `image/webp` (`cache-control: private,
max-age=15`, plus `x-frame-seq` / `x-frame-captured-at`) — the browser tag and
this doc both say so, and `encodeWebp()` in core is the single encoder (D23).

### 10e. `GET /api/events` (SSE)

A tab that opens the stream before any command receives exactly two events:

```text
   1 "type":"state"
   1 "type":"health"
```

The same endpoint for 12 seconds _after_ `{"type":"run","run":true}`:

```text
   3 "type":"caption"
   6 "type":"frame"
   3 "type":"stats"
   1 "type":"health"
   1 "type":"state"
```

The first `state` push (trimmed) carries the whole HUD payload in one message:

```json
data: {"type":"state","state":{"settings":{"source":"demo","model":"qwen3-vl:2b-instruct",
 "ollamaUrl":"http://127.0.0.1:11434","intervalSec":2,"question":"What is directly in front of me?"},
 "mode":"guide","question":"What is directly in front of me?","speak":false,
 "stats":{"running":true,"source":"demo:synthetic","sourceError":null,"analyses":1,
 "descriptions":0,"noResult":0,"empty":0,"lastLatencyMs":null},
 "caption":null,"frameSeq":null,"modes":[...7...]}}
```

The `{type:'frame', seq}` event exists so the browser can show a live thumbnail
without polling; a 15 s heartbeat keeps proxies from closing the stream. Note the
stream is a single channel (`data:` lines only) — grep for `"type":"..."`, not
for `^event:`. Counts float with model latency; what matters is that a page load
yields 0 caption/frame/stats events.

### 10f. Browser pass

`http://127.0.0.1:3142` in a real browser (Playwright), production build:

- Loading the page leaves `/api/state` at `running:false` — no hidden start.
- Clicking **Start** produces: tagline `demo:synthetic → qwen3-vl:2b-instruct →
your voice`, figure `demo:synthetic frame #7`, caption "A dark brown vertical
  rectangle is centered in front of you, on a gray surface.", meta line
  `qwen3-vl:2b-instruct · 252 ms · frame #7 · normal priority`, stats
  Link live / Analyses 7 / Spoken 7 / Nothing new 0 / Failed 0 / Last model call
  252 ms / Every 5 s / Health ready, and the button flips to **Stop**.
- The button reads `Voice off` under `PRIVATIC_SPEAK=0` and toggles + persists in
  `localStorage`.
- Mode bar shows all seven modes with their key hints; the voice dropdown is
  populated from `speechSynthesis.getVoices()`.
- **0 console errors.** Two React hydration errors were fixed on the way
  (`speechSupported()` was called during render) plus a `favicon.ico` 404
  (replaced with `icon.svg`).

### 10g. Graceful shutdown

```text
kill -TERM <the next-server pid>
  → [web] SIGTERM received, releasing the camera…
```

Observed on two separate servers this pass (ports 3142 and 3151), each with the
port released and the process table empty within 3 s: no `next-server`, no
`ffmpeg`, no `/usr/bin/say`. Without `src/instrumentation.ts` the camera's ffmpeg
child survived, which is why the hook exists (D25). Covered by
`apps/web/test/shutdown.test.ts`.

## 11. Re-running the matrix

```bash
pnpm typecheck && pnpm build && pnpm test
pnpm lint && pnpm format:check && pnpm lint:md      # standards gates (D29)

node packages/cli/dist/main.js --doctor                # exit 0
node packages/cli/dist/main.js --list-devices          # exit 0
for m in guide read find person social hazard ask; do
  # ask also deserves a real question:
  #   --question "What colour is the box?"
  node packages/cli/dist/main.js --demo --once --plain --mute --mode $m; echo "exit=$?"
done
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute
node packages/cli/dist/main.js --source webcam --duration 20 --interval 2 --plain --mute
node packages/cli/dist/main.js --demo --once --plain --mute --ollama http://127.0.0.1:14999  # exit 1
node packages/cli/dist/main.js --source webcam --device nope-xyz --duration 2 --plain --mute  # exit 1, ~0.3s
node packages/cli/dist/main.js --nope                      # exit 2
node packages/cli/dist/main.js --interval 0 --demo --once  # exit 2 (range-checked)
node packages/cli/dist/main.js --question --demo --once    # exit 2 (flag not eaten as value)
pnpm run once -- --plain --mute                            # exit 0 (pnpm separator)
```

Then the web half (section 10): `pnpm build`, start `next start` with
`PRIVATIC_SOURCE=demo PRIVATIC_SPEAK=0`, curl `/api/state`,
`/api/health?refresh=1` and `/api/frame.jpg`, POST to `/api/command`, capture
`/api/events`, load the page, then `kill -TERM` the server.

Then the mandatory hygiene check (requirement S4):

```bash
ps -eo pid,etime,command | grep -E "dist/main|next-server|tsx src|ffmpeg|/usr/bin/say" | grep -v grep
```

Must print nothing other than unrelated editors. A leftover `ffmpeg` also blocks
the next webcam run by holding the camera.

## 12. Model benchmark (source of the default, D5)

M4 Pro, warm model, best of 3, 768 px frame, `/api/generate`, `think:false`:

| Model                | Latency                       | Thinking tokens   | Verdict                   |
| -------------------- | ----------------------------- | ----------------- | ------------------------- |
| qwen3-vl:2b-instruct | 0.27-0.34 s                   | 0                 | **default**               |
| qwen3-vl:4b-instruct | 0.34 s best, 15-20 s outliers | 0                 | better answers, spiky     |
| moondream            | 0.08-0.21 s                   | 0                 | garbled output            |
| qwen3-vl:4b          | 4-13 s                        | frequent overflow | needs reserve             |
| gemma3:1b            | -                             | -                 | text-only, rejects images |

Cold start (fresh process) reloads the model: ~4 s. Do not compare cross-process
`--once` timings.

## 13. Regression probes kept from the earlier pass

Cheap checks that catch the mistakes a "pure refactor" actually makes. Re-run
whenever an entry file, `terminal.ts`, or a source module changes.

1. **`--help` byte-diff** against a pre-change capture; the only allowed delta is
   the `pnpm` usage lines.
2. **CLI error matrix diff.** A ~15-line script spawns the CLI once per case
   (flags, expected exit, first output line) and diffs the whole table, including
   the pre-existing cosmetic quirk that `-x` is reported as `Unknown option "---x"`.
3. **ffmpeg argv equality.** Instantiate `WebcamSource` from `packages/core/dist`,
   set its probed `mode`, print `buildArgs().join(' ')`:

   ```text
   no-mode : -hide_banner -loglevel error -f avfoundation -framerate 15 -pixel_format uyvy422 -i 0:none -an -vf scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   30 fps  : -hide_banner -loglevel error -f avfoundation -framerate 30 -pixel_format uyvy422 -video_size 1280x720 -i 0:none -an -vf fps=15,scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   10 fps  : -hide_banner -loglevel error -f avfoundation -framerate 10 -pixel_format uyvy422 -video_size 1280x720 -i 0:none -an -vf scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   ```

   The `fps=15,` prefix appears only when the device runs faster than `--fps` (D9).

4. **Keyboard via a real pty.** `pty.fork()` + `os.execvp('node', ...)`, write `f`,
   then `\t`, then `q`; strip `ESC[` sequences before asserting. Observed: `find`,
   then `person`, then clean exit 0. No `node-pty` dependency — Python's stdlib
   `pty`. Only works under a pty because `installKeyboard()` no-ops without raw
   mode.
5. **`bin` really execs.** `packages/cli/package.json` maps `privatic` to
   `dist/main.js`, so `./packages/cli/dist/main.js --demo --once --plain --mute`
   must exit 0 (not 126): that needs both the `#!/usr/bin/env node` first line
   that `tsc` copies _and_ the executable bit, which `tsc` does **not** set —
   the CLI `build` script `chmod`s `dist/main.js` to 755 after compiling
   (`ls -l dist/main.js` after `pnpm build`).
6. **No dead exports.** `grep -rn "export \(function\|const\|get\)" packages/core/src packages/cli/src apps/web/src`
   and count references per name. This is how `stripAnsi()`, `RESET`,
   `Speech.setVoice()` and five `WebSession` accessors were removed.
