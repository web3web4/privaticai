# Ring in keyboard mode: one press, two codes

**Status:** done
**Created:** 2026-12-10
**Edits:** 2026-12-10 21:31 — Strata (unsloth-q8_0): outcome recorded, steps checked, moved to `done/`.
**Artifact:** task-plans/done/features/2026-12-10-1430-ring-keyboard-mapping.md

## Objective

Drive the app from the Magicsee R1 in its keyboard-stroke mode (M+D), where one
button answers a press with one letter and its release with a different letter.
Ten controls, each single-button, each with a long press. No key combinations.

## The baseline, read from the code

- `REMOTE_PROFILES.r1` (`packages/remote/src/profiles.ts`) binds five codes: `Enter`
  → `stop-or-describe` and the four arrows → `mode-next` / `mode-previous` /
  `pause` / `run`. It is a **joystick** map: it assumes the ring sends arrows.
- The R1 in keyboard-stroke mode sends letters. Not one of those five codes can
  arrive in that mode, so today the ring does nothing at all there. The map the
  product ships for the R1 does not fit the mode the device is used in.
- No letter binding exists for the R1 anywhere. `KeyV` and `KeyC` appear only in the
  `s22` map, which is leaving the product.
- A long press today needs the release of the **same** code
  (`controller.ts` `resolveRelease`), and a keyboard never sends one: `keyup KeyV`
  names `KeyV` and `capabilities.release` is false in a terminal. So no letter key
  can carry a long press under the current rules.
- `state.ts` holds one app state, `RemoteStateName = 'idle' | 'speaking'`, and one
  state-dependent command (`stop-or-describe`). `resolveCommand()` is the only place
  a press's meaning depends on what the app is doing.
- The camera's `run` and `pause` actions exist in both hosts and are bound only to
  `ArrowLeft` / `ArrowRight` — unreachable in keyboard mode.
- Speech has stop but no pause. Core `Speech`
  (`packages/core/src/audio/speech.ts`) tracks one `current` child and kills it in
  `interrupt()`; the browser calls `speechSynthesis.speak()` / `cancel()`
  (`apps/web/src/components/speech.ts`).
- `person` means "report people and where they are"; `social` means "who is here,
  what they are doing, their expression / mood". The app already has the two people
  descriptions the user asked for, as two modes.

## Decisions taken with the user

| Control   | Short press                                                                   | Long press                                                    |
| --------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `G` ↔ `O` | kept for voice input — nothing in this app records audio, so nothing is bound | kept                                                          |
| `V` ↔ `L` | speaking → pause the voice; paused → resume it; idle → describe now           | speaking → stop the voice; idle → say the last sentence again |
| `E` ↔ `W` | `find` mode                                                                   | —                                                             |
| `Q` ↔ `A` | `person` mode — how many, and the basics                                      | —                                                             |
| `C` ↔ `D` | `social` mode — what they are doing, how they look                            | —                                                             |
| `Y` ↔ `X` | `guide` mode                                                                  | —                                                             |
| `F` ↔ `U` | `read` mode                                                                   | —                                                             |
| `R` ↔ `H` | `hazard` mode                                                                 | —                                                             |
| `T` ↔ `Z` | `ask` mode — answer the standing question                                     | —                                                             |
| `N` ↔ `J` | camera running → stop the camera; stopped → start it                          | kept for the entertainment suggestion                         |

Two things the user asked for that are **not** built here, and are filed in
`task-plans/todo/backlog.md` instead:

- **Voice input.** Nothing in this product has a microphone, so `G` ↔ `O` stays
  unbound and documented as kept for it. Saying "how can I help you?" before there
  is a way to answer would promise a control that does not exist; the idle case of
  `V` ↔ `L` therefore describes the frame instead.
- **The entertainment suggestion.** No mode and no prompt for it exists, and it is
  the one place where the model must invent rather than describe what is in frame,
  which is what D3/D4 exist to prevent. It is the reserved long press of the camera
  control.

## Design

### A pair is one control, and the second letter is the release

