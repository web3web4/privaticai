---
created: 2026-12-09 13:47
created_by: Strata (unsloth-q8_0)
edits:
  - date: 2026-12-10 12:54
    author: Strata (unsloth-q8_0)
---

## Context

Pairing a ring today is a text-editing job. The person turns on a key logger, presses a
button, reads a code on the main page under Details → Last keys, goes back to /settings,
and types that code and an action word into a textarea. Three things are wrong with that
for the person this product is for: the code is read on a different page from where it is
typed, the code itself (`ArrowUp`, `MediaPlayPause`) means nothing to someone who cannot
see the ring, and a shipped map is `status: 'assumed'` — nothing in the UI ever asks a
real button what it sends.

The change: /settings → Ring remote asks for one press at a time, confirms what arrived in
words the person already knows ("That was **Up**"), and then offers the list of things the
app can do so the button is associated with one of them. The logger and the textarea stay
as the way to check or hand-edit a map, not as the way to build one.

What is already in place, and what this builds on:

- `packages/remote` owns the press rules and the map grammar: `parseRemoteMap()` reports a
  bad line by number, a duplicate names the line it duplicates, `normalizeCode()` folds the
  aliases a browser or a terminal produces onto one canonical code, `keyName()` prints it,
  `describeCommand()` says what a command does in words, and `profileWarnings()` names a
  binding this surface cannot carry out. There is no writer — the textarea is the only way
  to produce map text, so a wizard cannot edit one binding without editing the whole text.
- `apps/web/src/components/remote-settings.ts` keeps `{ profile, log, map }` in
  `localStorage` (`privatic.remote`), and `use-remote.ts` reloads it on a `storage` event,
  so a change made on /settings reaches the page that wears the ring.
- `use-remote.ts` already claims the media session (`play|pause|stop`) when a map binds a
  media code, and `remote-keys.ts` already turns a DOM event into the package's facts.
- The press-rules decision and the two-host split are `docs/DESIGN-DECISIONS.md` D39.

## Plan

Scope as agreed with the user: the web host only; a button binds an **action** (modes named
in words, no fake keystroke); the text map stays, behind **Advanced**.

### 1. `packages/remote` — the map becomes something one button at a time can edit

- [x] `src/profiles.ts` — a writer beside the parser, so a wizard cannot produce text the
      parser would reject:
      `writeRemoteMapLine(text, { code, command, hold }, { modes })` returns the new text
      with that code+hold bound, replacing the line that already has it, appending one when
      there is none, and keeping comments and every other line where they are; and
      `removeRemoteMapLine(text, { code, hold })`, which drops the line when nothing is left
      on that key. Validation goes through the same `commandFor()` the parser uses, so an
      invalid command is returned as `{ ok: false, message }` rather than written.
- [x] `src/profiles.ts` — `mapLineFor(code, command, hold)`, the one place a line is
      spelled: a direction writes as `arrow:up` (the spelling the starter map documents),
      any other code writes as the canonical `keyName()` output, so a captured code written
      back reads the same in the logger and in the editor.
- [x] `src/profiles.ts` — export the action table for a picker: one entry per command with
      its map word, its words for a person (`describeCommand()`), and what it needs —
      `state: 'speaking'` for `stop-or-describe`, `surface: 'quit'` for `quit`. Mode entries
      stay the host's job: the package does not know what an assist mode is, so the host
      builds `mode <name>` rows from core's `MODES`.
- [x] Round-trip rules as tests, not comments: `parseRemoteMap(writeRemoteMapLine(…))`
      answers the binding that was written; `normalizeCode(keyName(code)) === code` for every
      code `codes.ts` can print; `parseRemoteMap` accepts the `arrow:*` spelling the writer
      emits.

### 2. Capture — the page asks for one press and takes every key while it waits

- [x] `apps/web/src/components/use-key-capture.ts` — `useKeyCapture({ armed, onKey, onTimeout })`.
      While armed: a `window` `keydown` listener in the **capture** phase with
      `preventDefault()` and `stopPropagation()`, so the press cannot also run the page's own
      shortcut; `Escape` cancels instead of being captured; `event.repeat` is reported once;
      the media session is claimed for the duration (the same three handlers as
      `use-remote.ts`) so a ring that arrives as Play/Pause can be learned, and given back on
      close; one host-owned timeout (no key after ~8 s) that asks for the press again and
      names the likely reason — this window is not the focused one, or another tab holds the
      media button. Listeners, handlers and timer are removed on unmount.
- [x] `apps/web/src/components/remote-learn.ts` — the flow as a pure step machine a node
      test drives, no React, no DOM:
      `idle → waiting → captured(code) → bound(code, command)` with `problem(message)` for a
      timeout or a refused write, and events `arm`, `key(code)`, `cancel`, `timeout`,
      `assign(command)`, `remove`, `again`. `captured` carries what that code already does (if
      anything) so the confirm screen can say "That is `Up`, and it already does _next mode_.
      Change it?" `speakFor(step)` returns the sentence each step deserves, and `wordsFor`
      maps a code to the words a person uses for a joystick direction ("Up", not `ArrowUp`).
