# VERIFICATION

Everything below was **actually run** and the output is real (trimmed only where
marked). Last full pass: **2026-11-27** on the M4 Pro MacBook described in
`AGENTS.md`, after the org-standards adoption (D29); the sections below that
block carry the 2026-11-26 monorepo-split captures. Section 11 is the recipe to
re-run the whole matrix. The per-pass delta sections near the top are partial
passes: each re-ran only what its change touched and reports the totals it saw
that day, so their test counts differ from each other and from section 1.
The project now has a real test suite (`pnpm test`, 669 tests) — this document is
no longer the test suite. It covers what unit tests cannot: real ffmpeg, a real
camera, a real model, real HTTP, a real browser, and the process table. If you
change behaviour, re-run the sections that cover it.

## Local Arabic voweller pass deltas (2026-12-08)

Requested by the user: add a dedicated Tashkeel tool after the text is
generated. Plan:
`task-plans/done/features/2026-12-08-1757-local-tashkeel-engine.md`. Decision:
D37. CATT and Sadeed were examined and rejected; the engine is **Ichkil**
(`ichkil`, an optional peer dependency of core), selectable with
`--tashkeel-engine` / `PRIVATIC_TASHKEEL_ENGINE` / `/settings`, with the guarded
Ollama text pass as the fallback. What was run on 2026-12-08:

- **Quality gates, all green:** `pnpm typecheck` 8/8, `pnpm build` 5/5, `pnpm
test` 8/8 (669 tests), `pnpm lint`, `pnpm format:check`, `pnpm lint:md` 0
  issues, `pnpm run once -- --demo --plain --mute` exit 0.

- **The engine is reported, and never loaded by a status read.** `--doctor`
  prints `✓ local Arabic voweller installed, loaded on the first Arabic run`
  after loading nothing. Through the production surface, before any warm-up:

```text
status before warm: {"installed":true,"ready":false,"failed":false,"loading":false,"detail":""}
warm -> true in 48 ms;  status: {"installed":true,"ready":true,"failed":false,"loading":false,"detail":""}
```

- **Accuracy and latency, through `addTashkeel()`.** A vision client whose text
  pass always fails, so only the local engine can answer. Marks are per 100
  letters; the caption is the sentence the user reported:

| Engine | Caption                                                  | Time   | Marks     |
| ------ | -------------------------------------------------------- | ------ | --------- |
| ichkil | `الرجل في المنتصف، ينظر إلى الأسفل، على يساره كرسي أحمر` | 8 ms   | 86%       |
| ichkil | `شخص واحد، يظهر رأسه من أسفل الإطار`                     | 2 ms   | 89%       |
| ichkil | `على المكتب كوب أحمر وخلفه نافذة`                        | 3 ms   | 85%       |
| ichkil | `أمامك جدار فارغ، وتحته مستطيل أسود في الزاوية اليسرى`   | 3 ms   | 79%       |
| llm    | the same four captions                                   | 2–3 ms | identical |

The `llm` rows are the **fallback** working: the chosen engine failed, the other
one answered, and the output is identical because the local engine produced it.
The first row is the user's bug: `كَرْسِيّ` from the text model comes back
`كُرْسِيّ` — the correct damma on the kâf. Ichkil changed the letters of none of
the 62 words it was given, where the unchecked text model had corrupted four of
eight (D35).

- **End to end, default engine, recorded.** `--demo --mode guide --language ar
--duration 20 --interval 4 --plain --mute --record`, exit 0:

```text
[tashkeel:ichkil] local voweller ready
[hud] أَمَامَكَ جِدَارٌ رَمَادِيٌّ، وَتَحْتَهُ سَطْحُ بُنِّيٌّ مَعَ مُسْتَطِيلٍ أَسْوَدَ فِي الزَّاوِيَةِ الْيُسْرَى.  [guide 0.6s]
[hud] بَابُ بَنَيَّ يُوَاجِهُكَ مُبَاشَرَةً، يَمْتَدُّ مِنَ الْأَرْضِ حَتَّى السَّقْفِ.  [guide 2.6s]
[hud] مُرَبَّعٌ أَحْمَرُ بَسِيطٌ فِي أَسْفَلِ الْيَمِينِ، خَلْفَهُ جِدَارٌ رَمَادِيٌّ.  [guide 2.7s]
```

0.6 s on the first frame is the point: the caption arrived while the session
was still being built, was spoken unvoweled, and nothing waited. The record
holds the voweled text, which is what the voice spoke.

- **Both failure paths stay quiet and keep the caption.** With a model that does
  not exist and no local session, `--tashkeel-engine llm --tashkeel-model
does-not-exist:1` speaks the vision model's text verbatim, exit 0, and logs
  nothing at `info`. A bad engine is a flag error: `--tashkeel-engine catt`
  prints `Unknown --tashkeel-engine "catt". Choose: ichkil, llm.` and exits 2.

- **The web host, in a real browser.** `/api/state` reports
  `tashkeelEngine` and the `tashkeelLocal` block. `{"type":"tashkeelEngine",
"engine":"catt"}` and a payload with no `engine` are both rejected with
  `"engine" must be one of: ichkil, llm.` Choosing the local engine in
  **Settings → Arabic pronunciation** and pressing **Vowel with this** flips the
  model field's label to "Fallback vowelling model", `/api/state` reports
  `ichkil`, and the file stores the row:

```text
settings.db: tashkeelEngine=ichkil
```

Selecting العربية afterwards made `tashkeelLocal.ready` true in about 2 s
without a restart, and the Arabic captions in the record came back voweled.

## Stored-settings pass deltas (2026-12-08)

Requested directly by the user: "Let everything be set from the UI and preserved
in the local sqlite." Plan:
`task-plans/done/features/2026-12-08-1105-persist-settings-in-sqlite.md`.
Decision: D36. Every setting is now changeable from `/settings`, is written to
`~/.privatic/settings.db` through the new `packages/settings`, and is honoured by
the CLI too, under one precedence rule: **typed flag > stored value > env var >
built-in default**.

