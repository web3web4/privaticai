# blind-cam — local-LLM assistive vision POC

Looks at the world through a camera, thinks about it with a **local** vision model,
and says what it sees out loud. Built as a proof of concept for a blind user:
no cloud, no accounts, nothing leaves the machine.

```
camera / RTSP / files ──► FrameSource ──► Engine ──► Ollama VLM (local)
        (ffmpeg)             newest frame    │
                                             ├──► terminal HUD (what was said, latency, mode)
                                             └──► text-to-speech (OS voice)
```

Everything after the `Frame` (`{ jpeg, capturedAt, source, seq }`) is plain data + HTTP,
which is why the same brain can later run on Windows, Linux and — with a different
`FrameSource` and a React screen instead of the terminal HUD — on a phone.

---

## 1. Quick start (macOS)

```bash
brew install ffmpeg            # capture + decoding
ollama pull qwen3-vl:2b-instruct   # ~1.9 GB local vision model (fast, no chain-of-thought)
npm install
npm run doctor                 # checks ffmpeg, Ollama, model, camera, voice
npm run demo                   # no camera access needed, spoken narration
```

`npm run demo` uses a built-in synthetic scene generator, so you can verify the whole
pipeline (capture abstraction → model → speech) before touching the camera.

To use the internal FaceTime camera:

```bash
npm run webcam                 # camera index 0
npm run devices                # list available capture devices
npm start -- --mode read       # read signs/labels/screens instead
npm start -- --mode social     # who is here, what are they doing, how do they look
npm start -- --mode ask --question "Is there a free seat over there?"
```

> The first webcam run raises the macOS **camera permission** prompt for your terminal
> app (Terminal / iTerm / VS Code). Allow it once, then re-run.

Useful flags:

```bash
npm start -- --interval 3            # analyse every 3s
npm start -- --voice "Samantha"      # pick a system voice  (say -v '?' | head)
npm start -- --mute --plain          # logs only, no ANSI HUD (good for pipes)
npm start -- --once                  # analyse one frame, print, exit (scripting)
npm start -- --save-frames frames/   # keep the analysed frames for debugging
```

Performance knobs (chain-of-thought is the main latency cost — see §3.1):
`--thinking-budget 0` (how much reasoning the model may spend), `--thinking-reserve`
(extra output tokens in case it thinks anyway; picked automatically from the model name),
`--llm-timeout 45000` (deadline per frame — a late answer is dropped, not spoken late),
`--duration 60` (stop by itself after N seconds).

Keys while running: `g r f p s h a` switch mode · `tab` cycle mode · `space` analyse now ·
`m` mute · `q` quit.

### Assist modes

| mode | what it does |
| --- | --- |
| `guide` (default) | short overview of the scene, then anything that needs attention |
| `read` | reads signs, labels, screens, menus aloud |
| `find` | locates the nearest doorway/entrance and where it is |
| `person` | reports people, positions, and whether they face the camera |
| `social` | who is there, what the closest person is doing, their expression/mood |
| `hazard` | urgent obstacle warnings only, spoken at high priority |
| `ask` | answers *your* question about every frame: `--question "What colour is the box?"` |

The last two groups matter for the brief: `guide`/`read`/`find`/`hazard` cover getting
around, while `person`/`social`/`ask` cover the part that is actually harder when you
cannot see — the people and the small unpredictable questions of a conversation
("is anyone waving?", "what is on the menu?", "is my coffee empty?").

Whatever the mode, a **hazard pass runs every 2nd analysis** (`--hazard-every 3`, `0` to
disable) and interrupts speech, so an obstacle in the way always wins.

`read`, `find`, `person`, `social`, `hazard` and `ask` are *silent* modes: when there is
nothing of that kind in frame the model answers "none" and nothing is spoken
(`ask` also stays quiet when the image simply does not answer your question). The HUD shows a dim
`· nothing to report (read) 0.2s` line so a quiet app is visibly working, not broken, and
those frames are counted in the shutdown summary.

---

## 2. The external camera (V720 / "Naxclow")

No camera was found on this LAN during the build (mDNS + a `/24` sweep of `554`, `80`,
`8080`, `34567`, `8000` turned up only a printer and a Caddy server), so the POC is
wired to the internal camera for now. The three source types for the IP camera are
already implemented — they just need a reachable URL.

These cameras are Tuya/"Smart Life" based: **they do not serve any stream on the LAN
until local streaming is enabled in the app.** In the Naxclow / Smart Life / Tuya app:

1. Camera → **Settings** → look for **Local Stream / LAN Streaming / RTSP / Advanced Settings**
   and switch it on. Some firmwares call it "AP hotspot" mode instead.
2. If it asks for a username/password, note them — that is the RTSP credential.
3. Find the camera's IP (router client list, or `--doctor`-style scan):
   ```bash
   for p in 554 80 8080 34567 8000; do
     nc -G 3 -z 192.168.178.X $p && echo "192.168.178.X:$p open"
   done
   ```

Then point the app at it — no code change:

```bash
# RTSP (main/sub stream; names vary by firmware)
npm start -- --device "rtsp://user:pass@192.168.178.50:554/stream1"
npm start -- --device "rtsp://admin:pass@192.168.178.50:554/md0"

# HTTP snapshot endpoint
npm start -- --device "http://192.168.178.50:8080/snapshot.jpg"

# MJPEG stream endpoint
npm start -- --device "http://192.168.178.50:8080/videofeed"
```

If `--device` is a URL the source type is auto-detected (`rtsp://` → RTSP,
`http(s)://` → snapshot; MJPEG replies are handled too). Use `--source snapshot` or
`--source rtsp` to be explicit. Snapshot mode is the gentlest on the camera; add
`--interval 5` for a battery/slow-link camera. Credentials work either embedded in
the URL (`http://user:pass@192.168.178.50:8080/snapshot.jpg`) or as
`--username/--password`; the app sends them the way each transport expects (basic
auth header for HTTP, in-URL for RTSP).

Common V720 surfaces to try: `rtsp://IP:554/(stream1|stream2|md0|onvif1)`,
`http://IP:8080/videofeed`, `http://IP:8080/snapshot.jpg`, `http://IP/web-snap`.
Port `34567` is the legacy Tuya local *control* protocol — not video, ignore it.
If the camera only speaks the Tuya cloud protocol, the clean fix is ONVIF/RTSP
firmware ("Naxclow" sells an RTSP-capable mode on some models) — otherwise feed the
app from `--source file` of exported clips.

`RTSP_TRANSPORT=tcp` is set by default (UDP drops frames on Wi-Fi).

---

## 3. Cross-platform notes

The only OS-specific code is in three small places; everything else is identical.

| | macOS | Linux | Windows |
| --- | --- | --- | --- |
| capture | `avfoundation` (`0:none`) | `v4l2` (`/dev/video0`) | `dshow` (`"FaceTime HD Camera"`) |
| speech | `/usr/bin/say` | `espeak-ng` / `espeak` / `spd-say` | PowerShell `System.Speech` |
| ffmpeg | `brew install ffmpeg` | `apt install ffmpeg` | `winget install Gyan.FFmpeg` |

```bash
# Linux
npm start -- --device /dev/video0
# Windows (list with npm run devices, then quote the name)
npm start -- --device "USB2.0 HD UVC WebCam"
```

macOS note: avfoundation hangs unless `-framerate` and `-pixel_format` are pinned, and
the built-in FaceTime camera only accepts **exactly 30 fps** (`-framerate 15`/`-pixel_format
uyvy422` alone time out opening the device) — `src/sources/webcamSource.ts` probes the
supported modes and pins a working combination.
`--doctor` prints the resolved capture format and device list for the machine you are on,
which is the first thing to run when a new machine misbehaves.

### 3.1 Which model

Measured on an M4 Pro, warm, best of 3, same 768 px frame and prompt:

| model | size | latency | notes |
| --- | --- | --- | --- |
| **`qwen3-vl:2b-instruct`** (default) | 1.9 GB | **0.27–0.34 s** | 0 thinking tokens, good descriptions |
| `qwen3-vl:4b-instruct` | 3.3 GB | 0.34 s (occasional 15–20 s outlier) | richer prose, less predictable |
| `moondream` | 1.7 GB | 0.08–0.21 s | fastest, but garbled sentences |
| `qwen3-vl:4b` (reasoning) | 3.3 GB | 4–13 s | thinks first; see the overflow warning below |

```bash
ollama pull qwen3-vl:2b-instruct     # the default; what `npm run doctor` recommends
ollama pull qwen3-vl:4b-instruct     # if you prefer fuller descriptions
```

Any Ollama model that accepts images works — `--model x`. If the model is text-only the
app says so once instead of failing every frame.