- [x] `apps/web/src/components/remote-learn-form.tsx` — the view: **Set up a button** →
      "Press the ring button now" (an `aria-live="assertive"` region holding the same
      sentence, plus a cancel button) → confirm with the code in words and its current
      binding → an action picker as native controls (a grouped `<select>` or fieldset of
      radio buttons: page actions, then every assist mode by name, then "remove this
      button"), each row marked when a button already does it (`Up already does this`) and
      marked plainly when this browser cannot do it, with the reason from
      `profileWarnings()` rather than a new one →
      "Saved: Up → next mode", and the mapping list again. Focus moves to the live region on
      each step so a screen reader gets the step, and the whole flow works with the keyboard
      alone.
- [x] `apps/web/src/components/remote-speech.ts` — `speakStep(text)` through
      `window.speechSynthesis` (document language), behind a "Speak each step" switch that
      defaults on where the browser has a voice. /settings does not mount the HUD's speech
      engine, and pairing happens before a voice has been chosen, so this is deliberately
      independent of it: nothing is thrown when `speechSynthesis` is absent, and the
      `aria-live` text is the primary channel, not this one.
- [x] `remote-settings-form.tsx` — the wizard goes above the two dropdowns and is the first
      thing in the section; the **Button map** textarea and `Save map` move inside a
      `<details>` labelled **Advanced: edit the map text**. The wizard itself must stay
      outside any `<details>`: that element hides its content from DOM and accessibility
      searches. Saving a binding switches the profile to `custom` (a written map is a custom
      map) and says so in the confirmation.
- [ ] The mapping list on the section shows, per button, the code in words and what it does,
      reusing `describeMapping()`; a button the wizard has never confirmed on this device is
      listed under "assumed, not read off the ring" until it is.

### 3. Tests

- [x] `packages/remote/test/profiles.test.ts` — writer round-trip, comment and unrelated-line
      preservation, replace-in-place, remove dropping an empty line, `arrow:*` spelling,
      invalid command refused, the `normalizeCode(keyName(code))` identity, the action table
      covering every `RemoteCommand['action']`.
- [x] `apps/web/test/remote.test.ts` — the step machine: arm → key → confirm → assign writes
      exactly the expected map text; cancel and timeout return to idle without touching
      storage; re-binding an existing code replaces its line instead of adding one; `remove`
      unbinds; a `quit` row is offered with the "cannot do that here" reason attached;
      `speakFor` never returns an empty step. `use-key-capture`'s decision function (swallow /
      cancel / ignore repeat) as a pure module, and the stored `{ profile, log, map }` after a
      save.
- [x] No DOM anywhere: the machine and the writer are plain functions; the component is thin.

### 4. Documentation and gates

- [x] `README.md` §4 "A ring on your finger" — the guided flow becomes the pairing path, the
      logger becomes "how to check a map you did not write".
- [x] `docs/ARCHITECTURE.md` — the `apps/web` and `packages/remote` tables (new files, line
      counts, one responsibility line each).
- [x] `docs/DESIGN-DECISIONS.md` — extend D39 with two points: the map text is the only
      representation of a mapping, and the wizard writes it through the package's writer; and
      why a capture window swallows every key including the ones with a live effect.
- [x] `docs/VERIFICATION.md` — a dated pass section with the real browser run, including what
      a harness cannot do (a synthetic `keydown` is not a Bluetooth press).
- [x] `AGENTS.md` — test counts.
- [x] Quality gates from `AGENTS.md`: `pnpm typecheck`, `pnpm build`, `pnpm test`,
      `pnpm lint`, `pnpm format:check`, `pnpm lint:md`,
      `pnpm run once -- --demo --plain --mute`, and the leftover-process check.

## Rationale

- **The wizard writes map text instead of a new data model.** A mapping already has one
  representation — the text `parseRemoteMap()` reads — and its line-numbered errors, the
  duplicate check, and "copy your map to another machine" all come from that. A second
  representation (JSON bindings in storage) would let the page and the text disagree, which
  is the exact bug class D36 exists to avoid. The writer lives in the package so a host
  cannot invent a line the parser would refuse.
- **Capture swallows every key on purpose.** While a person is naming a button, that button
  must not do its job: pressing the ring's `Escape` row during setup would stop the voice
  mid-sentence, and pressing a bound `m` would toggle the mute the person is not looking at.
  The alternative — feed the controller and the wizard both — means every setup press has a
  side effect. Escape is the one key kept, because a capture with no visible way out is a
  trap.
- **The page must be the focused window, and the wizard says so.** Keys go to the focused
  window, which is why a ring is a per-browser choice (D39). The 8-second re-ask names the
  two real reasons nothing arrives: another window has focus, or another tab holds the media
  button (the browser hands it to one tab at a time). Nothing can detect either reliably from
  inside the page, so the flow states the cause instead of showing a spinner forever.
