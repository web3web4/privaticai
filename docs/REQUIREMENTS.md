# REQUIREMENTS

What was asked for and what "done" means. Written from the user's own words
during the engagement; later turns added standing instructions that are equally
binding.

## 1. Original brief

> On this machine, that is a MacBook m4 pro, I have a camera that I suppose runs
> on the V720 ("naxclow") platform.
>
> Develop a small POC that reads and processes pictures from the camera. The
> application will use local LLM to help blind people. Consider versatility for
> the solution to run inside Windows, Mac or Linux and later part of it will be
> running on mobile. For now I just need a running POC.
> If you could not connect to the external camera, develop for the internal
> camera for now.
>
> I am a TypeScript developer. But feel free to pick another language/tech if
> there is a clear benefit.

Broken into requirements:

| # | Requirement | Status |
|---|---|---|
| R1 | Read pictures/frames from the camera | DONE webcam (internal) live; rtsp/snapshot implemented and stub-tested |
| R2 | Prefer the external V720/"Naxclow" camera | PAUSED device never found on the LAN; enablement steps documented (README section 2) |
| R3 | Internal camera is an accepted fallback | DONE default `--source webcam` uses it |
| R4 | Process the pictures with a **local** LLM | DONE Ollama `/api/generate`, no cloud calls |
| R5 | Purpose: help a blind person | DONE spoken narration, 5 assist modes, hazard interruption |
| R6 | Small POC, "just a running POC" | DONE 1 runtime dependency, ~2.9k lines, runs in one command |
| R7 | Versatile across Windows / macOS / Linux | DONE by construction (per-OS capture + TTS tables); not yet executed on Win/Linux |
| R8 | Later: part of it runs on mobile | DONE the `FrameSource` + speech-engine seams are the port surface (README section 5) |
| R9 | TypeScript preferred | DONE TypeScript strict; no reason to leave it (sharp + ffmpeg + HTTP covers capture, image work, inference) |

## 2. Standing instructions given later

These came as feedback during testing and are now permanent acceptance criteria.

| # | Instruction | Where it is enforced |
|---|---|---|
| S1 | "Review and double check every detail. And test every piece and end to end." | Every module read end to end and exercised; matrix in `VERIFICATION.md` |
| S2 | "When calling Ollama models provide in the system prompt to not think, or the minimum thinking if it cannot not-think. This can make checking faster." | `SYSTEM` prompt in `src/vision/prompts.ts` + `think:false` / `thinking_budget` in `src/vision/ollama.ts` (D3, D4) |
| S3 | "While testing with local Ollama, you can use the fastest model that has vision." | Default model `qwen3-vl:2b-instruct`, chosen by benchmark (D5) |
| S4 | "Ensure you shutdown the service after you each spin-up. I can still hear a service trying to read pictures loud." | Shutdown rule in `AGENTS.md`; `ps` re-check after every run; SIGINT-then-SIGKILL handling in `speech.ts` / `ffmpegStreamSource.ts` |
| S5 | "Well document everything into the project files in order for the next AI agents to be able to look easily into the project and know what was the requirements, what has been done and what is suggested next." | This document set + root `AGENTS.md` + README links |

Implicit requirements that came out of the domain (a blind user listening to a
synthetic voice) and were treated as requirements:

* **Nothing the model "thinks" may be spoken.** Half-sentences and reasoning
  dumps are worse than silence (D3).
* **No bare "None" / "no text" noise.** A silent scene must be visibly silent in
  the HUD, not mysteriously blank (D7).
* **Warnings must not be swallowed by de-duplication** (D6).
* **A late answer must never be spoken late.** Each frame has a deadline (D8).
* **Nothing may leak the camera password into logs** (D11).

## 3. Acceptance criteria (all met on 2026-11-23)

1. `npm run typecheck` clean under `strict` + `noUncheckedIndexedAccess`.
2. `npm run doctor` exits 0 and explains any missing piece with the exact fix.
3. One command produces a spoken sentence from a frame with no camera
   permissions needed (`npm run demo`).
4. Live internal-camera capture works, including knowing which avfoundation
   flags this camera actually accepts (D9).
5. Every assist mode (`guide`, `read`, `find`, `person`, `social`, `hazard`,
   `ask`) produces correct output or correct *silence*; see the mode matrix in
   `VERIFICATION.md`. Navigation-heavy modes are the small part of the brief;
   `read`, `person`, `social` and `ask` carry the daily-life and social part.
6. Spoken text is never chain-of-thought, never a bare "None", never a duplicate
   of the last 20 seconds, and never late.
7. Failure paths explain themselves (bad URL, dead Ollama, missing model, camera
   busy) and exit non-zero.
8. No process, port, or scratch file is left behind by the app or by testing.
9. `--help` documents every implemented flag (verified as a set difference).
10. A new agent can understand the project from the repo files alone.

## 4. Explicit non-goals for the POC

* Not an App Store product; no packaging, signing, or graphical UI shell.
* No cloud fallback, no account system, no analytics.
* No on-device training or model fine-tuning.
* No mobile build yet (only the porting surface plus a documented map).
* No object tracking / depth / SLAM-based wayfinding.
* No hardware-button or voice-activation input ("hold to ask") - backlog item.

## 5. Known gaps against the brief

* **R2 (V720 camera) is not proven against real hardware.** The device never
  answered on the LAN during development: mDNS plus a `/24` sweep of ports
  554/80/8080/34567/8000 found only a printer and a Caddy server. These
  Tuya/"Smart Life"-family cameras expose no LAN video port until *local
  streaming* is enabled in the companion app, and port 34567 is the legacy Tuya
  control protocol, not video. The app's rtsp/snapshot paths were therefore
  validated against local stub servers that mimic MJPEG and JPEG endpoints.
  First backlog item.
* **R7 is verified by construction, not by execution on Windows/Linux.** The
  per-OS tables are data-driven and the macOS path is fully exercised; someone
  should still run `npm run doctor` on a Windows and a Linux machine.
