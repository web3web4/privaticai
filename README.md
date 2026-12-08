# PrivaticEye — assistive vision, locally

A camera, a small local vision model, and one short spoken sentence at a time,
designed for a blind user. No cloud, no account, no telemetry: the frames never
leave the machine.

The engine is a **library**. Two hosts consume it:

```text
                      ┌───────────────────────────────┐
   camera ──► JPEG ──►│  @web3web4/privatic-core      │──► one short sentence
                      │  capture · dedup · prompts    │        │
                      │  Ollama vision · event bus    │        ▼
                      └───────────────────────────────┘   host decides what to do
                             ▲                 ▲
              ┌──────────────┘                 └───────────────┐
     packages/cli                                   apps/web
     terminal HUD + /usr/bin/say          Next.js server (SSE) + browser captions
                                                          + speechSynthesis
```

| Package         | Name                      | What it is                                                                                                                                                       |
| --------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core` | `@web3web4/privatic-core` | the engine: frame sources, Ollama vision client, prompts, dedup, health checks. One runtime dependency (`sharp`). Knows nothing about terminals, HTTP or voices. |
| `packages/cli`  | `privaticai`              | the original tool: flags, terminal HUD, keyboard control, OS text-to-speech. Installs the `privatic` command.                                                    |
| `apps/web`      | `@web3web4/privatic-web`  | Next.js 16 App Router HUD: one shared engine, Server-Sent Events to every tab, on-screen captions, browser speech.                                               |

Everything runs on `node`. The only external services are `ffmpeg` (camera
capture) and [Ollama](https://ollama.com) (vision model), both local.

> **Working on this repo with an AI agent?** [`AGENTS.md`](AGENTS.md) is the entry
> point: commands, rules, and the gotchas that cost hours. Non-trivial work is
> planned through [`task-plans/`](task-plans/) (`todo/` → `doing/` → `done/`), and
> [`.env.example`](.env.example) documents environment variables and their scope.
>
> Agent skills live in `.agents/skills/` and their source is recorded in `skills-lock.json`.
> Refresh them from the upstream org repo:
>
> ```sh
> npx --yes skills add web3web4/.github --skill task-plans \
>   --skill prompt-authoring-guide --copy -a github-copilot -y
> ```

---

## 1. Quick start

```bash
corepack enable                    # gets pnpm 10 from "packageManager"
pnpm install                       # workspace install, once
pnpm build                         # core -> dist/, cli -> dist/, web -> .next/
pnpm run doctor                    # ffmpeg + Ollama + vision model + devices + TTS
pnpm demo                          # synthetic frames: no camera, no permissions
```

`pnpm run doctor` prints `✓` for each passing check (ffmpeg, capture format,
capture devices, Ollama, vision model, text-to-speech) and a suggested fix
below each `✗`. (Use `run`: bare `pnpm doctor` is pnpm's own built-in command.)

**Then, with a real camera:**

```bash
pnpm start                    # live webcam (device 0), spoken narration
pnpm once                     # one frame -> one sentence -> exit
pnpm devices                  # list capture devices and exit
```

Flags go after the script name. With pnpm, pass them after `run` and a `--`:

```bash
pnpm run start -- --mode person --interval 3
pnpm run once  -- --plain --mute
node packages/cli/dist/main.js --demo --once --plain --mute   # identical, no pnpm
```

`--language` sets the language the answer is written and spoken in (`en`, `de`,
`ar`, `tr`); bare `--language` lists the ones this machine can speak.
[docs/SPEECH-LANGUAGES.md](docs/SPEECH-LANGUAGES.md) explains what to install
for each OS. For Arabic, the vowel marks come from a local model that is not
part of the install: `pnpm --filter @web3web4/privatic-core add ichkil` (the
Settings page and `--doctor` say whether it is there).

**Keyboard during a live run:**

| Key                         | Action                                                            |
| --------------------------- | ----------------------------------------------------------------- |
| `g` `r` `f` `p` `s` `h` `a` | switch mode: guide · read · find · person · social · hazard · ask |
| `tab`                       | next mode                                                         |
| `space`                     | analyse the current frame now (interrupts the voice)              |
| `m`                         | mute / unmute                                                     |
| `q`                         | quit                                                              |

`ask` mode answers the question you started with: `pnpm run start -- --question "What colour is the door?"`

**Exit codes:** `0` ok · `1` runtime failure (no frames / no output) · `2` bad flags.

### Environment variables

The CLI takes nearly all of its configuration from flags; only these variables
are read (the web app has its own table below).

| Variable                    | Same as              | Default                                         |
| --------------------------- | -------------------- | ----------------------------------------------- |
| `OLLAMA_URL`                | `--ollama`           | `http://127.0.0.1:11434`                        |
| `OLLAMA_MODEL`              | `--model`            | `qwen3-vl:2b-instruct`                          |
| `PRIVATIC_QUESTION`         | `--question`         | empty                                           |
| `PRIVATIC_LANGUAGE`         | `--language`         | language your voice can speak, else `en`        |
| `PRIVATIC_TTS_VOICE`        | `--voice`            | OS default                                      |
| `PRIVATIC_TASHKEEL`         | `--no-tashkeel`      | on                                              |
| `PRIVATIC_TASHKEEL_ENGINE`  | `--tashkeel-engine`  | `ichkil` (the local voweller, if installed)     |
| `PRIVATIC_TASHKEEL_MODEL`   | `--tashkeel-model`   | `qwen3-vl:4b-instruct`                          |
| `PRIVATIC_THINKING_RESERVE` | `--thinking-reserve` | `512` for reasoning models, else `0`            |
| `PRIVATIC_THINKING_BUDGET`  | `--thinking-budget`  | `0`                                             |
| `PRIVATIC_RECORD`           | `--record`           | off                                             |
| `PRIVATIC_HISTORY_DB`       | `--history-db`       | `~/.privatic/history.db`                        |
| `PRIVATIC_HISTORY_LIMIT`    | `--history-limit`    | `2000`                                          |
| `PRIVATIC_SETTINGS_DB`      | no flag — env only   | `~/.privatic/settings.db` (`off` disables it)   |
| `PRIVATIC_SETTINGS`         | no flag — env only   | on (`0` ignores the stored settings)            |
| `LOG_LEVEL`                 | no flag — env only   | `info` (`error` \| `warn` \| `info` \| `debug`) |
| `FFMPEG_PATH`               | no flag — env only   | auto-found on `PATH` and the Homebrew dirs      |
| `NO_COLOR`                  | no flag — env only   | set to any value to disable ANSI                |