- **No "act as this keystroke".** `mode <name>` already reaches every mode letter, and a fake
  keystroke dispatched into the DOM would be handled twice — once by the ring layer, once by
  the page's shortcut — which is the double-toggle the `owns()` guard was built to stop.
- **Why a step machine in its own module.** The confirmation, the re-bind prompt, the timeout
  and the storage write are the risky parts, and the repo's convention is that anything with
  decisions in it is a pure module a node test drives. The component only renders steps.
- **Open risk:** a real ring cannot be driven from a harness. The flow is verified with real
  `keydown`/`keyup` events and a real media-session callback; the mapping from a person's
  press to a captured code is verified only with the device in hand.

---

## Outcome

A ring button is named by pressing it. On **/ring**: **Name a button** → press → choose what
it should do, in words → short press or held → saved. Nothing is typed and no code is read out
of a log. The logger and the text map stay, with the map under **Advanced**, because a key that
has to be written by hand still sometimes has to be.

- `packages/remote` (1292 lines, 0 dependencies) gained the writer beside the parser:
  `writeRemoteMapLine()`, `removeRemoteMapLine()` and `renderRemoteMap()`. The map text stays the
  only representation of a mapping, so a binding cannot drop the buttons beside it and the two
  ways of writing a map cannot disagree about a press. 68 tests.
- The web host: `remote-learn.ts` (the step machine — no React, no DOM), `use-key-capture.ts`
  (a capture-phase listener that takes every press before the page or the ring sees it, plus the
  media-button hand-off), `remote-learn-form.tsx` (one step on screen and out loud), and the ring
  bridge, which routes a media button to the question while one waits. 333 web tests: 29 for the
  machine, 13 for the stored choice.
- The rules and the setup are written up in D39, `docs/ARCHITECTURE.md`, README §4 and a dated
  pass in `docs/VERIFICATION.md`. `AGENTS.md` counts 937 tests (web 333 · remote 68).
- Live evidence, Chrome on `/ring`, production build: a button named and bound to _voice on or
  off_, the map afterwards holding `KeyM mute` with its 12 earlier lines unchanged, `Escape`
  returning the page to rest, a modifier refused in words, and a media button named
  **Play/pause** by the page's single media-session claim — with no question waiting the same
  press runs `Play/pause → stop the voice`. No ring hardware was involved: to the page a keyboard
  press and a ring press are the same event, and the step from a worn button to a code is still
  only checkable with the device in hand.

### Notes

_Deviations from the plan, and what was left out._

- **The wizard does not claim the media session.** The plan had the capture window take
  `play|pause|stop` for its duration and hand them back. Handing them back leaves a press
  unobserved — the browser gives that button to one tab at a time — so the page keeps its single
  claim and routes the press instead (`captureMediaButton`). A side benefit: a media button named
  during setup is named by the same canonical code its map line is written against
  (`MediaPlayPause`), so the press that named it is the press that answers to it later.
- **No `remote-speech.ts`.** Each step is said through the page's existing `speak()` with the
  stored /voice settings and the page's language, rather than a second speech path with its own
  switch. One browser, one voice, one place to change it.
- **The picker is a `RemoteCommand` list in the host**, in the order the answers matter in an
  emergency (`stop-or-describe` first), with words from `describeCommand()`. `quit` is not
  offered: this surface refuses it, so offering it would promise a button the shared rules then
  reject — a typed map still accepts it, because a terminal can end a run. The package exports
  `REMOTE_ACTION_WORDS` for validation; the plan's per-row `state`/`surface` table is not
  exported, and `mapLineFor()` stayed private (one call site).
- **Signatures** are positional — `writeRemoteMapLine(map, code, command, hold)`,
  `removeRemoteMapLine(map, code, hold)` — rather than an options object per binding.
- **Test placement**: the web vitest project runs `test/**/*.test.ts` in a node environment, with
  no jsdom or React Testing Library, so the machine is covered by `apps/web/test/remote-learn.test.ts`
  and the components are not unit-tested; the browser pass is what says they render the step they
  are on. React components have no test coverage anywhere in this repo.
- **Deferred** (the unchecked box above): per-button "confirmed on this device". The notice works
  per profile — a shipped map is `status: 'assumed'` and says so — while per-button proof would
  store a second copy of what the wizard has seen, which is the thing this task set out to remove.
  A button the person named is its own proof, and the logger is there to check the rest.
- **Found while checking in a real browser** (`apps/web/test/remote-settings.test.ts` locks it
  now): the stored ring was followed through the `storage` event, which by design never reaches
  the tab that wrote it. On the page where the ring is chosen and a button is named, the page went
  on driving with the ring it loaded at mount — a new binding, a new profile and a new logger
  setting did nothing until a reload. Writing the choice now tells that tab too.
