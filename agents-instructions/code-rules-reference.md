# Code Rules Reference

> Read this file before you change code in `packages/` or `apps/web`. The `D`
> numbers point to [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md).
> Read only the section you need.

## Modes

- `MODES` in `packages/core/src/vision/prompts.ts` is typed
  `Record<AssistMode, ModeSpec>`. `MODE_ORDER`, `MODE_BY_KEY`, CLI help, keyboard
  bindings, the tab cycle and the web mode picker are all derived from it (D15,
  D16).
- Adding a mode is exactly two edits: the `AssistMode` union and one `MODES`
  entry. Never add an `if (mode === …)` branch in a host.
- The picker shows the modes where the ring's buttons are
  (`apps/web/src/components/ring-layout.ts`, D41). That file fixes only the
  position of a control, never which mode is which. The pair a cell names comes
  from the map in force, so no DTO field carries it. A mode that no button carries
  is listed apart.
- `engine.describeNow(modeOverride)` does **not** change the standing mode and
  must not emit a `mode` event; only `setMode()` does (D26).
  `apps/web/test/session.test.ts` locks this.

## The conversation

- A spoken exchange is `packages/core/src/conversation/`, **not** an `AssistMode`
  (D42): no frame, no timer, nothing to de-duplicate. Do not add it to `MODES`,
  the prompt table, the tab cycle or the mode picker.
- A turn is answered over the `turn` SSE event, never in the `POST /api/talk`
  response, which carries only the turn's **state**
  (`apps/web/test/talk-routes.test.ts` locks this). `turns` rows are written only
  by `packages/history`, as text. No audio is kept.
- The microphone is recorded in the browser with `getUserMedia`, never
  `SpeechRecognition`, which streams audio to Google (D46).
- A speech model hears and a text model writes. The vision model does neither. An
  answer that fails the check is shown with its reason instead of being spoken.
- The ring's one microphone button is the composite `listen-or-send`, gated by
  `RemoteCapabilities.mic`. Whether a recording is open is per tab and lives in
  `RemoteAppState.recording`.

## The continuous session

- A room captioned into several languages at once is `ContinuousSession` in
  `packages/core/src/conversation/`, **not** an `AssistMode` (D47): not in
  `MODES`, the prompt table, the tab cycle, the mode picker or the ring.
- `SpeechSegmenter` cuts the room's audio into bounded segments on silence.
  Segments are processed one at a time in the order they were said, and the
  channels of one segment are answered in parallel. A bounded backlog drops whole
  segments and announces the gap.
- A running session must never make a Talk press come back `busy`.
- A room's variety is **declared** by the presenter, never detected (D49). A
  dialect is a declared rewrite into its standard variety with its own
  validation. A rewrite the model refused is shown as the room's own words with
  its reason and is never spoken.
- What a browser follows and whether it speaks is browser `localStorage`, never
  the settings file (D50).
- Captions are written only by `packages/history`, and answered only over the
  `session*` SSE events.

## The setup

- Precedence is **flag > stored > environment**, in both hosts (D36).
  `.env.local` is the first-run default. Once the page has stored a value it wins,
  and `PRIVATIC_SETTINGS=0` is the only way back to the environment.
- A flag the user typed must never be undone by a stored row. A flag that writes a
  field only through `apply` needs `marks` in the `FLAGS` table.
- Never store the Bearer token or the record path.
- Keep `--settings-clear` (the setup) separate from `--history-clear` (the
  record).

## The record

- Core only _emits_. The `analysis` event carries the `AnalysisRecord` (declared
  in `packages/core/src/types.ts`, `text: null` until the call resolves), and
  `packages/history` is the only writer of the SQLite file (D32).
- A host that records must `flush()` the forwarder before reading `count()`, and
  must turn every record failure into one warning line. A broken record never
  stops an analysis.

## Web host

- One page per question, each owning the settings for what it shows (D40):
  `/`, `/modes`, `/talk`, `/translate`, `/conference`, `/ring`, `/models`,
  `/voice`, `/record`, `/setup`, `/diagnostics`.
- Every page is a server `page.tsx` that renders a client board under
  `components/boards/`, and every board wraps its content in `<AppShell>`. The
  shell is a component, not a layout, because a client page cannot receive
  `children` from a layout. A board that forgets it silently loses the rail, the
  status line and the only live region. `apps/web/test/shell.test.ts` checks this.
- A control appears in exactly one place: `settings-cards.tsx` holds the card and
  the board that owns the feature renders it. The status line shows each
  setting's live value and links to the page that owns it (`StatusItem.href`), so
  reachability never costs a duplicated control.
- Every model choice is on `/models`, not on the page that uses the model (D53).
- Add a route in `nav.ts`, never in a board. It drives the rail, the `<h1>` and
  the page `metadata`. Each rail group answers one question: the screen, an
  activity, or this machine.
- `/talk` and `/translate` are the same conversation in two shapes: the desk page
  and the phone page, whose screen is split so the far speaker leads and whose
  sentence can be typed.
- `/talk`, `/translate` and `/conference` are the pages with a microphone control,
  and only the tab that holds one sends audio. The ring's microphone button works
  from any page.
- `/conference/<channel>` is the one page outside the shell: one language full
  screen, for a second screen. It takes no microphone, because `/conference` holds
  it.
- A ring is chosen per browser on `/ring`. The terminal takes `--remote`.
- Read live values from `stats`, not `settings`. `state.settings.*` is
  configuration captured at startup; `stats.*` is pushed with every event. A value
  the user can change at runtime must come from `stats`, otherwise the UI shows
  the startup value forever, for example a status chip stuck on "starting…". Those
  values are the `stats.runtime` block (`RuntimeDto` in
  `apps/web/src/shared/protocol.ts`, D34).
- `WebSession` keeps the startup config in a mutable `LiveConfig` and rebuilds the
  engine from it. `GET /api/sources` returns what the pickers need, each error
  beside its list. A new source must produce one frame before the old one stops,
  and a failed switch leaves the running source in place (D34).
- Every change on a page is written to the settings file. Only
  `PRIVATIC_HISTORY_DB`, the location of the record, is read at startup only.

## Arabic vowelling

- Engines: local `ichkil` (the default), `catt`, `kuwain`, and `llm` in Ollama.
  Only selected engines are called. Their marks vote, with the preferred engine
  resolving a missing strict majority; the original marks remain if it did not
  answer (D37).
- `tashkeel` (on or off) and `tashkeelSelection` are separate settings. Never add
  `'off'` to the engine.
- Hosts load and release local engines through `selectTashkeelEngine()`; they
  never branch on an engine name. A status read loads, starts and downloads
  nothing.
