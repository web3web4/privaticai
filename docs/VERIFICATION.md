# VERIFICATION

Everything below was **actually run** and the output is real (trimmed only where
marked). Last full pass: **2026-11-24** (the refactor pass) on the M4 Pro
MacBook described in `AGENTS.md`. Section 9 is the recipe to re-run the whole
matrix.

There is no automated test runner yet (`BACKLOG.md` item T1) - this document *is*
the test suite. If you change behaviour, re-run the sections that cover it.

### Refactor-pass deltas (2026-11-24)

The refactor was required to be behaviour-preserving. Two changes are
intentional and were verified against byte-captured pre-refactor baselines:

* **ANSI colour is suppressed when stdout is not a TTY or `NO_COLOR` is set**
  (`src/terminal.ts`). Baseline capture piped output, so the only surviving
  differences in the CLI matrix below are the removed escape codes. Previously
  `blind-cam > log.txt` wrote raw escapes into the file.
* **`--source snapshot` with credentials embedded in the URL now works** (D18).
  It was broken before: `fetch()` rejects any URL containing userinfo, so
  `--device http://user:pass@host/snap.jpg` silently produced no frame.
  Verified against a local auth-capture stub (section 6).

Everything else had to match exactly, and does: `--help` is byte-identical to
the pre-refactor capture, the CLI error matrix matches apart from the colour
codes above, and the generated ffmpeg argv is byte-identical (section 8b).

## 1. Build and typecheck

```
npm run typecheck     # tsc --noEmit, strict + noUncheckedIndexedAccess  -> clean
npm run build         # tsc -> dist/                                      -> clean
node dist/index.js --demo --once --plain --mute
                      # -> one sentence, exit 0
```

## 2. `--doctor` (environment self-check)

Exact observed output (the `--plain` logger prefixes each line with a timestamp
and `[doctor]`; trimmed here for readability):

```
blind-cam doctor  (darwin arm64, node v22.22.0)

  ✓ ffmpeg 9.0.2  /opt/homebrew/bin/ffmpeg
  ✓ capture format for this OS: avfoundation
  ✓ capture devices: [0] MacBook Pro Camera, [1] MacBook Pro Desk View Camera
  ✓ Ollama reachable at http://127.0.0.1:11434
  ✓ model qwen3-vl:2b-instruct is present and supports images
  ✓ text-to-speech: say (184 voices; default "Albert")

  All checks passed.  Run: npm start
```

Exit code 0. With a dead Ollama (`--ollama http://127.0.0.1:14999`):

```
  ✗ Ollama not reachable at http://127.0.0.1:14999: connect ECONNREFUSED 127.0.0.1:14999 (ECONNREFUSED)
  1 problem(s). See hints above.
```