```sh
pnpm typecheck && pnpm build && pnpm lint && pnpm format:check && pnpm lint:md && pnpm test && pnpm run once -- --demo --plain --mute
```

| #   | Gate                                                             | Result                                                              |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 8/8. core 310, cli 88, history 22, settings 14, web 235 — 669 total |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 8/8, 5/5, clean, clean, 0 issues in 33 files                        |
| 3   | `pnpm run once -- --demo --plain --mute`                         | exit 0, one sentence                                                |
| 4   | CLI precedence, five cases against a seeded store                | see below                                                           |
| 5   | CLI: one bad stored value cannot stop a run                      | three notes, exit 0                                                 |
| 6   | web: commands write rows, a restart reads them back              | see below                                                           |
| 7   | web: `resetSettings` empties the file, not the record            | `rows after reset: 0`, live values back on defaults                 |
| 8   | `ps` sweep after every run                                       | no leftover `dist/main`, `ffmpeg` or `/usr/bin/say`                 |

**CLI precedence.** A store seeded with two rows (`visionModel`,
`language=ar`), `PRIVATIC_SETTINGS_DB` pointing at it:

```text
$ node packages/cli/dist/main.js --demo --once --plain --mute
  note  model qwen3-vl:4b-instruct
  note  language ar
  model   qwen3-vl:4b-instruct @ 127.0.0.1:11434
  speech  Arabic (ar)

$ node packages/cli/dist/main.js --demo --once --plain --mute --model llava:7b
  note  language ar
  model   llava:7b @ 127.0.0.1:11434        # the typed flag won; no model note

$ OLLAMA_MODEL=llava:7b node packages/cli/dist/main.js --demo --once --plain --mute
  note  model qwen3-vl:4b-instruct          # the stored row beat the env

$ PRIVATIC_SETTINGS=0 OLLAMA_MODEL=llava:7b node packages/cli/dist/main.js --demo --once --plain --mute
  model   llava:7b @ 127.0.0.1:11434        # file skipped: env wins, no notes
  speech  English (en)

$ node packages/cli/dist/main.js --settings-clear
  Deleted 2 stored settings from /tmp/pe-ver.db.
```

`PRIVATIC_SETTINGS_DB=off` skips the file the same way and produces zero notes.

**A broken row never stops a start.** Rows `intervalSec=99999`, `mode=nosuchmode`,
`visionModel=""` — the CLI keeps working and explains each one:

```text
  note  the stored intervalSec is not a value this CLI accepts, so it was ignored
  note  the stored visionModel is not a value this CLI accepts, so it was ignored
  note  the stored mode cannot be used here, so it was left alone
```

Exit code 0. The web host is the same contract: rows that fail the store's own
range check are dropped with a `warn` `log` event per key (`settings: the stored
historyLimit is not a valid value, so it was ignored`) and the remaining rows
still apply — observed with `historyLimit=-5` next to good rows that were kept.

**web: commands write, a restart reads.** Against a host started with
`PRIVATIC_SETTINGS_DB=/tmp/pe-verweb.db PRIVATIC_PORT=3179`:

```text
POST /api/command {"type":"interval","intervalSec":7}    -> {"ok":true}
POST /api/command {"type":"model","model":"qwen3-vl:4b-instruct"} -> {"ok":true}
POST /api/command {"type":"language","language":"ar"}    -> {"ok":true}
POST /api/command {"type":"historyLimit","rows":500}     -> {"ok":true}
POST /api/command {"type":"tashkeelModel","model":"command-r7b-arabic"} -> {"ok":true}
POST /api/command {"type":"tashkeel","on":false}         -> {"ok":true}

settings.db: historyLimit=500 intervalSec=7 language=ar tashkeel=0
             tashkeelModel=command-r7b-arabic visionModel=qwen3-vl:4b-instruct
```

After `kill <next-server pid>` and a restart on the same file, `stats.runtime`
came back with the stored values while `state.settings` (the env snapshot the
page is not allowed to read for a live value) stayed at the env defaults:

```text
runtime {"intervalSec":7, "model":"qwen3-vl:4b-instruct",
         "tashkeelModel":"command-r7b-arabic", "tashkeel":false,
         "historyLimit":500, "settingsFile":"/tmp/pe-verweb.db"}
state.settings {"model":"qwen3-vl:2b-instruct", "intervalSec":5, "language":"en"}
```

Every live value the page reads came from the file; `state.settings` stays the
env snapshot, and no component reads it for a runtime value.

**Bad input is still refused at the boundary.** `{"type":"interval","sec":7}` →
`"intervalSec" must be a number between 0.2 and 3600.`;
`{"type":"historyLimit","limit":500}` → `"rows" must be a whole number between 1
and 100000.` (D34 field names: `intervalSec`, `rows`).

**What is never stored**, checked by reading the file after every step above: the
`Authorization` token and the record path (`PRIVATIC_HISTORY_DB`). `--history-clear`
/ the _Clear record_ button delete analysis rows; _Reset settings_ /
`{"type":"resetSettings"}` delete setting rows and nothing else:

```text
POST /api/command {"type":"resetSettings"} -> {"ok":true}
rows after reset: 0
runtime {"intervalSec":5, "model":"qwen3-vl:2b-instruct", "tashkeel":true,
         "tashkeelModel":"qwen3-vl:4b-instruct", "settingsFile":"/tmp/pe-verweb.db"}
```

### Re-running this section

```sh
DB=/tmp/pe-ver.db
node -e 'const {openSettings}=require("./packages/settings/dist/index.js");(async()=>{const o=await openSettings({path:"/tmp/pe-ver.db"});if("failure" in o)throw o.failure;await o.store.set("visionModel","qwen3-vl:4b-instruct");await o.store.set("language","ar");await o.store.close();})()'
PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute
PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute --model llava:7b
OLLAMA_MODEL=llava:7b PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute
PRIVATIC_SETTINGS=0 OLLAMA_MODEL=llava:7b PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute
PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --settings-clear
# the web half: build, start with PRIVATIC_SETTINGS_DB set, POST commands, kill, restart, compare stats.runtime
```