A press of one button is two keydowns: `KeyG` then `KeyO`. Treat the pair as one
control, **unordered** — the first letter to arrive opens it, the partner letter
closes it, and the time between them is the hold. Three consequences worth naming:

- **No release event is needed.** The partner's keydown is the release signal, so
  the terminal gets the same long-press distinction as the browser, where a
  terminal never reports keyup at all. This is what makes a ring behave the same in
  both hosts, which is the package's whole reason to exist.
- **A single letter can never fire a control.** The old defect — one press reporting
  two things — becomes impossible, because half a pair decides nothing.
- **Auto-repeat is absorbed.** A held key repeats its first letter; a repeat of the
  code that opened the open control is ignored, not counted as a burst.

A code that belongs to no pair keeps today's rules exactly, so the joystick profile,
a custom map and media keys are untouched.

### Profile: `r1-keys` beside `r1-stick`

The user's choice between "cancel the current mapping" and "a config switch" is
answered by the second, because the two maps belong to two real modes of one device:

```ts
export type RemoteProfileId = 'r1-keys' | 'r1-stick' | 'custom';
```

- `r1-keys` — "Ring R1 — keyboard mode": the pair table above, `status: 'confirmed'`,
  because the pairs come from the device, read by its owner. No directions.
- `r1-stick` — "Ring R1 — joystick mode": today's `r1` map unchanged, `assumed`.
- `custom` — unchanged.
- `s22` — removed from the product. Codes stay in `codes.ts`, because a custom map
  may still name them. See D39.
- The R1's third mode (mouse / joystick pointer) sends mouse events, not keys. It is
  not a profile and not in scope; it is a backlog item, because it needs mouse
  plumbing in both hosts.

`RemoteProfile` gains one field:

```ts
/** Two codes for one button: whichever arrives first opens it, its partner closes it. */
pairs: [string, string][];
```

It is a device fact, so it lives in the profile and not in the map text. `custom` and
`r1-stick` have none. A binding for a paired control is written against the pair's
**first** code, and the guided setup resolves either letter to that code, so one
press produces one map line.

### Controller

`Wait` gains kind `'pair'`, and `waits` keeps at most one open pair:

| Event                        | Result                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| first letter of a pair       | open the control, deadline `at + pairMs`                                             |
| same letter again while open | ignore, `repeat`                                                                     |
| partner letter               | close: `long` when the gap ≥ `longPressMs` and a long action is bound, else `single` |
| letter of a different pair   | abandon the open one with `pair-incomplete`, open the new one                        |
| deadline with no partner     | ignore, `pair-incomplete` — this is the `M`+`D` mode switch, which sends one `D`     |
| keyup of either letter       | `none` — it carries no information the pair does not already have                    |

A long hold on a control with no long action still fires its short action. `pairMs`
joins `RemoteTuning` (default 600 ms: five `settleMs` windows, the same patience the
burst rule already uses).

### State: two axes, one resolver

The decided map needs a third speech state and the camera's running flag, so the one
`RemoteStateName` becomes one object with two axes. This is the extension point the
comment in `types.ts` already describes.

```ts
export type RemoteSpeechState = 'idle' | 'speaking' | 'paused';
export interface RemoteAppState {
  speech: RemoteSpeechState;
  running: boolean;
}
```

`setState(state: Partial<RemoteAppState>)` merges, so a host reports only what it
just learned. `paused` counts as mid-utterance everywhere `speaking` does: a press
that means "be quiet" ends the utterance whether it is playing or held.

`RemoteCommand` gains three composites and two leaf actions, all resolved in
`resolveCommand()` and nowhere else:

| Command           | idle / stopped | speaking / running                                      | paused          |
| ----------------- | -------------- | ------------------------------------------------------- | --------------- |
| `pause-or-resume` | `describe`     | `speech-pause` (or `stop` where pause is not available) | `speech-resume` |
| `stop-or-repeat`  | `repeat-last`  | `stop`                                                  | `stop`          |
| `start-or-pause`  | `run`          | `pause`                                                 | —               |

