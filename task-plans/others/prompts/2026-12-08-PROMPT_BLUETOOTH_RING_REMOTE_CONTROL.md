---
created: 2026-12-08 21:21
created_by: GitHub Copilot (OpenAI GPT-5)
edits:
  - date: 2026-12-08 21:36
    author: Strata (unsloth-q8_0)
---

# Task: Drive PrivaticEye from a Bluetooth ring remote

## What I want

PrivaticEye is driven today by a terminal keyboard or a browser page. I want it driven by
a small physical ring remote, held in the hand, with no screen and no focus. A press must
do something useful immediately, and it must never do something by accident.

Two remotes are in scope, both sold as standard Bluetooth HID keyboards:

- `archive/custom-keyboards/Large Ring R1.jpeg` — the R1: a ring with a mini joystick and
  a button or two. Worn on a finger, so it gets brushed constantly.
- `archive/custom-keyboards/Ring S22.jpeg` — the S22: a multi-button remote with
  directional, media and camera-style keys.

The photos show the shape and the button count. Nothing tells you the key codes the devices
emit. Do not write a keymap from a guess about those codes: build the discoverability first
— a mode where the app prints exactly what it received, so the codes come from the hardware
and not from the model.

## What already exists

Read these before designing anything — the design has to fit them, not the other way round.

- `packages/cli/src/ui/keyboard.ts` — the CLI's live keys: one raw-mode stdin reader. Mode
  letters come from `MODE_BY_KEY`; `tab` cycles `MODE_ORDER`, `space` is `describeNow()`,
  `m` mutes, `q`/Ctrl+C quits. A terminal receives bytes only: no key release, and several
  kinds of remote key never reach it at all.
- `packages/cli/src/main.ts`, `packages/cli/src/config.ts` (the `FLAGS` table that
  generates `helpText()`), `packages/cli/src/ui/hud.ts` (where a line is printed).
- `packages/core/src/audio/speech.ts` — `Speech`, the CLI's TTS wrapper. Core never speaks
  on its own; a host tells it to. Nothing today can answer "is it talking right now".
- `apps/web/src/components/use-hud.ts` — the web shortcut handler (`window` `keydown`) and
  every command the page can send; `apps/web/src/components/speech.ts` is its `speak()` /
  `stopSpeaking()`; `apps/web/src/shared/protocol.ts` holds `ClientCommand`.
- `apps/web/src/server/http.ts` and `server/settings.ts` — Zod validation of request bodies
  and web env values. Reach for them only if a key really needs the server; stopping speech
  is browser-side, and the server never speaks.
- `packages/core/src/types.ts` — where a type lives if it crosses core ↔ host.

## Where the code goes

The press logic — naming, de-bouncing, repeat, long press — is plain TypeScript with no DOM
and no process globals, and both hosts need it. Put it in a new workspace package next to
`history` and `settings` (zero runtime dependencies, its own vitest suite) and keep the two
hosts thin: the CLI adapts stdin, the web app adapts `keydown`/`keyup`, and only they touch
the engine, speech and HUD. The web package's tests run in node with no DOM, so the logic
that decides must sit where a node test can drive it and the DOM wiring stays thin.

Add no runtime dependency to `packages/core`, `packages/history`, `packages/settings`, the
new package, or a host. Do not grow `keyboard.ts` or `use-hud.ts` into a second keyboard
layer: one reader per host decides who owns a key.

## Behaviour

- A press of the R1 joystick while it is being worn must not fire: the ring gets bumped.
  Direction or hat input needs a small settle/confirm window before it counts.
- Held keys repeat. Only the first event of a repeat burst may act.
- A short press and a long press of the same button are different intents — where the host
  can tell them apart. Only a browser sees key release; a mainstream terminal does not.
  Carry the intents each host can honestly support, and refuse the rest out loud rather
  than faking them with timings.
- One button is the emergency exit: while the app is talking it stops the speech; when the
  app is quiet it asks for a description. Nothing answers "is it talking" today, so make
  that state real and read it from there. Model the states explicitly, so a future
  "listening" state is one more case and not a rewrite.
- Mode changes go through `MODE_ORDER` / `setMode`; a one-shot description uses
  `describeNow(modeOverride)` and must not emit a `mode` event.
- Every accepted action needs a non-visual confirmation, and accepted / stopped / ignored
  must sound different. No host can vibrate the ring — `navigator.vibrate` vibrates the
  phone, not the remote. Audio stays in the host: the terminal bell or one short OS sound
  in the CLI, a short WebAudio tone in the browser (the key press is the gesture that
  unlocks it). A muted run stays silent, cues included.
- Key debugging is off by default. When on, the CLI prints one line per raw event through
  its HUD and the web app shows a live inspector — the notice list is not a log: it holds
  five lines and drops repeats. If the logger speaks a code, it goes through the host's
  speech path.
- The existing keys keep working: `q`, Ctrl+C, raw-mode restore and the CLI shutdown stay
  as they are. The page claims `Tab` and `Space` whatever has focus, which already stops a
  keyboard user leaving a button — fix that here: `preventDefault()` only for keys the page
  claims, never `Tab` or an arrow while focus sits on a control. The remote layer must not
  make that worse.
- Decide where the profile, the logger switch and a custom mapping are remembered, per
  host, and say why. Keys arrive at the terminal or at the browser tab, not at the server,
  so the shared settings file may be the wrong home. Add nothing to `packages/settings`
  unless you can say what the page would change with it.

## Limits to state plainly, not to paper over

A browser tab is not a lock-screen media controller. A terminal only sees the bytes the
terminal emulator forwards — media keys often never arrive. A device that enumerates as a
pointing device sends no keys to either host: record which surface each remote was actually
seen on and do not invent a mapping for what cannot be received. The usage notes must say
which physical buttons the mapping assumes and which were confirmed on real hardware. Add
no native plugins and no OS-level global hooks.

## Hand back

1. A short write-up of the input and speech surfaces you found, and the honest platform
   limits in each host.
2. The package plus the two host wirings, with the key-logger and remappable profiles for
   R1, S22 and a custom one.
3. Tests for the things that fail silently on a real device: repeat bursts, debounce, long
   press, joystick jitter, diagonal and opposite presses, and the accept/ignore decision in
   each state. Then run the quality gates listed in `AGENTS.md` and report the exact output.
4. Usage notes in the places `AGENTS.md` says documentation lives — `README.md`,
   `helpText()` through the `FLAGS` table, `.env.example`, and the docs it names: how to
   turn on the key logger, how to remap a profile, how to pair the first unknown code.

## First step

Create a plan artifact under `task-plans/` before writing any code, and wait for my
approval before you start implementing.