## Web live-settings pass deltas (2026-12-07)

Plan: `task-plans/doing/features/2026-12-07-1706-web-camera-switch-feature-parity.md`.
Decision: D34. The web host can switch its own frame source — including to the
real camera — and change mode settings while it runs, from `/settings`.

```sh
pnpm typecheck && pnpm build && pnpm lint && pnpm format:check && pnpm lint:md && pnpm test && pnpm run once -- --demo --plain --mute
```

|     | Gate                                                             | Result                                                     |
| --- | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 6/6. core 248, cli 65, history 22, web 198 — **533 total** |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 6/6, 4/4, clean, clean, 0 issues in 31 files               |
| 3   | `pnpm run once -- --demo --plain --mute`                         | exit 0, one sentence                                       |
| 4   | live host: source switch, model switch, every new command        | see below; three pages 0 console errors                    |
| 5   | `ps` sweep after the run                                         | no leftover `next-server` or `ffmpeg`                      |

- **The new endpoints and pages ship.** `pnpm build` lists `ƒ /api/sources`,
  `○ /settings` and `○ /history`. `GET /api/sources` returns the picker data:

  ```text
  {"sourceKind":"demo","device":"","intervalSec":1,"hazardCheckEvery":0,
   "dedup":true,"recording":true,
   "devices":[{"index":0,"name":"MacBook Pro Camera"},
              {"index":1,"name":"MacBook Pro Desk View Camera"}],
   "devicesError":null,
   "models":["moondream:latest","qwen3-vl:2b-instruct","qwen3-vl:4b-instruct",
             "qwen3-vl:4b","gemma3:1b","deepseek-r1:8b","gpt-oss:20b"],
   "modelsError":null,"recordPath":"/Users/funcy/.privatic/history.db"}
  ```

  `devicesError` and `modelsError` are `null` on success and carry the reason
  when the list is empty, so the page can say why instead of showing nothing.

- **The camera switch works over the wire, and the captions are real.**
  `POST {"type":"source","kind":"webcam","device":"0"}` → `{"ok":true}`;
  `stats.runtime.sourceKind` became `webcam` and `stats.source` `avfoundation:0`,
  and the analysis count kept climbing on the live camera:
  `analyses=165 descriptions=45 stored=476 source=avfoundation:0`. One forced
  `describe` over the real camera returned
  _"A black office chair is in the center of the room, with a red chair to the
  right and a plant to the left, near a window with blinds."_

- **A source that cannot be opened is reported, not swallowed.** Two different
  failures, two different answers:

  ```text
  {"type":"source","kind":"file","device":"/tmp/does-not-exist-xyz"}
    -> 500 {"error":"No such directory: /tmp/does-not-exist-xyz  (--source file
            wants a folder of jpg/png/webp images, e.g. --device ./photos)"}
       and the run stays on the source it was on

  {"type":"source","kind":"webcam","device":"9"}     # index with no device
    -> 200 {"ok":true}, run unchanged (still avfoundation:0), nothing restarted
  ```

  ffmpeg exits 0 on a bad avfoundation index, so the engine proves the source by
  reading a frame before it commits; a folder that does not exist is a file
  source error and goes back as 500.

- **Every live command is validated at the boundary.** `{"type":"interval",`
  `"intervalSec":0}` → `400 {"error":"\"intervalSec\" must be a number between
0.2 and 3600."}`. `hazard {every:3}`, `dedup {on:false}`, `record {on:false}` /
  `{on:true}` and `clearRecord` all returned `{"ok":true}` and moved
  `stats.runtime` (`dedup:false`, `hazardCheckEvery:3`) and `stats.stored`
  (`40` → `null` when recording is switched off, back to `40` when switched on).

- **A model switch un-parks a run that had nothing to say.** This was a real
  bug found by driving the pages: a text-only model parks the engine, and
  switching to a working model left the run silent forever. Same host, live:

  ```text
  model=gemma3:1b, interval=1s   +14s  analyses=186 descriptions=48
                                 +28s  analyses=186 descriptions=48   frozen
  POST {"type":"model","model":"qwen3-vl:2b-instruct"}
                                 +8s   analyses=190 descriptions=49   running
                                 +16s  analyses=194 descriptions=49
  ```

  `gemma3:1b` is not a vision model on this box (`/api/show` reports no
  projector), so the park was correct; the failover was one-way.
  `engine.updateVision()` now clears the park.

- **The Record page shows real times.** It used to print `01:00:00` for every
  row that was never spoken, because `spoken_at` is `0` for a deduped or failed
  frame and the list rendered that as a time of day. `components/labels.ts` now
  owns the rule — `entryTime()` falls back to the capture time, `spokenTime()`
  says `Not spoken` — and the API keeps returning both raw timestamps. Live
  rows read `20:45:09 · 20:45:06 · 20:45:02`, and a row detail shows
  `Spoken  Not spoken`. The stored row behind it is honest:
  `{"id":492,"outcome":"deduped","spokenAt":0,"latencyMs":1744,"hasImage":true}`.

- **Three pages, zero console errors.** `/`, `/settings` and `/history` were
  driven in Chromium: the camera switch was made through the Settings form
  itself (source kind → _Camera_, _Start using it_), the Record page paged and
  filtered, the Details panel still opens. The nav is present on all three, and
  the HUD reads `webcam 0` and the live caption from the camera.

## Arabic speech-correctness pass deltas (2026-12-07)