`speech-pause` and `speech-resume` are the leaves a host carries out. A surface that
cannot hold an utterance says so through `RemoteCapabilities.speechPause`, and the
composite degrades to `stop` rather than refusing: the press still means "be quiet".

### s22 and the renames, place by place

| Place                                                                                            | Change                                                                                                             |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `packages/remote/src/{types,profiles,controller,state}.ts`                                       | ids, pair table, pairs kind, app state, three composites, `speechPause`, `pair-incomplete`, action words, warnings |
| `packages/cli/src/config.ts`                                                                     | `--remote` accepts `r1-keys` / `r1-stick` / `custom`; `helpText()` follows the `FLAGS` table                       |
| `packages/cli/src/remote.ts`                                                                     | capabilities, `setState` for speech and running, the two new leaf actions, the pair-incomplete line in the logger  |
| `packages/core/src/audio/speech.ts`                                                              | `pause()`, `resume()`, `canPause` — `SIGSTOP` / `SIGCONT` on its own `current` child, POSIX only                   |
| `apps/web/src/components/remote-settings.ts`                                                     | stored `r1` / `s22` falls back to "no ring" and says so                                                            |
| `apps/web/src/components/remote-settings-form.tsx`                                               | two R1 rows, no S22 row                                                                                            |
| `apps/web/src/components/{speech,use-speech?,use-hud,use-remote,remote-keys,remote-learn}.ts`    | pause and resume, app state, one question per press                                                                |
| `packages/remote/test/*.test.ts`, `packages/cli/test/{config,remote}.test.ts`, `apps/web/test/*` | new rules, no `s22`                                                                                                |
| `README.md` §4, `docs/ARCHITECTURE.md`, `docs/DESIGN-DECISIONS.md` D39, `docs/VERIFICATION.md`   | the profile list, the reason S22 is out, the keyboard-mode claim                                                   |

No compatibility layer: `r1` and `s22` stop being valid ids, and a stored row that
names one is reported and treated as "no ring" — a wrong ring mapping is worse than
none, which is the rule the whole package is built on.

## Steps

- [x] **Step 1 — the package: ids, pairs, state, actions**
      Files: `packages/remote/src/{types,profiles,state,controller,codes}.ts`,
      `packages/remote/test/{controller,profiles,state}.test.ts`
      Done when: one press of a paired control fires exactly one command and its partner
      letter fires nothing; auto-repeat does not make a burst; a lone `D` is ignored as
      `pair-incomplete`; the long press is the gap between the two letters; the three
      composites resolve on both axes; `speechPause: false` degrades `pause-or-resume` to
      `stop`; every existing rule still passes.

- [x] **Step 2 — speech that can be held**
      Files: `packages/core/src/audio/speech.ts`, `packages/core/test/speech.test.ts`,
      `packages/cli/src/{remote,main}.ts`
      Done when: `pause()` holds and `resume()` continues the same utterance on macOS,
      `canPause` is false on Windows by construction, `stop()` and ducking still work,
      and no leftover child survives a run.

- [x] **Step 3 — the two hosts**
      Files: `packages/cli/src/{config,remote,main}.ts`,
      `apps/web/src/components/{speech,use-hud,use-remote,remote-keys,remote-settings,remote-settings-form}.ts(x)`
      Done when: the same simulated letter pair produces the same decision in the
      terminal and the page; `--remote s22` exits 2; the `/ring` picker lists two R1
      profiles; the status line still reads `stats`, not settings.

- [x] **Step 4 — the guided setup on a paired device**
      Files: `apps/web/src/components/remote-learn.ts`, `apps/web/test/remote-learn.test.ts`
      Done when: naming a paired button asks once, ignores the partner letter, and writes
      one line for the pair's first code.

- [x] **Step 5 — `docs/RING-MAP.md`**
      The dedicated file: the R1's three modes and which profile fits which, the button
      layout (`M`+`D` switches the device into keyboard mode, `1` and `2` are its app
      keys, `M` is the macro key), the ten pairs with their short and long actions, the
      two controls kept for later, what no button can do here, and why a press is two
      codes. Plus why the S22 media-key profile is not in the product.
      Files: new `docs/RING-MAP.md`; linked from `README.md` §4, the docs map in
      `AGENTS.md`, and D39.
      Done when: the table is `REMOTE_PROFILES['r1-keys']` line for line.

