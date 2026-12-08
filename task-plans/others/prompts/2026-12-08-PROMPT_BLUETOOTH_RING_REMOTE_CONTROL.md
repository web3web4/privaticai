---
created: 2026-12-08 21:21
created_by: GitHub Copilot (OpenAI GPT-5)
---

# Task: Drive PrivaticEye from a Bluetooth ring remote

## What I want

PrivaticEye is driven today by a terminal keyboard or a browser page. I want it driven by
a small physical ring remote, held in the hand, with no screen and no focus. A press must
do something useful immediately, and it must never do something by accident.

Two remotes are in scope, both standard Bluetooth HID peripherals:

- `archive/custom-keyboards/Large Ring R1.jpeg` — the R1: a small ring with a mini
  joystick and a button or two. Worn on a finger, so it gets brushed constantly.
- `archive/custom-keyboards/Ring S22.jpeg` — the S22: a multi-button remote with
  directional, media and camera-style keys.

The photos show the shape and the button count. They do **not** tell you what key codes
the devices emit. Do not write a keymap from a guess about those codes. Build the
discoverability first: a mode where the app prints exactly what it received, so the real
codes come from the hardware and not from the model.

## What already exists

Read these before designing anything — the design has to fit them, not the other way round.

- `packages/cli/src/ui/keyboard.ts` — the CLI's live keys, raw stdin. Mode letters come
  from `MODE_BY_KEY`; `tab` cycles `MODE_ORDER`, `space` is `describeNow()`, `m` mutes,
  `q`/Ctrl+C quits.
- `packages/cli/src/main.ts`, `packages/cli/src/config.ts` — startup, the `FLAGS` table
  that generates `helpText()`.
- `packages/core/src/audio/speech.ts` — `Speech`, the CLI's TTS wrapper. Core never speaks
  on its own; a host tells it to.
- `apps/web/src/components/use-hud.ts` — the web shortcut handler (`window` `keydown`) and
  every command the page can send. `apps/web/src/components/speech.ts` is its `speak()` /
  `stopSpeaking()`. `apps/web/src/shared/protocol.ts` holds `ClientCommand`.
- `packages/core/src/types.ts` — where a type lives if it crosses core ↔ host.

## Where the code goes

The naming and de-bouncing logic is plain TypeScript with no DOM and no process globals,
and both hosts need it. Put it in a new workspace package next to `history` and `settings`
(zero runtime deps, its own vitest suite), and keep the two hosts thin: the CLI adapts
stdin, the web app adapts `keydown`/`keyup`, and only they touch the engine, speech and
HUD.

Do not add a runtime dependency to `packages/core`, `packages/history` or
`packages/settings`. Do not grow `keyboard.ts` or `use-hud.ts` into a second keyboard layer.

## Behaviour

- A press of the R1 joystick while it is being worn must not fire. The ring gets bumped.
  Any direction or hat input needs a small settle/confirm window before it counts.
- Held keys repeat. Only the first event of a repeat burst may act.
- A short press and a long press of the same button are different intents.
- One button is the emergency exit: while the app is talking, it stops the speech. When
  the app is quiet, it asks for a description. Whatever state model you use, make it
  explicit, so a future "listening" state is one more case and not a rewrite.
- Mode changes go through `MODE_ORDER` / `setMode`; a one-shot description uses
  `describeNow(modeOverride)` and must not emit a `mode` event.
- Every accepted action needs a non-visual confirmation (a short cue sound or a vibrate
  where the platform allows it), and the accepted / stopped / ignored cases must sound
  different. Audio playback and haptics stay in the host, never in core.
- Key debugging is off by default. When on, the CLI logs the raw event and the web app
  shows it in the HUD notices. If it speaks the code, it goes through the host's speech
  path.
- The existing keys keep working: `q`, Ctrl+C, raw-mode restore and the CLI shutdown stay
  as they are; in the browser, a shortcut must not steal Tab or arrow keys from someone
  moving through the settings form, and `preventDefault()` applies only to keys the app
  actually claims.

## Limits to state plainly, not to paper over

A browser tab is not a lock-screen media controller. A terminal only sees the bytes the
terminal emulator forwards — many remotes send media keys that never reach stdin. Say in
the usage notes which physical buttons the mapping assumes and which were confirmed on
real hardware, and say what a web page cannot receive and when. Do not add native plugins
or OS-level global hooks.

## Hand back

1. A short write-up of the input and speech surfaces you found, and the honest platform
   limits in each host.
2. The package plus the two host wirings, with the key-logger and remappable profiles for
   R1, S22 and a custom one.
3. Tests for the things that fail silently on a real device: repeat bursts, debounce, long
   press, joystick jitter and diagonal presses, and the accept/ignore decisions in each
   state. Then run the quality gates listed in `AGENTS.md` and report the exact output.
4. Usage notes: how to turn on the key logger, how to remap a profile, and how to pair the
   first unknown code.

## First step

Create a plan artifact under `task-plans/` before writing any code, and wait for my
approval before you start implementing.