The web app is configured _only_ by environment variables, because a
`next start` process has no flag parser: `PRIVATIC_SOURCE`, `PRIVATIC_DEVICE`,
`PRIVATIC_MODE`, `PRIVATIC_QUESTION`, `PRIVATIC_LANGUAGE`,
`PRIVATIC_INTERVAL`, `PRIVATIC_HAZARD_EVERY`, `PRIVATIC_SPEAK`,
`PRIVATIC_TASHKEEL`, `PRIVATIC_TASHKEEL_ENGINE`, `PRIVATIC_TASHKEEL_MODEL`,
`OLLAMA_URL`, `OLLAMA_MODEL`.
Its defaults differ from the CLI's and are listed under
[The web app](#the-web-app).

A flag always beats the environment, and the environment beats the values you
chose in **/settings** (see [The settings file](#the-settings-file)). Env
values are parsed with Zod in each host: an unparseable value falls back to the
documented default instead of stopping the app, and numbers are not
range-checked. Numbers from argv are range-checked and exit 2. Any name not in
these tables is ignored.

Both hosts load a single root `.env.local` through `dotenv-cli`
(`dotenv -e ../../.env.local` in the host wrapper scripts — the root
`demo`/`start`/`once`/`doctor`/`devices` scripts stay unwrapped because
`pnpm run <script> -- --flag` injects a literal `--`). A real shell
environment always wins over the file, and a missing file is tolerated.
[`.env.example`](.env.example) documents every variable and its scope.

```bash
OLLAMA_MODEL=qwen3-vl:8b pnpm run once -- --plain --mute   # env + flags together
```

### Where the pictures come from

`--source` picks a `FrameSource`, and every one of them is something this
machine can reach directly — no network cameras to pair, no credentials to
manage, nothing to discover on a LAN.

| `--source`             | Device (`--device`, alias `--file` / `--dir`)                       | Needs    |
| ---------------------- | ------------------------------------------------------------------- | -------- |
| `webcam` **(default)** | capture-device index (or OS device name); `0` = the built-in camera | `ffmpeg` |
| `file`                 | folder of `.jpg`/`.png`/… images replayed in filename order         | —        |
| `demo`                 | ignored — draws a synthetic scene                                   | —        |

`pnpm devices` lists the capture devices. `--demo` (or `PRIVATIC_SOURCE=demo`)
runs the whole pipeline with no camera and no permissions, which is what the
tests and this README's examples use. Adding another source means implementing
`FrameSource` (`docs/ARCHITECTURE.md` §2) and export it from `packages/core`.

### The web app

```bash
pnpm web                     # dev server on http://localhost:3000
# or the production build:
pnpm --filter @web3web4/privatic-web build && pnpm --filter @web3web4/privatic-web start
```

Open the page: the caption card, live mode, camera thumbnail, stats and an
Environment panel all stream in over one SSE connection. Click **Voice on** to
let the browser speak (browsers only allow speech after a user gesture); tab
clicks, `space` and the mode buttons drive the same engine the CLI drives; the
**Spoken language** select changes the language the answer is written and spoken
in, for every tab.

The web server starts from environment variables, because a `next start`
process has no flag parser:

| Variable                   | Default                            | Meaning                                                   |
| -------------------------- | ---------------------------------- | --------------------------------------------------------- |
| `PRIVATIC_SOURCE`          | `demo`                             | `demo` \| `webcam` \| `file`                              |
| `PRIVATIC_DEVICE`          | per source                         | webcam index for `webcam`, folder of images for `file`    |
| `PRIVATIC_MODE`            | `guide`                            | starting assist mode                                      |
| `PRIVATIC_QUESTION`        | "What is directly in front of me?" | question for `ask` mode                                   |
| `PRIVATIC_LANGUAGE`        | `en`                               | `en` \| `de` \| `ar` \| `tr`, the opening spoken language |
| `PRIVATIC_INTERVAL`        | `5`                                | seconds between analyses                                  |
| `PRIVATIC_HAZARD_EVERY`    | `0`                                | also run a hazard check every Nth analysis (0 = off)      |
| `PRIVATIC_SPEAK`           | on                                 | `0`/`false`/`no`/`off` starts with browser speech off     |
| `PRIVATIC_TASHKEEL`        | on                                 | `0`/`false`/`no`/`off` stops the Arabic vowel pass        |
| `PRIVATIC_TASHKEEL_ENGINE` | `ichkil`                           | `ichkil` (local model) or `llm` (a text model in Ollama)  |
| `PRIVATIC_TASHKEEL_MODEL`  | `qwen3-vl:4b-instruct`             | text model that adds the Arabic short vowels              |
| `OLLAMA_URL`               | `http://127.0.0.1:11434`           | vision server                                             |
| `OLLAMA_MODEL`             | `qwen3-vl:2b-instruct`             | vision model                                              |
| `PRIVATIC_RECORD`          | off                                | keep a SQLite record of every analysed frame              |
| `PRIVATIC_HISTORY_DB`      | `~/.privatic/history.db`           | record file (implies `PRIVATIC_RECORD=1`)                 |
| `PRIVATIC_HISTORY_LIMIT`   | `2000`                             | newest records kept, older ones deleted                   |
| `PRIVATIC_SETTINGS_DB`     | `~/.privatic/settings.db`          | settings file (`off` disables it)                         |
| `PRIVATIC_SETTINGS`        | on                                 | `0` starts from the environment and ignores the file      |

```bash
PRIVATIC_SOURCE=webcam PRIVATIC_INTERVAL=3 pnpm web
```

Those are the startup values. Every one of them except `PRIVATIC_HISTORY_DB`
and `PRIVATIC_HISTORY_LIMIT` can also be changed while the server runs, on
**/settings** — see below, and is remembered for the next start.

One engine per server process, shared by every tab — the camera and the local
model are both single-tenant, so a second engine would fight itself. Two
browsers on the same server see the same captions; two servers can share one
Ollama, but only one may hold the camera.

### The pages

| Page        | What you get                                                        |
| ----------- | ------------------------------------------------------------------- |
| `/`         | The HUD: current picture, caption, stats, mode bar, Record panel    |
| `/settings` | Everything that can change while the server runs                    |
| `/history`  | The last picture processed and the older ones: image, input, output |

**/settings** is where the demo becomes the real camera. Choose **Webcam** and
a device, and the server reopens the frame source in place: same process, same
page, run not interrupted. If the camera cannot be opened — ffmpeg missing,
device busy, permission denied — the previous source keeps running and the page
says why. The same page lists the cameras the machine reports and the models
Ollama has pulled, and exposes the analyse interval, the hazard check
frequency, the vision model, the Ollama address, dedup, Arabic vowelling,
speech, the language, the mode, the question and the record. Those are the
capabilities the CLI configures with flags; nothing in the system is CLI-only.

_/api/sources_ backs the page: the live values, the device list and the model
list in one response, refreshed whenever a change is applied.

### Assist modes

| Key | Mode       | Answers                                                                                                 | Voice priority |
| --- | ---------- | ------------------------------------------------------------------------------------------------------- | -------------- |
| `g` | **guide**  | "Anything important about the scene in front of me?"                                                    | normal         |
| `r` | **read**   | "Transcribe the most prominent text."                                                                   | slow           |
| `f` | **find**   | "Is the object I asked about visible? Say only yes or no, then its position."                           | normal         |
| `p` | **person** | "Describe each visible face: apparent gender, apparent age, apparent emotion. Say 'no people' if none." | normal         |
| `s` | **social** | "How many people are visible, and what are they doing?"                                                 | normal         |
| `h` | **hazard** | "Only report immediate physical danger in my path. Answer 'clear' if none."                             | urgent         |
| `a` | **ask**    | Your own question, sent verbatim.                                                                       | normal         |

That is the English wording. `--language de`, `ar` or `tr` sends the same seven
tasks written in that language, and `ask` wraps your question in that language,
so a model that defaults to English still answers in the language you asked in.

Hazards outrank everything: while `--hazard-every N` is set, a hazard found on
a background check interrupts the voice mid-sentence. Modes that return nothing
say nothing — silence here means "nothing worth interrupting you for", so the
HUD shows it as a dim `nothing to report` line and a `nothing-to-report` stat
instead of a caption.

### The record: check what the model was shown and told

`--record` / `PRIVATIC_RECORD=1` keeps a local SQLite file of everything that
went into and came out of each analysis: the frame, the exact system and user
prompt in effect at that moment, the answer, and the outcome (`described`,
`nothing to say`, `no usable text`, `same as previous`, `model failed`). It is
off by default because the file holds camera images.

```bash
pnpm run start -- --record                              # ~/.privatic/history.db
pnpm run start -- --history-db /tmp/today.db            # a file of your choosing
node packages/cli/dist/main.js --history-list           # newest 20 records, then exit
node packages/cli/dist/main.js --history-list 50 --history-db /tmp/today.db
node packages/cli/dist/main.js --history-clear          # delete every record
```

The web app shows the same data: a **Record** panel under the HUD with the
newest entries, and **/history** — the last picture processed plus a paged list
of earlier ones, each openable to the stored image, both prompts and every
detail. It is a read-only view of the same file, so the CLI list and the page
always agree. Rows are timed by the moment the frame was captured; a frame the
engine chose not to speak was still recorded, and says `Spoken: Not spoken`.
Turning the record on or off does not need a restart — **/settings** opens or
closes the file in the running server.

```bash
PRIVATIC_RECORD=1 PRIVATIC_SOURCE=demo pnpm web          # then open /history
```

The file lives outside the repo (`~/.privatic/history.db`), rotates to the
newest `--history-limit` records (2000 by default), and is plain SQLite:
`sqlite3 ~/.privatic/history.db '.tables'` works. Deleting the file is the
documented way to erase everything — nothing else reads or uploads it.

### The settings file

The setup you chose is the next setup. Everything **/settings** can change is
written to a second SQLite file,
`~/.privatic/settings.db`, one row per setting. The next start — of the web
server or of the CLI — reads those rows, so a setup tuned once does not have to
be tuned again. A value stored there outranks `.env.local` and the environment;
a flag typed for this run outranks the stored value, and prints a `note` line
when it does. The stored file never holds the endpoint token: a secret is typed
per tab and kept in that tab only.

```bash
node packages/cli/dist/main.js --settings-clear         # forget every stored setting
PRIVATIC_SETTINGS=0 pnpm run doctor                     # one run on the environment alone
PRIVATIC_SETTINGS_DB=/tmp/try.db pnpm web               # a different file
```

`--settings-clear` empties the settings file only; `--history-clear` empties the
record only. `PRIVATIC_SETTINGS=0` leaves both files alone and runs on the
environment, which is the way to test a flag without undoing your setup.

## 2. Repository layout

```text
.
├── package.json                root scripts -> turbo; user-facing aliases
├── pnpm-workspace.yaml         packages/* + apps/*
├── turbo.json                  build · dev · typecheck · test task graph
├── tsconfig.base.json          shared strict compiler options
├── packages/
│   ├── core/                   @web3web4/privatic-core — the library
│   │   ├── src/
│   │   │   ├── types.ts        Frame / FrameSource / AssistMode contracts
│   │   │   ├── logger.ts       level filtering + injectable sink (host seam)
│   │   │   ├── sources/        webcam · file · demo + ffmpeg helpers
│   │   │   ├── vision/         ollama client, prompts, output sanitiser
│   │   │   ├── pipeline/       engine loop, dedup, hazard wording
│   │   │   ├── tools/          checkEnvironment() — what `pnpm run doctor` runs
│   │   │   └── audio/          OS speech engines + spoken-language table
│   │   └── test/               293 vitest tests
│   ├── history/               @web3web4/privatic-history — SQLite record of analysed frames
│   │   ├── src/                recorder.ts (openHistory store), forwarder.ts (engine -> store)
│   │   └── test/               22 vitest tests
│   ├── settings/              @web3web4/privatic-settings — SQLite store of the setup
│   │   ├── src/                store.ts (openSettings, key table), limits.ts (shared bounds)
│   │   └── test/               14 vitest tests
│   └── cli/                    privaticai — terminal host, installs `privatic`
│       ├── src/                main.ts (composition root), config.ts, settings.ts, terminal.ts,
│       │                       history.ts, ui/
│       └── test/               84 vitest tests
├── apps/
│   └── web/                    @web3web4/privatic-web — Next.js host
│       ├── src/
│       │   ├── server/         settings, session (engine singleton), http, health, shutdown
│       │   ├── shared/         protocol.ts — the wire types both sides compile against
│       │   ├── components/     hud + mode-bar/caption/stats/frame/health/history panels,
│       │   │                   use-hud + use-history hooks, history-api.ts,
│       │   │                   speech.ts (speechSynthesis adapter), labels.ts (display labels)
│       │   ├── instrumentation.ts  Next register() -> installs the SIGTERM/SIGINT hook
│       │   └── app/            App Router shell + /history +
│       │                       /api/{state,events,frame.jpg,health,command,history,history/[id]}
│       └── test/               234 vitest tests
└── docs/                       requirements · architecture · decisions · verification · branding · speech languages
```

### Import rules (enforced by the package manifests)

```text
apps/web          ──► @web3web4/privatic-core, @web3web4/privatic-history,
                      @web3web4/privatic-settings                (plus next/react)
packages/cli      ──► @web3web4/privatic-core, @web3web4/privatic-history,
                      @web3web4/privatic-settings
packages/history  ──► node:sqlite          (0 dependencies; core for types only)
packages/settings ──► node:sqlite          (0 dependencies)
packages/core     ──► sharp                (1 dependency)
```

| Subpath                                | Contents                                                                |
| -------------------------------------- | ----------------------------------------------------------------------- |
| `@web3web4/privatic-core`              | engine, sources, vision, logger, health, devices, speech                |
| `@web3web4/privatic-core/modes`        | `MODES`, `MODE_ORDER`, `isAssistMode()` (the prompt/badge table)        |
| `@web3web4/privatic-core/types`        | types only (`Frame`, `FrameSource`, `AssistMode`, …), 0 runtime exports |
| `@web3web4/privatic-core/package.json` | for tooling that inspects the package                                   |
| `@web3web4/privatic-settings`          | the settings file: `openSettings`, `SETTING_KEYS`, the key table        |
| `@web3web4/privatic-settings/limits`   | shared bounds (e.g. `HISTORY_LIMIT_MAX`) a browser may import           |

Nothing else is importable: `package.json` `exports` lists only those, and
`sideEffects: false` lets bundlers drop what a host does not use.

## 3. Cross-platform

Capture and speech are selected per OS, and the web app adds a fourth platform:
the browser.

|        | macOS          | Windows                                     | Linux       | browser (web app)        |
| ------ | -------------- | ------------------------------------------- | ----------- | ------------------------ |
| Camera | `avfoundation` | `-f dshow`                                  | v4l2        | — (server captures)      |
| Speech | `say`          | SAPI `Add-Type -AssemblyName System.Speech` | `espeak-ng` | `window.speechSynthesis` |

Windows notes: list devices with `pnpm run devices` (names differ from indices)
and pass the exact name: `pnpm run start -- --device "Integrated Camera"`.
PowerShell speech is `System.Speech`, shipped with .NET — no driver or NuGet
package needed.

Mobile is a port, not a rewrite — implement `FrameSource` (camera API →
`Frame`) and `SpeechEngine` (`speak(text, priority, {interruptible})`) plus a
render loop; the engine, prompts, dedup, latency budget and failure ladder
come along unchanged. `apps/web` is the worked example of exactly that: a host
that replaced the terminal and `/usr/bin/say` with a browser and
`speechSynthesis`, without touching `packages/core`. README §6 maps the rest.

### Model latency budget (measured on Apple M4 Pro)

| Model                                | ~Cold  | ~Warm | Quality                                            |
| ------------------------------------ | ------ | ----- | -------------------------------------------------- |
| `qwen3-vl:2b-instruct` **(default)** | ~2 s   | < 1 s | good; non-thinking, so the latency floor stays low |
| `qwen3-vl:8b`                        | ~3–4 s | ~3 s  | best local text rendering                          |
| `minicpm-v4.6:8b`                    | ~4 s   | ~2 s  | very good                                          |
| `qwen2.5vl:3b`                       | ~5 s   | ~4 s  | good; thinking traces need stripping               |
| `llama3.2-vision:11b`                | ~5–8 s | ~2 s  | strong but slow cold                               |

Warm = steady state at 1 frame/10 s. The default `qwen3-vl:2b-instruct` is the
right answer for an alertness aid: ~2 s cold on an M-class GPU, and it stays
under the 25 s deadline even on a cold first call. If your budget is tighter:
`ollama pull qwen3-vl:2b-instruct`.

## 4. How it works

```mermaid
flowchart LR
    subgraph core["@web3web4/privatic-core"]
      C[FrameSource<br/>webcam | file | demo] -->|newest frame| T[tick]
      P[prompt table] --> PB[prompt builder]
      T --> PB --> O[Ollama vision<br/>deadline + retries]
      O --> S[sanitise: strip chain-of-thought,<br/>timestamps, meta chatter]
      S --> D{dedup<br/>20 s window}
      D -->|new| EV[event bus<br/>caption | silent | error]
      D -->|repeat| SI[silent: no new info]
      T -.->|every Nth tick| H[hazard check<br/>priority=high]
      H -->|danger!| EV
      W[latest frame<br/>in-memory thumbnail]
    end
    EV --> CLI[cli: ANSI HUD + OS TTS<br/>interrupt on high priority]
    EV --> WEB[web: SSE -> React HUD<br/>+ speechSynthesis]
    W --> WEB
```

- **Decoupled capture** — every source honours `waitForFirstFrame(timeout)`
  (macOS can take ~2 s to deliver frames after the permission grant) and never
  blocks the engine. Each source also owns its child process and kills only
  what it started.
- **Host as subscriber** — the engine `EventEmitter`s `description`, `silent`,
  `error` and `vision-unsupported`. The CLI renders ANSI and calls OS speech;
  the web app forwards the same events as JSON over SSE. Neither imports the
  other.
- **Interruptible speech** — `priority: 'high'` (hazard) kills the current
  utterance, because danger outranks narration; `slow` reads text more
  deliberately.
- **Silence is visible** — when a mode says nothing, hosts still get a `silent`
  event with a reason (`no-result` / `empty`), so the user can tell "checked
  and clear" from "broken".
- **Duplicate suppression** — normalised-text key + a 20 s sliding window and a
  2.5 s minimum speech gap, since an unchanged scene should not repeat.
  Toggle with `--no-dedup`.
- **One log stream** — the core logs through `logger.ts`, whose level filter and
  sink the host injects (`setLogLevel`, `setLogSink`). The CLI pretty-prints to
  stderr; the web app forwards `warn`+ records into the HUD log box. Library
  code never writes to stdout directly, so hosts keep the terminal clean.

### Using the library directly

```ts
import {
  Engine,
  DemoSource,
  OllamaVision,
  setLogSink,
  type Description,
} from '@web3web4/privatic-core';

// Route the library's log stream wherever this host wants it.
setLogSink((rec) => console.error(`[${rec.level}] [${rec.ns}]`, ...rec.args));

const source = new DemoSource({ intervalSec: 2 });
const vision = new OllamaVision({
  baseUrl: 'http://127.0.0.1:11434',
  model: 'qwen3-vl:2b-instruct',
  timeoutMs: 25_000,
  temperature: 0.2,
  numPredict: 64,
  thinkingBudget: 0,
  keepAlive: '5m',
});
const engine = new Engine(source, vision, { mode: 'guide', analyzeIntervalSec: 5 });

engine.on('description', (d: Description) => console.log(`[${d.mode}] ${d.text}`));
engine.on('silent', (info) => console.log(`silent: ${info.reason}`));
engine.on('error', (err) => console.error(`vision: ${err.message}`));

await source.start();
await source.waitForFirstFrame(15_000);
engine.start();
// later: engine.stop(); await source.stop();
```

The CLI (`packages/cli/src/main.ts`) and the web session
(`apps/web/src/server/session.ts`) are the two reference composition roots:
source + vision + options in, events out. `EngineOptions` is plain data, so a
new host needs no config parser.

## 5. Scripts you'll actually use

Root (workspace):

| Command                                                                       | Effect                                                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                                                                    | watch mode for every package (turbo `--parallel`)                                                      |
| `pnpm build`                                                                  | compile core, history, settings, CLI, then `next build`                                                |
| `pnpm typecheck`                                                              | all packages, including tests and `next-env.d.ts`                                                      |
| `pnpm test`                                                                   | 669 vitest tests across the five packages                                                              |
| `pnpm lint` / `pnpm lint:fix`                                                 | ESLint (flat config at the repo root) over the whole workspace                                         |
| `pnpm format` / `pnpm format:check`                                           | Prettier write / check                                                                                 |
| `pnpm lint:md`                                                                | markdownlint over every tracked Markdown file                                                          |
| `pnpm demo` / `pnpm start` / `pnpm once` / `pnpm run doctor` / `pnpm devices` | the CLI, via `pnpm --filter privaticai …` (doctor needs `run` — bare `pnpm doctor` is pnpm's built-in) |
| `pnpm web`                                                                    | `next dev` for the web app                                                                             |
| `pnpm clean`                                                                  | remove `dist/`, `.next/`, `.turbo/` (does **not** remove `node_modules`)                               |

Fast self-test of the pipeline without a camera or speakers — used constantly
during development:

```bash
node packages/cli/dist/main.js --demo --once --plain --mute     # exit 0 = a sentence was produced
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute
```

Live run that will not make noise:

```bash
node packages/cli/dist/main.js --source webcam --duration 20 --plain --mute
```

## 6. Roadmap to mobile (from the POC's goal: "run on any platform")

| Target             | Camera → `FrameSource`                                                      | Speech → `SpeechEngine`                               | Notes                                                 |
| ------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------- |
| iOS                | `AVCaptureSession` still-image output                                       | `AVSpeechSynthesizer` + ducking (`AVAudioSession`)    | the `FrameSource` port is the whole camera story      |
| Android            | `CameraX` ImageAnalysis → JPEG                                              | `TextToSpeech` + `AUDIO_FOCUS_TRANSIENT`              | foreground service for continuous capture             |
| Browser / PWA      | `getUserMedia` on the client, or the server-side `webcam` source as shipped | **`speechSynthesis` — already shipped in `apps/web`** | the server holds the camera; captions stream over SSE |
| Raspberry Pi kiosk | `v4l2` (already supported)                                                  | `espeak-ng` (already supported)                       | run `pnpm start -- --plain` headless                  |

The web app is the second host and the pattern for a third: the camera→model
pipeline, prompts and failure ladder are portable by construction; per-platform
work is limited to the two small interfaces plus UI.

## 7. Troubleshooting

| Symptom                                              | Cause & fix                                                                                                                              |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Ollama is not running at http://127.0.0.1:11434`    | start Ollama (`ollama serve`), then `pnpm run doctor`                                                                                    |
| `Model "X" cannot read images`                       | pull the default: `ollama pull qwen3-vl:2b-instruct`                                                                                     |
| `No frames arrived` (webcam)                         | wrong index → `pnpm devices`; macOS camera permission for your terminal app                                                              |
| Speech silent                                        | `pnpm run doctor` shows the TTS row; `--mute` may be set; speech fails silently **by design** — narration must never block vision        |
| Model replies with a chain of thought                | use a non-thinking model (`qwen3-vl:*-instruct`, `minicpm-v4.6`, `moondream`) — see `docs/DESIGN-DECISIONS.md` D4                        |
| Every frame reads identical                          | expected for a static scene — that is what `nothing-to-report` means; `--no-dedup` disables the guard                                    |
| `Unknown option "--"`                                | you passed flags without `run` + `--`; use `pnpm run start -- --once`                                                                    |
| Web page shows "waiting for the first frame" forever | check the Environment panel (auto-runs a health check) or `curl localhost:3000/api/state`; run `pnpm run doctor`                         |
| Web captions appear but the browser is silent        | click **Voice on** — browsers block `speechSynthesis` until a user gesture                                                               |
| It speaks the wrong language, or stays silent        | no voice installed for that language: `privatic --language list` (web: the select's note), then `docs/SPEECH-LANGUAGES.md`               |
| Arabic comes out with few or no vowel marks          | `pnpm run doctor` shows the voweller; install it with `pnpm --filter @web3web4/privatic-core add ichkil`, or use `--tashkeel-engine llm` |
| Camera still held after `Ctrl-C` on `pnpm web`       | the server releases it via SIGTERM; check with `ps -eo pid,command \| grep ffmpeg` and kill the PID                                      |
| The next run hangs silently                          | an orphaned `ffmpeg` holds the camera: `ps -eo pid,etime,command \| grep ffmpeg` and kill the PID                                        |

## 8. Documentation map

| File                       | Answers                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                | entry point for AI agents: commands, rules, gotchas                                                                                                 |
| `docs/REQUIREMENTS.md`     | what was asked for, acceptance criteria, standing instructions                                                                                      |
| `docs/ARCHITECTURE.md`     | how it is built: data flow, packages, contracts, port to mobile                                                                                     |
| `docs/DESIGN-DECISIONS.md` | why it is built this way (ADR-style, includes the traps)                                                                                            |
| `docs/VERIFICATION.md`     | what was tested, with real observed output, and how to re-run it                                                                                    |
| `docs/BRANDING.md`         | brand system in use: AI ⇄ Eye rule, owned domains, slogans, voice rules, vocabulary                                                                 |
| `docs/SPEECH-LANGUAGES.md` | install a voice for a language on each OS and browser, which languages each model answers in                                                        |
| `docs/archive/NAMING.md`   | archived naming research: how the current names were chosen                                                                                         |
| `task-plans/`              | task-plan artifacts (`todo/` → `done/`), the ordered work list in `todo/backlog.md`, `todo/scratch.md`                                              |
| `agents-instructions/`     | static agent guidance: tech stack, engineering patterns, architectural decisions, operational gotchas, deliberate divergences from the org standard |

## 9. License

MIT — see `LICENSE`.
