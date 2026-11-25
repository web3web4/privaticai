# AGENTS.md — read this first

Entry point for AI agents (and new humans) picking up this project. It tells you
what the project is, the exact commands, the machine it was built on, the rules
that keep it working, and where the deep docs live.

## What this is (30 seconds)

`blind-cam` is a working POC of assistive vision for a blind person:

```
camera ──► JPEG frames ──► local vision LLM (Ollama) ──► one short sentence ──► OS text-to-speech
                                                              │
                                              terminal HUD ◄──┘
```

* TypeScript / Node >= 20, **one runtime dependency** (`sharp`). No framework.
* Everything is **local**: no cloud API, no account, no telemetry.
* One contract — `FrameSource` (`src/types.ts`) — makes the camera swappable:
  `webcam`, `rtsp`, `snapshot` (HTTP JPEG), `file` (folder replay), `demo`
  (synthetic frames, zero permissions needed).
* It runs on this Mac today. Windows/Linux work by construction (per-OS capture
  + per-OS TTS tables). Mobile is a porting exercise, not a rewrite: implement
  `FrameSource` + a speech engine (README section 5 maps it out).
* Target camera is a V720/"Naxclow" IP camera. **It was never reachable on the
  LAN during development**, so the RTSP/snapshot paths are proven against local
  stub servers only. The internal FaceTime camera is the working live path.

## Commands that matter

```bash
npm install                 # once
npm run doctor              # ffmpeg + Ollama + vision model + devices + TTS   <- start here
npm run devices             # list capture devices and exit
npm run demo                # synthetic frames: no camera, no permissions
npm start                   # live webcam (device 0), spoken narration
npm run once                # one frame -> one sentence -> exit
npm run typecheck           # tsc --noEmit  (strict + noUncheckedIndexedAccess)
npm run build               # tsc -> dist/
npm run serve -- --demo     # run the compiled output
```

Fast self-test of the pipeline without a camera or speakers (used constantly):

```bash
node dist/index.js --demo --once --plain --mute     # exit 0 = a sentence was produced
node dist/index.js --demo --duration 12 --interval 1 --plain --mute
```

Live run that will not make noise:

```bash
node dist/index.js --source webcam --duration 20 --plain --mute
```

Keyboard during a live run: `g` guide, `r` read, `f` find, `p` person, `s`
social, `h` hazard, `a` ask, `tab` next mode, `space` describe now, `m` mute,
`q` quit. `ask` answers the `--question` you started with.

Exit codes: `0` ok, `1` runtime failure (no frames / no output), `2` bad flags.

## Environment this was verified on

| | |
|---|---|
| Date | 2026-11-24 |
| OS / arch | macOS (darwin) arm64, MacBook Pro M4 Pro |
| Node | v22.22.0 (`engines` allow >= 20) |
| Ollama | 0.33.3 at `http://127.0.0.1:11434` |
| Default model | `qwen3-vl:2b-instruct` (non-thinking, ~1.9 GB) |
| ffmpeg | 9.0.2 at `/opt/homebrew/bin/ffmpeg` — **not on PATH**; auto-found via Homebrew paths, or set `FFMPEG_PATH` |
| Repo | git repo on branch `master`, **no remote yet** — the first push is still ahead. `.gitignore` excludes `node_modules/`, `dist/`, `*.log`, `.DS_Store`; `dist/` is build output, so `npm run build` after cloning rather than expecting it |
| Refactor pass | 2026-11-23/24 — duplication removed (see `docs/HANDOVER.md` "Refactor pass"); flags, `--help` text and exit codes are unchanged. Two intentional deltas, both documented there: colour is dropped when stdout is not a TTY or `NO_COLOR` is set, and snapshot URLs with embedded credentials now work |

## Rules for agents working here

1. **Verify, don't assume.** After every change run `npm run typecheck` plus at
   least one `--demo --once --plain --mute`. `docs/VERIFICATION.md` has the full
   matrix to re-run.
2. **Shut down everything you start.** After any run, check:
   `ps -eo pid,etime,command | grep -E "dist/index|tsx src|ffmpeg|/usr/bin/say" | grep -v grep`
   A leftover `ffmpeg` holds the FaceTime camera and makes the next run hang
   silently; a leftover `/usr/bin/say` keeps talking out loud. The user has
   complained about this specifically.
3. **Never `killall say` / `killall espeak-ng`.** That silences other apps,
   including VoiceOver. Kill by PID and let `src/audio/speech.ts` own its children.
4. **Nothing the model "thinks" may ever be spoken.** Read
   `docs/DESIGN-DECISIONS.md` D3/D4 before touching `src/vision/ollama.ts` or
   `src/vision/prompts.ts`.
5. Keep the runtime dependency count at 1 — portability to mobile is the reason.
6. `src/config.ts` holds a declarative `FLAGS` table; `helpText()` is **generated**
   from it (plus `HELP_SECTIONS` for prose blocks). Add a flag = add one `FLAGS`
   entry; never hand-write help text. `docs/VERIFICATION.md` explains how to
   confirm `--help` still renders correctly.
7. Adding an assist mode means **two** places: the `AssistMode` union in
   `src/types.ts`, and one entry in `MODES` (`src/vision/prompts.ts`), which now
   carries `key` and `hint`. `MODE_ORDER`, `MODE_BY_KEY`, the `--mode` choices,
   the help block, the banner hint and the `tab` cycle are all derived from it.
   See `docs/DESIGN-DECISIONS.md` D15/D16.
8. Single sources of truth — do not re-inline these:
   * terminal capability + ANSI escapes → `src/terminal.ts` (honours `NO_COLOR`
     and non-TTY; every writer goes through `paint()`/`createAnsi()`)
   * "wait for a condition" polling → `waitFor()` in `src/events.ts`
   * two-layer dedup → `Deduper` in `src/pipeline/dedup.ts`
   * camera credential handling → `src/sources/credentials.ts` (rtsp embeds them
     in the URL for ffmpeg; `fetch` **forbids** userinfo in the URL, so snapshot
     must split them into a Basic header — read D18 before "simplifying")
   * key bindings → `src/ui/keyboard.ts`

## Documentation map

| File | Answers |
|---|---|
| [README.md](./README.md) | What a user sees: install, flags, examples, troubleshooting |
| [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md) | What was asked for, acceptance criteria, standing instructions |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | How it is built: data flow, modules, contracts, port to mobile |
| [docs/DESIGN-DECISIONS.md](./docs/DESIGN-DECISIONS.md) | Why it is built this way (ADR-style, includes the traps) |
| [docs/VERIFICATION.md](./docs/VERIFICATION.md) | What was tested, with real observed output, and how to re-run it |
| [docs/BACKLOG.md](./docs/BACKLOG.md) | Suggested next work, ordered |
| [docs/HANDOVER.md](./docs/HANDOVER.md) | Current state, open questions, gotchas that cost hours |

Documentation current as of 2026-11-24 (build green, all checks passing).