Exit code 1. (The unwrapped `ECONNREFUSED` comes from `src/errors.ts`
`explainError()`; undici's raw message is just `fetch failed`.)

`--list-devices` prints exactly `[0] MacBook Pro Camera` /
`[1] MacBook Pro Desk View Camera`, exit 0.

## 3. Assist modes (`--demo --once --plain --mute`)

| Mode | Exit | Observed output |
|---|---|---|
| guide | 0 | `A dark rectangular object is on the floor in front of you, and a gray bar is above it, both in the lower half of the image.` |
| read | 0 | `nothing to report (read)` - first demo scene has no text; correct silence, counted as `1 nothing-to-report` |
| find | 0 | `Left of you, at 6 o'clock` |
| person | 0 | `nothing to report (person)` - correct silence |
| social | 0 | `nothing to report (social)` - demo scene has no people; correct silence |
| hazard | 0 | `nothing to report (hazard)` - correct silence |
| ask (no `--question`) | 0 | `The dark grey rectangle is on the brown surface, just left of you.` - falls back to a general description |

All seven exit **0** (D7: a legitimate silence is a success). `guide` is the only
mode that always speaks. Wording shifts slightly run to run (the model is not
deterministic); the exit code and the speaks/silent decision are what is checked.

### 3b. `social` and `ask` on a real webcam frame

The demo scenes have no people, so `social`/`ask` were re-checked against a
saved frame of a person seated in a chair (`--source file --device <dir>`):

```
--mode social
  One person is sitting in a chair, looking to the right with a thoughtful expression.   [social 1.9s]

--mode ask --question "What is the person doing?"
  The person is sitting in a chair and looking to the right.                              [ask 1.8s]
```

`ask` with questions the demo scene *can* answer, and one it cannot:

```
--question "What colour is the box?"        -> Brown                        (0.1s)
--question "How many objects are on the floor?" -> Two                      (0.2s)
--question "Is the room tidy or messy?"     -> nothing to report (ask)     (0.2s)
BC_QUESTION="What is on the floor?" (env)   -> A dark square object on the brown floor
```

The third row is the important one: the model refused to guess about something
the synthetic image cannot answer, and the app stayed silent (D16).

## 4. Live internal webcam

```
node dist/index.js --source webcam --duration 20 --interval 2 --plain --mute
```

```
12:00:28 [hud] The man is sitting in a black office chair in front of a white cabinet, with a brown door to his right and a white wall behind him.  [guide 1.9s]
12:00:37 [hud] The man is sitting in a black office chair in a room with white cabinets, a large cardboard box, and a wooden door behind him.  [guide 1.8s]
12:00:43 [hud] The man is seated in a black office chair in front of a white cabinet, with a large brown box and an orange door visible behind him.  [guide 1.8s]
12:00:46 [hud] --duration 20s reached
  stopped — 7 analyses, 3 descriptions, 3 nothing-to-report
```

Exit 0; process table verified clean afterwards (no orphaned ffmpeg holding the
camera). Note this run also demonstrates fuzzy dedup in the wild (D6): near
repeats of the same scene were suppressed, while a description that adds new
information passed.

Capture required the probed mode: `-framerate 30 -pixel_format uyvy422 -i 0:none`
(D9). `-video_size` is sent only because the probe proved the camera supports it.

## 5. De-duplication and silence accounting

```
node dist/index.js --demo --duration 12 --interval 1 --plain --mute
```

5 demo scenes cycle; a re-run produced 6 analyses, **4 distinct descriptions**
(each naming a different scene: brown floor + gray bar, red rectangle, tall
brown rectangle, blue rectangle with white bars), exit 0. Repeating identical
output across cycles would mean dedup is broken; distinct scenes collapsing into
one another would mean it is too aggressive.

Analysis counts vary run to run (6/9/11 in three consecutive 12 s runs) because
how many frames arrive depends on model latency; what is stable is that every
description that does appear names a *different* scene.

Verified separately: `A door.` suppresses `A door, on the left, open.` (fuzzy)
but `at 2 o'clock` does not suppress `at 3 o'clock` (digits preserved).

## 6. V720-style HTTP camera (stub server)

Real hardware never appeared on the LAN, so the snapshot path was verified
against a local stub (`http://127.0.0.1:8099`) mimicking a V720: `/snap.jpg`
(plain JPEG), `/secure.jpg` (HTTP basic auth `admin:pass123`), `/mjpeg`
(multipart MJPEG stream). `curl` confirmed 200/401/200 (and 200 with `-u`) first.

| Test | Result |
|---|---|
| `--source snapshot --device .../snap.jpg --once` | frame fetched, analysed, exit 0 |
| `--username admin --password pass123` on `/secure.jpg` | 401 -> auth injected -> frame analysed, exit 0 |
| `--device http://admin:pass123@127.0.0.1:8099/secure.jpg` (credentials in the URL) | frame analysed, exit 0 — **this was broken before the refactor** (D18); the stub's server log confirms a `Basic` header arrived |
| `/secure.jpg` with neither credential source | `snapshot fetch failed (1x): HTTP 401 for ...` repeated, exit 1 |
| `--device .../mjpeg` (MJPEG reply on a *snapshot* URL) | `firstImage()` extracted a JPEG, frame analysed |
| `--save-frames /tmp/savefr` | `frame-00001-2026-11-24T11-55-19-245Z.jpg`, `file` reports `JPEG image data, baseline, precision 8, 640x480` |
| stub shutdown | killed by PID, `lsof :8099` empty, scratch deleted |

RTSP could not be exercised against a real stream; against a dead port it fails
correctly (section 7).

## 7. Error paths (each one self-explains, exit non-zero)

| Scenario | Observed |
|---|---|
| snapshot, bad port | `snapshot fetch failed (1x): bad port for http://127.0.0.1:1/snap.jpg` then `No frames arrived. ... last error: bad port for ...` |
| dead Ollama (valid URL, refused) | `frame 1: Ollama not reachable at http://127.0.0.1:14999: connect ECONNREFUSED 127.0.0.1:14999 (ECONNREFUSED)`, exit 1 |
| model not pulled | `frame 1: Ollama 404: {"error":"model 'does-not-exist:1b' not found"}` (reported once, then 30 s back-off) |
| text-only model (`gemma3:1b`) | `Model "gemma3:1b" cannot read images.` + `Fix: ollama pull qwen3-vl:2b-instruct` |
| rtsp, nothing listening | `ffmpeg exited early (code 195): Error opening input files: Connection refused` (ffmpeg's own reason, redacted URL) |
| `--source webcam --device nope-xyz` | `ffmpeg exited early (code 251): Error opening input files: Input/output error` after **0.3 s** (ffmpeg's `Video device not found` is logged above it, redacted), exit 1 — proves the bounded first-frame wait in `spawnOnce()` does not swallow real failures |
| `--source file` with no `--device` | `--source file needs a folder of images: --device ./photos   (see --help)`, **exit 2** (config mistake, not a runtime failure) |
| `--source file --device` missing dir | `No such directory: /tmp/nope  (--source file wants a folder of jpg/png/webp images, e.g. --device ./photos)` |
| `--source file --device <folder of 3 jpgs>` | replays the folder, analyses, exit 0 |
| unknown flag | message names the flag, **exit 2** |
| bad numeric flag (`--interval abc`, `--width 0`, `--fps -1`, `--thinking-budget -5`, …) | `--interval must be a number between 0.2 and 3600 (got "abc").` / `--width must be a whole number between 64 and 4096 (got "0").` etc., **exit 2** (argv numbers are range-checked; env vars stay lenient and fall back to the default) |
| option flag followed by another flag (`--question --demo`) | `--question needs a value (found option "--demo" instead).`, **exit 2** (a flag is never swallowed as a value) |
| `--help` | exit 0, documents every implemented flag (verified as a set difference against `config.ts`) |

## 8. Speech behaviour

* `--mute` / `m`: analyses run, nothing is spoken.
* Hazard (`priority: high`) clears the queue and interrupts the in-flight
  `/usr/bin/say` child via SIGTERM, escalating to SIGKILL after 150 ms if it
  ignored it (D10). Never `killall`.
* Queue length >= 2 drops new normal-priority sentences rather than speaking the
  past (D1).
* Verified manually during a live run: two queued sentences, then a hazard
  cut-through; only the hazard was audible.

## 8b. Regression probes used by the refactor

These four are cheap and catch the mistakes a "pure refactor" actually makes.
All were run on 2026-11-24 and all passed.

1. **`--help` byte-diff.** `node dist/index.js --help > /tmp/help_final.txt`
   then `diff` against a pre-refactor capture. Result: **byte-identical**.
2. **CLI error matrix.** A ~15-line script spawns `dist/index.js` once per case
   (one case per line: flags, expected exit, first output line) and diffs the
   whole table. Only difference: the three cases whose first output line was the
   banner lost their ANSI escapes (the intentional delta above). Exit codes and
   messages all matched, including the pre-existing cosmetic quirk that `-x` is
   reported as `Unknown option "---x"`.
3. **ffmpeg argv equality.** Instantiate `WebcamSource` from `dist/`, set its
   probed `mode`, and print `buildArgs().join(' ')`. Expected strings:

   ```
   no-mode : -hide_banner -loglevel error -f avfoundation -framerate 15 -pixel_format uyvy422 -i 0:none -an -vf scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   30 fps  : -hide_banner -loglevel error -f avfoundation -framerate 30 -pixel_format uyvy422 -video_size 1280x720 -i 0:none -an -vf fps=15,scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   10 fps  : -hide_banner -loglevel error -f avfoundation -framerate 10 -pixel_format uyvy422 -video_size 1280x720 -i 0:none -an -vf scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   ```

   The `fps=15,` prefix only appears when the device runs faster than `--fps`
   (D9). Identical before and after the `videoFilter()` extraction.
4. **Keyboard via a real pty.** `pty.fork()` + `os.execvp('node', …)`, write
   `f`, then `\t`, then `q`; strip `ESC[…` before asserting. Observed: mode
   changed to `find`, then `person`, then a clean exit status 0. There is no
   `node-pty` dependency — this uses Python's stdlib `pty`, and it only works
   under a pty because `installKeyboard()` no-ops without raw mode.

## 8c. Audit-pass probes (2026-11-24)

Two extra checks worth re-running whenever an entry file or a `terminal.ts`
export changes:

1. **`bin` really execs.** `package.json` maps `blind-cam` to `dist/index.js`, so
   `./dist/index.js --demo --once --plain --mute` must exit 0 (not 126). That
   needs both the `#!/usr/bin/env node` first line in `src/index.ts` — which
   `tsc` copies into the output — and the executable bit, which `tsc` does *not*
   set. Check with `ls -l dist/index.js`.
2. **No dead exports.** `grep -rn "export \(function\|const\|get\)" src` and
   count references to each name. The audit removed `stripAnsi()`, the `RESET`
   export and `Speech.setVoice()`/`voice`/`voices` this way; a fresh pass is a
   minute of work and keeps the module surface honest.

## 9. Re-running the matrix

```bash
npm run typecheck && npm run build
node dist/index.js --doctor                       # exit 0
node dist/index.js --list-devices                 # exit 0
for m in guide read find person social hazard ask; do
  # ask also deserves a real question:
  #   --question "What colour is the box?"
  node dist/index.js --demo --once --plain --mute --mode $m; echo "exit=$?"
done
node dist/index.js --demo --duration 12 --interval 1 --plain --mute   # dedup check
node dist/index.js --source webcam --duration 20 --interval 2 --plain --mute
node dist/index.js --demo --once --plain --mute --ollama http://127.0.0.1:14999  # exit 1
node dist/index.js --source webcam --device nope-xyz --duration 2 --plain --mute  # exit 1, ~0.3s
node dist/index.js --bogus-flag                   # exit 2
node dist/index.js --interval 0 --demo --once     # exit 2 (range-checked)
node dist/index.js --question --demo --once       # exit 2 (flag not eaten as value)
```

If you refactored (rather than changed behaviour), also run the four regression
probes in section 8b: `--help` byte-diff, CLI matrix diff, ffmpeg argv equality,
pty keyboard test.

Then the mandatory hygiene check (user requirement S4):

```bash
ps -eo pid,etime,command | grep -E "dist/index|tsx src|ffmpeg|/usr/bin/say" | grep -v grep
```

Must print nothing. A leftover `ffmpeg` also blocks the next webcam run.

For the snapshot/MJPEG stub recipe, see section 6; the stub is a ~30-line
`node` script that serves `/snap.jpg`, a basic-auth route, and a multipart MJPEG
route (rebuild it in `/tmp`, delete it after).

## 10. Model benchmark (source of the default, D5)

M4 Pro, warm model, best of 3, 768 px frame, `/api/generate`, `think:false`:

| Model | Latency | Thinking tokens | Verdict |
|---|---|---|---|
| qwen3-vl:2b-instruct | 0.27-0.34 s | 0 | **default** |
| qwen3-vl:4b-instruct | 0.34 s best, 15-20 s outliers | 0 | better answers, spiky |
| moondream | 0.08-0.21 s | 0 | garbled output |
| qwen3-vl:4b | 4-13 s | frequent overflow | needs reserve |
| gemma3:1b | - | - | text-only, rejects images |

Cold start (fresh process) reloads the model: ~4 s. Do not compare cross-process
`--once` timings.