- [x] **Step 6 — review pass**
      `pnpm typecheck build test lint format lint:md`, the `--demo` smoke, and a browser
      pass that dispatches all ten letter pairs and checks the status line names one
      action per press.

## Riskiest assumption

That a press sends one letter and the release sends the other, and that no button
sends a third key of another pair. The pair rule is unordered and absorbs a repeat,
so an inverted reading of any single pair costs nothing; what would break it is a
letter that belongs to two pairs, and the ten pairs above are disjoint.

The letters themselves come from the user's reading of their own device and its
product page. They have not been seen here. If one is wrong, the fix is one entry in
the pair table, and `--remote-log` plus the guided setup are how to find it.

## Verification

1. `pnpm typecheck`, `pnpm test`.
2. `node packages/cli/dist/main.js --demo --interval 4 --mute --remote r1-keys --remote-log`,
   then feed the letters with `printf` into stdin: `E` then `W` must produce
   `mode find` and nothing else.
3. A lone `D` (the `M`+`D` mode switch) must print one ignored line, no command.
4. `V` then `L` while a sentence speaks must hold the voice; again must continue it.
5. Web: choose the ring on `/ring`, then dispatch each pair on `/`; the status line
   names one mode per press.
6. `ps -eo pid,etime,command | grep -E "dist/main|next-server|ffmpeg|/usr/bin/say" | grep -v grep`
   after every run.

## Outcome

Shipped as planned, with one defect found and fixed on the way.

**The package.** `RemoteProfileId` is `r1-keys | r1-stick | custom`, `s22` is gone from the
product (the media codes stay in `codes.ts`, and a browser that had saved `r1` or `s22`
starts on **No ring**). A pair is one control and unordered: the first code to arrive opens
it, its partner closes it, the gap between them is the hold, a repeat while it is open is
ignored, and a lone code is ignored as `pair-incomplete`. Folding happens before any rule
runs, so burst, long-press, capability and state rules are unchanged and see one decision.
`claimedCodes()` / `isRemoteCode()` claim **both** halves of every pair, bound or not —
necessary because the partner letters collide with the hosts' own keys (`g r f p s h a`).
The map format gained a `pair <code> <code>` line, because which two letters are one button
is a fact about the device and not a thing to guess. App state is two axes
(`speech` · `running`) merged by `setState()`, and four composites resolve only against it.

**The hosts.** The terminal and the page follow the same table: `pause-or-resume` holds or
continues the voice, held it stops or repeats; `start-or-pause` toggles the engine. The
terminal measures a held press from the arrival of the two letters, so it needs no key-up
event; `SIGSTOP`/`SIGCONT` on the speech engine's own child makes macOS `say` and
`espeak-ng` holdable, and the browser has `pause()`/`resume()`. Where the voice cannot be
held, the capability is false and the press is refused with the reason. `Engine.running` is
now readable so the host does not have to infer it from a stream of events.

**Found and fixed.** A half press was named by its partner: pressing `W` alone logged
`E ignored: half a press`. The pending press is opened by one code and closed by the other,
and both the message and the abandoned-pair note read the closer. `pressedCode()` reports
the opener, and two tests now assert the code, not just the reason — a test that only
matched on the reason text had let this through. One defect of the same family in the web
host was investigated and retracted: the hook already runs the controller on one clock.

**Verification.** All six gates green — typecheck 10 tasks, build 6 tasks, 997 tests
(core 339 · cli 173 · web 339 · remote 110 · history 22 · settings 14), lint, Prettier,
markdownlint, and the `--demo --once` smoke. Every letter pair was then pressed in a real
browser on a production build and piped into a real raw-mode terminal run, including the
voice-hold sequence against a counted `speechSynthesis`, the engine pause, the reserved
`O` `G`, the Ask box typed while its letters are claimed, and the page's own keys returning
when the ring is switched off. The observed lines are in `docs/VERIFICATION.md`, section
"Two letters per press pass deltas (2026-12-10)".