**Why chain-of-thought is the enemy here:** `num_predict` counts *thinking* tokens too.
A reasoning model with a small budget burns every token on reasoning, returns an empty
answer, and there is nothing safe to speak — so the app never falls back to reading the
reasoning text aloud (early builds spoke raw `<think …>` to the user). It instead reserves
headroom, retries once with double the reserve if `done_reason=length`, and if the frame
deadline is close it skips the frame rather than narrating something 10 seconds stale.
`--thinking-reserve` is set automatically from the model name (512 for the reasoning
`qwen3-vl:*` / `*-thinking` variants, 0 for everything else); set it explicitly to override.

---

## 4. Layout

```
src/
  index.ts               CLI wiring: config → source → vision → speech → HUD
  config.ts              declarative flag table; validates and generates --help
  types.ts               Frame / FrameSource / Description / AssistMode contracts
  terminal.ts            TTY/NO_COLOR detection, ANSI helpers (colour is derived)
  events.ts              waitFor(): the one poll-until-ready helper
  logger.ts              leveled logger
  errors.ts              explainError(): undici/ffmpeg messages -> plain English
  sources/
    ffmpeg.ts            find ffmpeg, list devices, per-OS capture format
    ffmpegStreamSource.ts  persistent ffmpeg → MJPEG stdout → frames (base class)
    webcamSource.ts      local camera (avfoundation/v4l2/dshow)
    rtspSource.ts        RTSP camera (the V720 path)
    snapshotSource.ts    HTTP snapshot / MJPEG polling (sharp-normalised)
    credentials.ts       basic auth, both ways: in-URL for ffmpeg, header for fetch
    fileSource.ts        replay a directory of images
    demoSource.ts        synthetic scenes, no camera or permission needed
    jpegParser.ts        MJPEG → JPEG buffers (splits on FFD8FF)
    imageUtil.ts         optional sharp EXIF-rotate/resize/re-encode
  vision/
    ollama.ts            /api/generate client (think:false), timeout, keep_alive
    prompts.ts           the assist modes: prompt, system role, priority, key, hint
  pipeline/
    engine.ts            newest-frame loop, hazard interleaving, backoff
    dedup.ts             two-layer suppression of repeated sentences
  audio/speech.ts        cross-platform TTS + priority interruption
  ui/
    hud.ts               terminal status line + transcript (plain fallback)
    keyboard.ts          raw-mode key bindings (only installed when a TTY exists)
  tools/doctor.ts        --doctor environment self-check
```

Design choices worth knowing:

- **Capture and analysis are decoupled.** ffmpeg runs continuously at `--fps` and keeps
  one "latest frame"; the LLM polls it every `--interval`. A slow model therefore never
  queues stale frames — it always sees the newest one. That is the correct behaviour for
  a live assistive feed, and it is why a 2 s model still feels responsive.
- **Speech is interruptible.** Hazard descriptions use `priority: 'high'`, which stops
  the current utterance and clears the queue; normal narration that falls more than two
  utterances behind is dropped instead of lagging behind reality.
- **Deduplication** compares the *content words* of recent utterances, so the model
  rephrasing the same scene ("a door on the left" / "there is a door, left side") is not
  repeated within `--dedup-window`. Different clock positions or different objects still
  pass. Hazard warnings are deliberately exempt from the fuzzy match — for those,
  repeating is safer than staying quiet. `--no-dedup` turns all of it off.
- No framework, one runtime dependency (`sharp`, optional at runtime). The parser, HUD,
  speech layer and prompts are all dependency-free strings/streams.

### Environment variables

Every flag also has an env-var form, handy for a packaged/mobile build:

| env | flag |
| --- | --- |
| `OLLAMA_HOST` | `--ollama` |
| `VLM_MODEL` | `--model` |
| `BC_QUESTION` | `--question` |
| `VLM_THINKING_BUDGET` | `--thinking-budget` |
| `VLM_THINKING_RESERVE` | `--thinking-reserve` (skips the automatic tuning) |
| `TTS_VOICE` | `--voice` |
| `FFMPEG_PATH` | (path to the ffmpeg binary) |
| `RTSP_TRANSPORT` | `tcp` (default) or `udp` |
| `LOG_LEVEL` | `debug` prints each model call and its latency |

## 5. Roadmap to mobile

The pieces map 1:1 onto a React Native app:

| POC | mobile |
| --- | --- |
| `FrameSource` + ffmpeg | `VisionCamera` / CameraX frame stream |
| `OllamaVision` | local model via `llama.cpp`/`mllm`, or a LAN Ollama over HTTP |
| `audio/speech.ts` | `expo-speech` / `TextToSpeech` |
| `ui/hud.ts` | React screen; audio-first UI |
| `pipeline/engine.ts`, `vision/prompts.ts` | reused as-is (pure TS, no Node APIs) |

Next candidates: VAD/"hold to ask" trigger, ONVIF discovery for the camera, continuous
wayfinding mode with bearing output, hazard confidence thresholds, and an iOS
`AVCaptureSession` source.

## 6. Troubleshooting

| symptom | fix |
| --- | --- |
| `ffmpeg not found` | `brew install ffmpeg` / set `FFMPEG_PATH=/path/to/ffmpeg` |
| `model 'x' not found` | `ollama pull qwen3-vl:2b-instruct` |
| `cannot read images` | the model is text-only — use a VLM (`--model`) |
| `Model used all N output tokens on reasoning` | chain-of-thought ate the answer — use a non-thinking model (default `qwen3-vl:2b-instruct`) or raise `--thinking-reserve` |
| nothing is spoken, HUD quiet | `read`/`find`/`person`/`hazard` found nothing — check for the `· nothing to report` line, or `--mode guide` |
| camera hangs then `Input/output error` (macOS) | pinned flags were removed; see `webcamSource.ts`; check camera permission for the terminal app |
| `No frames arrived` | the run prints `last error: …` — read it: `bad port` / `Connection refused` means the URL is wrong or the camera is off, `Input/output error` is a macOS camera/permission problem |
| `--source file needs a folder of images` | pass `--device ./photos` (a folder of jpg/png/webp); `--source file` has no default folder |
| `ffmpeg exited early (code 195)` | bad `--device` URL/transport, or the camera refused the connection; the message carries ffmpeg's own reason |
| black/stale RTSP frames | `RTSP_TRANSPORT=tcp`, lower `--fps`, try the sub-stream URL |
| no speech | `--voice` name must exist (`say -v '?'`, `espeak-ng --voices`); `npm run doctor` shows the engine |
| colours gone from the banner/HUD | expected when stdout is not a TTY (piped, redirected, `--plain` log files) or `NO_COLOR` is set — see `src/terminal.ts`; run in a terminal for colour |
| too chatty | `--interval 6`, `--quiet`, or `--mode hazard` |
| a run keeps talking after you leave it | always quit with `q` (or `--duration N`); a background `npm start` keeps the camera and the speaker |

## 7. Scripts

`npm run demo` · `npm run webcam` · `npm run doctor` · `npm run devices` ·
`npm run once` · `npm run typecheck` · `npm run build` · `npm run serve`

## 8. For developers (and AI agents)

The project is documented for someone picking it up cold — a new contributor or
the next AI agent. Start with [AGENTS.md](./AGENTS.md): it has the 30-second
description, the exact commands, and the rules that keep this machine clean
(kill what you start, never `killall say`).

| Document | Read it when |
|---|---|
| [docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md) | you need to know *what was asked for* and the acceptance criteria |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | you need the data flow, the `FrameSource` / `SpeechEngine` / `VisionModel` contracts, or the mobile porting map |
| [docs/DESIGN-DECISIONS.md](./docs/DESIGN-DECISIONS.md) | you are about to change prompts, model calls, dedup, or speech — it lists the traps |
| [docs/VERIFICATION.md](./docs/VERIFICATION.md) | you need proof of what works, with real output, plus the re-run recipe |
| [docs/BACKLOG.md](./docs/BACKLOG.md) | you want the next task, ordered by value |
| [docs/HANDOVER.md](./docs/HANDOVER.md) | you want current state, open questions, and the gotchas that cost hours |

Layout: `src/types.ts` is the contract everything implements; `src/index.ts`
wires it; `src/sources/` capture, `src/vision/` the model, `src/pipeline/` the
loop, `src/audio/` speech, `src/ui/` the terminal HUD, `src/tools/` the
self-check. One runtime dependency (`sharp`). `npm run typecheck && npm run
build` must stay clean; `docs/VERIFICATION.md` §9 is the manual test suite.

## 9. License

[MIT](./LICENSE). The code is free to use, modify and redistribute. The model
weights (`ollama pull …`) and ffmpeg carry their own licenses; nothing here
bundles or redistributes them.