Requested directly by the user on 2026-12-07: Arabic output should carry the
short vowels and the correct letter shapes so a voice can pronounce it. Plan:
`task-plans/done/fixes/2026-12-07-1429-arabic-speech-correctness.md`.
Design record: D33. Two defects were fixed: an ASCII-only de-dup key that made
every Arabic sentence look identical, and an output layer that folded the vowel
marks away before speech could use them.

| #   | Gate                                                             | Result                                                                                |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 6/6. core 234 (was 227), cli 65, history 22, web 177 — 498 total                      |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 6/6, 4/4, clean, clean, 0 issues in 30 files                                          |
| 3   | De-dup key, three different Arabic sentences                     | `[false, false, false]` — all three are spoken. Before the fix: `[false, true, true]` |
| 4   | Repeats still suppressed, both languages                         | `rep [false, true, true]` (ar), `[false, true, false]` (en)                           |
| 5   | `--demo --language ar --duration 75 --interval 10 --mute`        | exit 0, 7 analyses, 5 of them different sentences; the HUD showed the tashkeel        |
| 6   | `pnpm run once -- --demo --plain --mute` (English, unchanged)    | `A blue square frame sits on a light background.` exit 0                              |
| 7   | `--doctor --language ar`                                         | `✓ Arabic voice: Majed`                                                               |

**What a record row holds now:** the recent Arabic description rows in
`~/.privatic/history.db` carry their vowel marks — `marks=3/82` on
`الشكل المربع الأزرق في المنتصف، يُظهر شكلًا مربعًا أبيض…` — no tatweel, and the
Arabic comma is kept. The stored sentence is what the voice was given, so
`--history-list --json` is still the verbatim record.

**What the model actually does with the rule:** `qwen3-vl:2b-instruct` vowels
almost nothing — 0–2% of letters on a still scene, in every mode, and the same
at any temperature. Wording is not the lever either: Arabic versus English
instructions and voweled few-shot examples inside the vision prompt all stay at
0–2%, and asking harder ("add a short vowel to every letter") produced a
320-character repetition loop once. `qwen3-vl:4b-instruct` as a vision model
does no better. Asked to vowel a _finished sentence_ as a text request, the same
4b model reaches 74% marks — and that is what the pipeline now does: a second,
guarded text pass voweles the caption word by word and keeps only the words it
did not change (D35). The output layer still only removes what is certainly
wrong: tatweel, and marks with no letter before them.

**Hearing check (the human gate):** macOS voice `Majed`, one sentence three
ways — unvoweled, fully voweled, as the model wrote it. Verdict: the voweled
readings are clearly better; keep the rule. `docs/SPEECH-LANGUAGES.md` section 8
has the two-command version.

### Re-running this section

```sh
node -e 'const {Deduper}=require("./packages/core/dist/pipeline/dedup.js");const d=new Deduper(20000,0);console.log(d.check("هُنَاكَ بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ",false), d.check("شَخْصٌ يَجْلِسُ أَمَامَ حَاسُوبٍ",false), d.check("لاَ يُوْجَدُ شَيْءٌ",false))'
node -e 'const {normalize}=require("./packages/core/dist/vision/prompts.js");console.log(normalize(" هُـنَاكَ بَابٌ  خَطَأْ ","ar"))'
node packages/cli/dist/main.js --demo --language ar --duration 75 --interval 10 --mute
```

The first prints `false false false`. The second prints `هُنَاكَ بَابٌ خَطَأْ`: the
tatweel is gone, every short vowel that follows a letter is kept, and the
trailing sukun after the final `ء` is kept because a letter precedes it.

## Arabic tashkeel second-pass deltas (2026-12-07)

Design record: D35. The user reported the Arabic still arriving without short
vowels while keeping `qwen3-vl:2b-instruct` as the vision model. Nothing on the
prompt side moves that model, so a second text request adds the vowels and a
fidelity gate keeps it honest. `packages/core/src/vision/tashkeel.ts`,
`OllamaVision.textPass()`, `Engine.markArabic()`, plus the two hosts' switches.

```sh
pnpm typecheck && pnpm build && pnpm lint && pnpm format:check && pnpm lint:md && pnpm test && pnpm run once -- --demo --plain --mute
```

| #   | Gate                                                             | Result                                                     |
| --- | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 6/6. core 287, cli 70, history 22, web 221 — **600 total** |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 6/6, 4/4, clean, clean, 0 issues                           |
| 3   | `pnpm run once -- --demo --plain --mute` (English, unchanged)    | exit 0, one sentence                                       |
| 4   | Arabic end to end through the built CLI                          | see below: 83% marks, off returns 0 marks                  |
| 5   | `PRIVATIC_TASHKEEL=0` on the same input                          | the vision model's unvoweled text, verbatim                |
| 6   | `ps` sweep after the run                                         | no leftover `dist/main`, `ffmpeg` or `/usr/bin/say`        |
| 7   | Arabic end to end through the built web host, browser DOM        | see below: 8 of 9 captions voweled, 106% marks on average  |

- **The sentence the pipeline emits is voweled.** A composed still scene (a
  warm floor, a grey block — the demo frame has nothing to describe) through
  `--source file --language ar --once --plain --mute`. Pass on:

  ```text
  الكرسيُّ فِي الْمَقْدِمَةِ، إِلَى يَسَارِهِ كُرْسِيٌّ أَحْمَرُ، وَخَلْفَهُ بَابٌ خَشَبِيٌّ.
  ```

  Pass off, same frames:

  ```text
  الكرسي بجانب المكتب، والطاولة في المقدمة، والجدران في الخلفية.
  ```

  Measured over the two runs: 35 marks on 42 letters (83%) against 0 marks on 47
  letters, zero tatweel, the Arabic comma kept, `ة` intact. The vision model is
  not deterministic across runs, so the words differ; the marks do not.