**Not done here, on purpose.** `r1-stick` is still **assumed** — its codes were written
without that mode of the ring in hand. Voice input has the `O` `G` pair kept free for it,
and the camera/model switch has no button left: both are in `task-plans/todo/backlog.md`.

## Documentation pass after the device was in hand

The plan closed with the map correct and the prose written before the physical layout was
known. Reading the ring doc set against the device as it now stands changed:

- `docs/RING-MAP.md`: the ten buttons drawn as the three physical groups — the gear diamond,
  the top surface two by two with its printed `A` `B` `C` `D`, the front strip with the empty
  circle and the return arrow. The mode switch rewritten: `M` is a modifier at the side of the
  gear and sends no character, so no mode switch reaches a host, and the gear's own press sends
  nothing in keyboard mode either — which is why ten is the number of controls there are. The
  table's action words are now the labels the app shows, with the diagrams keeping the short
  mode names. And the two hosts' different answer to a part-wrong map is written out (the
  terminal refuses the file, the page keeps the buttons that parse) where the doc had claimed
  one rule for both.
- `docs/DESIGN-DECISIONS.md` D39: `KeyE mode find` is the map syntax, not `mode:find`; the
  count of exposed shortcuts is replaced by the checkable fact (five of the seven mode keys and
  the terminal's `q` are ring letters); the same part-wrong-map split.
- `docs/VERIFICATION.md`: the 900 ms gap of the piped terminal run is named as written by the
  script rather than measured on the ring, pointing at the one timing still open, and the bare
  `M` that muted that run is no longer attributed to the ring's mode switch.
- `README.md`: the mode-switch sentence, and the ten-button table in the order of the diagrams.
- Two tests named a retired device in a live assertion or a comment.

Every gate re-run: typecheck 10/10, build 6/6, lint, format, markdownlint 0 issues in 47 files,
997 tests, `pnpm run once -- --demo --plain --mute` exit 0.

## Notes for next time

- `apps/web` tests run in `environment: 'node'`, so nothing about the browser bridge — the
  claim on page keys, the read of `speechSynthesis`, the logger list, the wizard's timing —
  is provable there. A production build plus the in-app browser is the only check.
- `next start` serves `.next`: after touching `packages/remote` or `apps/web/src`, rebuild
  and restart, or the page tests the old bundle.
- The web ring choice lives in `localStorage`, not in `settings.db`: the claim has to be
  per browser, because keys go to whichever window has focus.
- Reading the status line within ~150 ms of a press can show the previous mode. A press is
  a POST, an engine decision and an SSE event; wait a few hundred ms before asserting.
- `--plain` stamps lines with `toISOString()` — UTC — while the HUD prints local time.
- A device that sends two letters per press cannot be named one key at a time: the pairing
  has to be recorded as its own fact, and a map line may sit on either half.

## Related files

- `packages/remote/src/{types,profiles,controller,state,codes}.ts`
- `packages/cli/src/{config,remote,terminal-keys,main}.ts`, `packages/cli/src/ui/keyboard.ts`
- `packages/core/src/audio/speech.ts`
- `apps/web/src/components/{use-remote,remote-keys,use-key-capture,remote-learn,remote-panel,remote-settings,remote-settings-form,speech,use-hud}.ts(x)`
- `docs/RING-MAP.md` (new), `docs/DESIGN-DECISIONS.md` D39, `docs/ARCHITECTURE.md`, `README.md` §4
- `task-plans/done/analysis/2026-12-10-1313-s22-is-a-consumer-remote.md`

## References

- User's own reading of the device (2026-12-10): the R1 in keyboard-stroke mode
  answers a press with one letter and its release with a different one, per pair as
  listed above; combinations exist "but not smoothly", and are out of scope by
  request.
- `task-plans/done/analysis/2026-12-10-1313-s22-is-a-consumer-remote.md` — why a
  media-key ring reaches no application.
- `docs/DESIGN-DECISIONS.md` D39 (the remote is a keyboard), D3/D4 (no chain of
  thought in speech).