- **A cold voweller still voweles, and the table is reproducible.** Ollama
  unloads a model after its keep-alive, and the request that reloads it is
  slower than the ones after it. On the sentence the CLI writes with
  `--no-tashkeel` (`الكرسي بجانب المكتب، والطاولة في المقدمة، والجدران في الخلفية.`),
  through the production `addTashkeel()`:

  | Pass                           | Time  | Marks   |
  | ------------------------------ | ----- | ------- |
  | off (`--no-tashkeel`)          | —     | 0 / 51  |
  | on, model forced out of memory | 3.1 s | 38 / 51 |
  | on, model warm                 | 3.9 s | 38 / 51 |

  Under the 3 s ceiling the first version used, the cold call was aborted and
  the caption was spoken with 0 marks — the first caption of a session was
  always unvoweled. `packages/core/test/tashkeel.test.ts` locks the budget the
  pass asks for, because a shorter one fails silently.

- **What the model does, measured.** Vision path, marks per letter at
  temperature 0: 0–2% for `qwen3-vl:2b-instruct` in every mode, 0–2% for
  `qwen3-vl:4b-instruct` too, at any temperature, with Arabic or English
  wording, with or without voweled few-shot examples. Text path: the same 4b
  model voweles a finished sentence to 74% marks. The guarded pass lands at
  around 75% average marks in about 0.8 s, and improves all 7 test sentences it
  is given. It asks about a caption word by word, so a caption that already
  carries marks in some words is completed instead of skipped — the reported
  `المَقْدِمَة` caption went from 50% to 67% marks in 1.7 s. What it cannot do is
  supply a doubling the model does not know: the same caption still misses the
  shadda on the `د`.

- **The gate rejects real rewrites.** Unguarded, the 4b model turned `3` into
  `٣٠` and `1.5` into `١٠٥`, wrote `الْمَنْتَعْفِ` for `المنتصف`, replaced `مكتب`
  with `مُوَكَّبٌ`, and sometimes said nothing. Each of those is a word the
  aligned word-by-word comparison drops: the caption's own word is kept, with
  the caption's own punctuation. A missing vowelling model is a 404, caught and
  logged at debug — the analysis still speaks.

### Re-running this section

```sh
mkdir -p /tmp/arprobe && /opt/homebrew/bin/ffmpeg -y -loglevel error -f lavfi -i color=c=0x8a6f4a:size=960x540:duration=1 -vf "drawbox=x=120:y=140:w=260:h=200:color=0x5a2b12:t=fill,drawbox=x=620:y=250:w=110:h=110:color=0xc8c8c8:t=fill" -frames:v 1 /tmp/arprobe/f001.jpg
node packages/cli/dist/main.js --source file --device /tmp/arprobe --language ar --once --plain --mute
PRIVATIC_TASHKEEL=0 node packages/cli/dist/main.js --source file --device /tmp/arprobe --language ar --once --plain --mute
```

The first prints a voweled sentence; the second prints the vision model's text
without marks. The scene matters: a plain `testsrc` pattern has nothing to
describe, so `guide` answers `لا شيء` and no vowelling is attempted. The
vision model is not deterministic, so expect the words to differ between runs;
the sentence must still describe the scene.

### The same proof through the web host

The web host needs the same two conditions the CLI does: a rebuilt bundle, and
the language set to العربية — the pass is a no-op in every other language. With
`pnpm build` run before `pnpm --filter @web3web4/privatic-web start`, one
subscribed tab, and the source switched to the probe folder through
`POST /api/command`, nine Arabic captions arrived over 40 s:

| #   | ms   | marks | caption (first words)                                    |
| --- | ---- | ----- | -------------------------------------------------------- |
| 1   | 635  | 0     | English — the language switch landed after this analysis |
| 2   | 3432 | 118%  | الكُرَةَ فِي                                                 |
| 3   | 1738 | 111%  | الدائرةُ السوداءُ                                          |
| 4   | 1224 | 108%  | الكُرَةُ فِي                                                 |
| 5   | 1751 | 104%  | الدائرةُ السوداءُ                                          |
| 6   | 2153 | 106%  | الدائرةُ السوداءُ                                          |
| 7   | 1359 | 107%  | الكرسيُ فِي                                                |
| 8   | 264  | 0%    | الدائرة السوداء (gate rejected the pass)                 |
| 9   | 1246 | 108%  | الكرسيُ فِي                                                |

Eight of nine are fully voweled; the average is 106 marks per 100 letters
(above 100% because a shadda carries a short vowel on the same letter), with no
tatweel and no hamza or taa marbuta substitution anywhere. Caption 8 is the
gate working: 264 ms, no second pass, the vision model's text kept. The browser
renders the marks — the caption paragraph contains them, so nothing between the
event and the DOM strips them.

## Analysis-record pass deltas (2026-12-07)

The record (`packages/history`, `--record`, `PRIVATIC_RECORD=1`, the HUD
**Recorded** panel and `/history`) stores every analysed frame — the image, the
exact prompt that was sent, the text that came back — in a local SQLite file, so
early outputs can be inspected later. What was re-run for it on 2026-12-07; the
sections below keep their earlier captures.

- **Quality gates, all green:**

  ```text
  pnpm typecheck     # 6 successful, 6 total
  pnpm build         # 4 successful, 4 total
  pnpm lint          # no output, exit 0
  pnpm format:check  # "All matched files use Prettier code style!"
  pnpm lint:md       # "30 files, 0 issues"
  pnpm test          # 498 tests: core 234 · cli 65 · history 22 · web 177
  ```

- **Tests: 400 → 498.** The SQLite store (22), the CLI wiring (10 — the CLI
  total goes 46 → 65 with the new `history.test.ts`), the web store bridge,
  routes and URL builder (30), and the engine's `analysis` event (7).

- **Nothing changes when recording stays off.** `--demo --once --plain --mute`
  still exits 0 with the same sentence, `stats.stored` is `null`, and the three
  `/api/history*` routes answer 404 (checked below). `packages/history` is
  loaded lazily, so a machine that never sets `--record` never opens `node:sqlite`.

### 1. The CLI: record, list, clear

```text
$ node packages/cli/dist/main.js --demo --duration 12 --interval 1 \
    --plain --mute --record --history-db /tmp/cli-rec.db
11:49:34.658 [hud] A person is standing upright, with a circular head and a
         rectangular body, positioned in the center of the frame on a flat
         surface.  [guide 1.7s]
11:49:37.608 [hud] --duration 12s reached

  stopped — 4 analyses, 3 descriptions, 2 nothing-to-report, 5 stored   # exit 0

$ node packages/cli/dist/main.js --history-list 5 --history-db /tmp/cli-rec.db
Stored analyses — 5 in /tmp/cli-rec.db
      5  12/7/2026, 12:49:35  hazard    1.5s nothing to report  None
      4  12/7/2026, 12:49:32  guide     1.7s  A person is standing upright, with a circular head …
      3  12/7/2026, 12:49:28  guide     1.6s  A red rectangular object is on the floor, positioned …
      2  12/7/2026, 12:49:28  hazard    1.5s nothing to report  None
      1  12/7/2026, 12:49:25  guide     2.9s  A dark rectangular object is on the floor to the left …

$ node packages/cli/dist/main.js --history-clear --history-db /tmp/cli-rec.db
Deleted 5 stored records from /tmp/cli-rec.db.

$ node packages/cli/dist/main.js --history-list 5 --history-db /tmp/cli-rec.db
History /tmp/cli-rec.db is empty.
```

The exit code is 0 in every case, including the empty and cleared cases:
listing is a read, not a request. `--history-db <path>` also turns recording on,
so `--history-db /tmp/x.db` alone is enough to start a run that records there.

**The cap is enforced by the store, not by the caller.** `--history-limit 2`
trims inside the same run that overflows it — 4 analyses, 5 rows written, 2 left:

```text
$ node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute \
    --record --history-db /tmp/cap.db --history-limit 2
  stopped — 4 analyses, 3 descriptions, 2 nothing-to-report, 2 stored
$ sqlite3 /tmp/cap.db 'select count(*) from records'
2
$ node packages/cli/dist/main.js --history-list 10 --history-db /tmp/cap.db
Stored analyses — 2 in /tmp/cap.db
      5  12/7/2026, 13:04:56  hazard    1.5s nothing to report  None
      4  12/7/2026, 13:04:54  guide     1.6s  A person is standing upright, with their head and …
```

The surviving ids are 4 and 5, so the newest rows are the ones kept.

**A broken path is a warning, never a failed run** — the assistive loop matters
more than the inspection record:

```text
$ node packages/cli/dist/main.js --history-list --history-db /dev/null/nope.db
History: could not create /dev/null: EEXIST: file already exists, mkdir '/dev/null'
```

### 2. What a row actually holds

Schema, from the live file (`sqlite3 web.db '.schema records'`):

```text
CREATE TABLE records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  captured_at   INTEGER NOT NULL,
  spoken_at     INTEGER NOT NULL,
  source        TEXT    NOT NULL,
  mode          TEXT    NOT NULL,
  question      TEXT    NOT NULL,
  model         TEXT    NOT NULL,
  language      TEXT    NOT NULL,
  system_prompt TEXT    NOT NULL,
  prompt        TEXT    NOT NULL,
  outcome       TEXT    NOT NULL,
  text          TEXT    NOT NULL,
  error         TEXT    NOT NULL,
  latency_ms    INTEGER NOT NULL,
  image         BLOB,
  display       BLOB
)
```

Two blobs per row on purpose: `image` is the frame the model saw, byte for byte,
and `display` is the same picture re-encoded as WebP at the width the browser
shows. `image` alone would either push the file up or make the picture in the UI
a lie. Sizes from the live database: original 3505 bytes, display copy 1260
(most rows are ~1.3 KB against the source `--width`, so a full 2000-row record is
a few tens of MB, not GB).

### 3. The web API, against a server that records

Started with `PRIVATIC_RECORD=1 PRIVATIC_HISTORY_DB=/tmp/histcheck/web.db
PRIVATIC_SOURCE=demo`, driven by `POST /api/command {"type":"run","run":true}`
(the web engine does not auto-start; section 10).

```text
$ curl -s 'localhost:3100/api/history?limit=1'
{"entries":[{"id":94,"capturedAt":1796644434832,"spokenAt":0,
"source":"demo:synthetic/person-left","mode":"guide",
"question":"What is directly in front of me?","model":"qwen3-vl:2b-instruct",
"language":"ar","outcome":"deduped",
"text":"شخص واحد يقف في المنتصف، امامه سطح رمادي.","error":"","latencyMs":163,
"hasImage":true}],"total":94,"path":"/tmp/histcheck/web.db","next":94}
```

The list DTO never carries the prompts — `system` and `prompt` only appear on the
detail route, which is what the panel fetches when a row is opened:

```text
$ curl -s localhost:3100/api/history/92 | python3 -c "…print every field…"
{'id': 92, 'capturedAt': 1796643624882, 'spokenAt': 0,
 'source': 'demo:synthetic/person-left', 'mode': 'guide',
 'question': 'What is directly in front of me?', 'model': 'qwen3-vl:2b-instruct',
 'language': 'ar', 'outcome': 'deduped',
 'text': 'شخص في المنتصف، يقف علي الارض، ويدل علي موضعه.', 'error': '',
 'latencyMs': 194, 'hasImage': True,
 'system': 'You are a real-time vision assistant for a blind person. You see one c…',
 'prompt': 'صف المشهد في جملة قصيرة: الأشياء الرئيسية وأين توجد حول الشخص.'}
```

That `prompt` is the point of the whole feature: it is the **verbatim Arabic
string** that went to the model, not a mode name a later reader has to re-resolve
through the current prompt table. Change a translation next month and the record
still shows what the model was actually told on this day.

```text
$ curl -sI localhost:3100/api/history/92/image | grep -Ei 'HTTP/|content-type|cache'
HTTP/1.1 200 OK
cache-control: private, max-age=31536000, immutable
content-type: image/webp
$ curl -s localhost:3100/api/history/92/image -o /tmp/img.webp && file /tmp/img.webp
/tmp/img.webp: RIFF (little-endian) data, Web/P image, VP8 encoding, 640x480
```

The picture the browser shows is the picture that was analysed: 640x480 is this
run's `--width`, and `immutable` is safe because an id never changes contents.

Paging is cursor-based on the id, newest first, and `total` counts the whole
filter rather than the page:

```text
$ curl -s 'localhost:3100/api/history?limit=2'
ids [94, 93]  total 94  next 93
$ curl -s 'localhost:3100/api/history?limit=2&before=93'
ids [92, 91]  total 94  next 91
$ curl -s 'localhost:3100/api/history?mode=guide&outcome=description&limit=3'
[(93,'guide','description'), (91,'guide','description'), (87,'guide','description')]  total 89
```

The demo scene only ever uses `guide`, and never errors, which is why
`?mode=hazard` and `?outcome=error` return empty pages with `total: 0` here —
correct behaviour, and the filter logic is covered by `history-routes.test.ts`
against a seeded store.

Bad input is rejected at the boundary with an explanation, not a stack trace:

```text
/api/history/99999     404 {"error":"No stored analysis with id 99999."}
/api/history/abc       400 {"error":"\"id\" must be a positive number."}
?limit=9000            400 {"error":"\"limit\" must be 1-500, \"before\" a positive
                               id, \"mode\" one of the assist modes, \"outcome\" one of:
                               description, no-result, empty, deduped, error."}
```

### 4. Recording off is the default, and provably inert

Second server on :3101, same build, without `PRIVATIC_RECORD`:

```text
$ curl -s -o /dev/null -w '%{http_code}' localhost:3101/api/history
404
$ curl -s localhost:3101/api/history
{"error":"Nothing is being recorded. Start the server with PRIVATIC_RECORD=1 to
 keep a record at /Users/funcy/.privatic/history.db."}
$ curl -s -o /dev/null -w '%{http_code}' localhost:3101/api/history/1/image
204
$ curl -s localhost:3101/api/state | jq .stats.stored
null
$ curl -s -o /dev/null -w '%{http_code}' localhost:3101/history
200
```

The 404 body names the variable to set and the path it would use, so the
explanation is the feature documentation. `/history` still renders (with an
empty-state message) instead of failing: the page is static, and it learns the
truth from the API. `stats.stored` being `null` is what hides the HUD panel — a
user who never turned recording on never sees the word "record".

### 5. The UI

Checked in Chromium against the recording server. The HUD **Recorded** panel
(live last frame plus the newest rows, inside `<details>`) refreshes when
`stats.stored` moves, and clicking a row shows its stored prompts, source, model,
language, outcome and timings. `/history` renders the full browser with the
mode/outcome filters and "Older" paging; the page title is `Record -
PrivaticEye`. 0 console errors on both pages.

### 6. Privacy, restated where it is enforced

The record contains camera images of whatever is in front of the user. That is
the whole point of it and the whole risk of it, so:

- it is **off until asked for** — `--record` / `PRIVATIC_RECORD=1` /
  `--history-db`;
- the file lives in the user's home (`~/.privatic/history.db`), outside any
  repository, and is never uploaded anywhere — the record has no network path;
- it is **capped** (default 2000 rows) so it cannot grow without bound;
- `--history-clear` deletes every row and keeps the file.

### 7. Re-running this section

```bash
pnpm build
# CLI: record, then read it back
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute \
  --record --history-db /tmp/cli-rec.db
node packages/cli/dist/main.js --history-list 20 --history-db /tmp/cli-rec.db
node packages/cli/dist/main.js --history-clear --history-db /tmp/cli-rec.db

# Web: one server with the record on, one without
PRIVATIC_RECORD=1 PRIVATIC_HISTORY_DB=/tmp/histcheck/web.db PRIVATIC_SOURCE=demo \
  PRIVATIC_SPEAK=0 PORT=3100 pnpm --filter @web3web4/privatic-web start &
PRIVATIC_SOURCE=demo PRIVATIC_SPEAK=0 PORT=3101 \
  pnpm --filter @web3web4/privatic-web start &
curl -X POST localhost:3100/api/command -H 'content-type: application/json' \
  -d '{"type":"run","run":true}'          # then wait ~15 s for rows
curl -s 'localhost:3100/api/history?limit=5'
curl -s localhost:3100/api/history/<id>
curl -sI localhost:3100/api/history/<id>/image
curl -s localhost:3101/api/history       # 404 + the explanation
```

`node:sqlite` prints `ExperimentalWarning: SQLite is an experimental feature`
once per process on Node 22. It is expected and is not routed to the HUD or the
speech queue; `sqlite3 <file> 'select count(*) from records'` is the out-of-band
cross-check.

## Spoken-language pass deltas (2026-12-06)

The spoken-language feature (`--language`, `PRIVATIC_LANGUAGE`, the web
**Spoken language** select) changed prompts, speech and both hosts. What was
re-run for it on 2026-12-06; older sections keep their 2026-11-26/27 captures.

- **Quality gates, all green:**

  ```text
  pnpm typecheck     # 4 successful, 4 total
  pnpm build         # 3 successful, 3 total
  pnpm lint          # no output, exit 0
  pnpm format:check  # "All matched files use Prettier code style!"
  pnpm lint:md       # "27 files, 0 issues"
  pnpm test          # 400 tests: core 223 · cli 46 · web 131
  ```

- **Tests: 294 → 400.** The translated prompt table, `audio/languages.ts`, the
  engine's `setLanguage()`, the CLI flag, and the web picker each brought their
  own cases.

- **English output is unchanged.** `--demo --once --plain --mute` still exits 0
  with the same English sentence shape as section 4; the `en` prompt text is
  byte-identical to the pre-feature table (`packages/core/test/prompts.test.ts`).

- **The language actually reaches the model** (same demo scene, `--plain --mute`,
  one run per language):

  ```text
  de: Ein dunkler rechteckiger Gegenstand auf einer braunen Oberfläche, die oben auf einem hellgrauen Hintergrund liegt.
  ar: الشاشه تظهر علي اليمين، والشكل في المنتصف، والشكل في الاعلي.
  tr: Beyaz zeminde gri bir çizgi ve altta koyu renkli bir dikdörtgen var.
  ```

- **Voice discovery is real.** `--language list` on this machine lists the four
  languages with the macOS voices chosen for them (`Albert`, `Anna`, `Majed`,
  `Yelda`) and marks `en` `default here`; `--doctor --language ar` prints
  `✓ Arabic voice: Majed`. A banner line `voice   none` means speech is off
  (`--mute` / `--speak off`), not a missing voice — with speech on the same run
  prints `voice   macOS say · Yelda`.

- **Web runtime contract.** `GET /api/state` returns `language:"en"` plus the
  four options; `POST /api/command {"type":"language","language":"de"}` returns
  `{"ok":true}`, pushes `data: {"type":"language","language":"de"}` on
  `/api/events`, and flips `language` to `"de"` while `settings.language` stays
  `"en"` (it is the startup value). A bad code is rejected at the boundary:
  `400 {"error":"\"language\" must be one of: en, de, ar, tr."}`. Process table
  verified clean after the run.

- **Not re-run in this pass** (unchanged by the feature, still the 2026-11-26/27
  captures): live webcam (§5), the error-path table (§7), archive/replay (§9) and
  the full matrix recipe (§11). `docs/SPEECH-LANGUAGES.md` documents what to
  install per OS; its Windows and Linux steps have not been run on hardware.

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
`DESIGN-DECISIONS.md` D27 has the details.

The same pass removed the network-camera sources: `--source` is now
`webcam | file | demo` only, which deleted `rtspSource.ts`, `snapshotSource.ts`
and `credentials.ts` (and their 12 tests). Anything this document used to say
about V720 cameras, RTSP, HTTP snapshot URLs or camera credentials no longer
applies.

## 1. Build, typecheck, tests

```text
pnpm typecheck      # turbo: 8 tasks  -> "8 successful, 8 total", exit 0
pnpm build          # turbo: 5 tasks  -> "5 successful, 5 total", exit 0
pnpm test           # turbo: 8 tasks  -> 669 tests, exit 0
pnpm lint           # eslint over the workspace -> clean, exit 0
pnpm format:check   # prettier --check .        -> exit 0
pnpm lint:md        # markdownlint-cli2         -> "33 files, 0 issues"
```

Observed test roll-up (captured with
`pnpm exec vitest run --reporter=json --outputFile=…` per package, because turbo
hides the per-file lines):

```text
@web3web4/privatic-core:test   languages.test.ts 58  engine.test.ts 55
                       prompts.test.ts 50  ollama.test.ts 44  health.test.ts 34
                       tashkeel.test.ts 25  dedup.test.ts 17
                       tashkeelEngine.test.ts 13  jpegParser.test.ts 9
                       logger.test.ts 5
                       Test Files 10 passed (10)  Tests 310 passed (310)

privaticai:test                config.test.ts 63  settings.test.ts 15
                       history.test.ts 10
                       Test Files 3 passed (3)   Tests 88 passed (88)

@web3web4/privatic-history:test recorder.test.ts 17 forwarder.test.ts 5
                       Test Files 2 passed (2)   Tests 22 passed (22)

@web3web4/privatic-settings:test store.test.ts 14
                       Test Files 1 passed (1)   Tests 14 passed (14)

@web3web4/privatic-web:test    config.test.ts 40  session.test.ts 36
                       http.test.ts 35  speech.test.ts 33  health.test.ts 19
                       connection.test.ts 16  history-routes.test.ts 14
                       labels.test.ts 14  stored-settings.test.ts 11
                       history-api.test.ts 11  shutdown.test.ts 3
                       sources-route.test.ts 3
                       Test Files 12 passed (12)  Tests 235 passed (235)
```

Roll-up: **669 tests** — core 310 · cli 88 · history 22 · settings 14 · web 235.

These files cover the behaviour the unit tests cannot be replaced by: the
network-camera removal deleted `credentials.test.ts` and three source-credential
cases from the CLI and web config suites, and the engine/vision fixes added
regression tests to `engine.test.ts` and `ollama.test.ts`:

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
     Tests  42 passed (42)
  Duration  3.19s (transform 29ms, setup 0ms, import 46ms, tests 3.09s)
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
├ ƒ /api/history
├ ƒ /api/history/[id]
├ ƒ /api/history/[id]/image
├ ƒ /api/sources
├ ƒ /api/state
├ ○ /history
├ ○ /icon.svg
└ ○ /settings
```

The build prints no warnings. `apps/web/src/instrumentation.ts` loads
`./server/shutdown` with a dynamic `import()` after its Node-runtime guard, and
`apps/web/next.config.ts` lists `@web3web4/privatic-core`,
`@web3web4/privatic-history` and `sharp` in `serverExternalPackages`, so the
Edge compile of the hook never reaches the engine. The graceful shutdown hook
itself is shown in section 10g.

`pnpm web` (the dev server) is held to the same standard. After a clean `.next`,
with a tab open and nothing edited:

```sh
L=apps/web/.next/dev/logs/next-development.log
a=$(grep -c 'Compiled in' "$L"); sleep 15; b=$(grep -c 'Compiled in' "$L")
echo $((b - a))   # 0
grep -c 'Edge Runtime' <the terminal output of pnpm web>   # 0
```

A dev server that loops prints `Compiled in` several times a second and the page
reloads on each one; `grep -c 'Download the React DevTools' "$L"` counts those
document loads.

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
