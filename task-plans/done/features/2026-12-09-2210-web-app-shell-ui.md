---
created: 2026-12-09 22:10
created_by: Strata (unsloth-q8_0)
---

## Context

PrivaticEye is shown at a hackathon (2 days) and the web host is the surface people see.
Today the web host is 3 pages (`/`, `/history`, `/settings`) and the work is buried in
collapses: health checks, the ring status and the keyboard hints are behind a `<details>`
labelled "Details" (`components/hud.tsx`), and the Arabic vocalisation, the ring map and the
record settings live on `/settings` — a different page from the sentence, the press and the
row they belong to. A judge cannot see what the product does or what it is configured with in
one look.

Decided with the user:

- **App shell + feature sections.** A persistent nav rail and an always-on status bar, one
  route per feature, each route showing its live state and its own settings next to it.
- **Polished dark product UI.** Keep the accessibility system (18/20 px root type, 44 px
  targets, visible focus, `aria-live`, high contrast — this is an accessibility product, and
  the look must not cost the bar). Add the brand wordmark, a spacing rhythm, a card system and
  status pills.
- **Both hosts.** The web app gets the shell; the terminal HUD gets the same product voice
  (brand line, the keyboard legend at start, the record state in the status line).
- **A pitch strip on Live** with the on-device promise and one action that makes the caption
  change by itself.

Constraints that shape the design:

- All state and commands come from `components/use-hud.ts`; layout components take plain data.
  Do not put state in a presentational component.
- Live values are read from `stats` / `stats.runtime`, never `state.settings` (AGENTS.md →
  "UI state").
- Modes are derived from `MODES`; a host never branches on a mode id. `session.ts` `modeList()`
  is already the source for `state.modes`.
- `/` stays a Root Layout page, so a client page cannot take `children`. Each page renders the
  shell itself (it is a plain component, so a server page can pass children to it).
- No redirects or aliases: `/settings` is replaced, not kept alongside (AGENTS.md →
  "No backward compatibility").
- **No DOM component tests here.** `apps/web` has no jsdom or testing-library dependency and
  adding one is a new devDependency. Per the repo's existing pattern, everything testable is
  kept in a pure module (`labels.ts`, `nav.ts`, the CLI HUD) and covered there.

## Plan

Routes after the change — every setting sits with the thing it changes:

| Route          | Nav             | Live view                                                             | Configuration in the same place                                                                                           |
| -------------- | --------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `/`            | **Live**        | brand strip + on-device line, camera, caption, Ask, mode bar          | Start / Stop, Describe now, **run every N s**, **hazard every N**, language + mute, voice pill, recording pill + link     |
| `/modes`       | **Modes**       | one card per mode from `state.modes` (label, key, hint), one active   | the Ask question box + Describe now, **dedup** (it only makes sense next to the mode that repeats)                        |
| `/record`      | **Record**      | recording on/off + file + count, newest rows, full browser + detail   | **record** toggle, **rows to keep** (`history_limit`), the flush rule as a note                                           |
| `/voice`       | **Voice**       | what `speechSynthesis` will actually do, voice list, last error       | **mute**, **language**, **voice / rate / pitch**, **Arabic vocalisation** + auto, the language × model table              |
| `/ring`        | **Ring**        | live status while worn: keyboard, profile, burst, taps, held, cues    | the whole ring map (profile, burst, taps, held, cue level, log level, capture, test map, starter, clear) + the key legend |
| `/setup`       | **Setup**       | what the engine runs with now, env precedence, restart state          | **endpoint**, **model**, **camera / device** + reload, **record file**, reset to env, apply & restart                     |
| `/diagnostics` | **Diagnostics** | health checks with durations, last error, connection state, debug log | nothing — read-only, it points at Setup and the env file (D29)                                                            |

- [x] **Primitives first**: new `components/ui.tsx` with the controls that are duplicated today
      (`Section`, `Field`, `TextInput`, `NumberInput`, `SelectInput`, `RadioCards`, `Action`,
      `pending`, `errorText`, `join`, `summary` move out of `settings-form.tsx`), plus `Pill`
      and `Card`. `components/controls.tsx` keeps the handlers and uses them.
- [x] `components/app-shell.tsx` (client): brand block + `NAV` rail + the `StatusBar` + the main
      region; `usePathname()` for the active item. `nav.ts` gains the section list; `nav.tsx`
      keeps only the mobile link row it still needs, or is folded into the shell.
- [x] `components/status-bar.tsx`: the always-on line — source, mode, model, latency,
      frames/descriptions, record, speech, last error, connection. The strings come from new
      pure helpers in `components/labels.ts` (testable), the JSX stays thin.
- [x] `components/pitch-strip.tsx` on Live: wordmark, one slogan from `docs/BRANDING.md`, the
      three true claims (runs on this machine · no account · one short sentence), and one button
      that makes the caption move by itself: when `stats.runtime.source` is already a `demo:`
      source the button is "Describe now", otherwise "Switch to demo camera" (`setSource('demo')`
      → `describeNow()`). The choice comes from a pure `demoActionFor(source)` helper.
- [x] Live page (`/`) composes: shell, pitch strip, camera + caption, Ask + Describe now, mode
      bar, run controls (interval + hazard), voice pill. `hud.tsx` shrinks to that composition.
- [x] `components/mode-cards.tsx` for `/modes`, built from `state.modes`; selecting a card calls
      `setMode`, `ask` shows the question box (the Ask card stays on Live too — a blind user's
      hand stays on the caption screen).
- [x] `components/record-page.tsx` for `/record`: the `Record` toggle and `history_limit` next to
      the rows they produce, then the existing `HistoryBrowser`. `history-panel.tsx` and
      `frame-view.tsx` re-point their `/history` and `/settings` links at `/record`.
- [x] `components/voice-page.tsx` for `/voice`: mute + language + voice/rate/pitch + tashkeel +
      the language option table, all in one card flow. Reuses `VoiceSettings` from
      `controls.tsx` (the `speechSynthesis` probing stays there).
- [x] Ring page (`/ring`): the live `RemotePanel` status on top, the key legend, then
      `RemoteSettingsForm` (moved out of `/settings`), and the caption from `useHud` so a press
      visibly does something.
- [x] Setup page (`/setup`): the server half of today's form — camera, model, endpoint, record
      file, env precedence, reset, apply & restart — with `useHud` for the live runtime instead
      of a one-shot server render.
- [x] Diagnostics page (`/diagnostics`): `HealthPanel` with an explicit Refresh button (it is no
      longer hidden in `<details>`), the last error, the connection state + Reconnect, and the
      debug log. Keep the background health check rule from `docs/VERIFICATION.md`.
- [x] `globals.css`: the shell classes (rail, sticky status, cards, pills, section headers,
      active nav), and fix the two dead classes found in the read — `text-danger` on
      `remote-panel.tsx` (the theme defines `--color-error`) and `rounded-control` on
      `history-panel.tsx` / `history-browser.tsx` (the theme defines only `--radius-card`).
- [x] `packages/cli/src/ui/hud.ts`: brand line in `banner()`, the keyboard legend printed once
      at start, and `rec <n>` / `rec off` in the status line (`HudStatus` gains `recorded`,
      `main.ts` fills it). The transcript wording a screen reader reads back stays untouched:
      `nothing to report`, `no usable answer`, `same as before`, `mixed-script answer`.
- [x] Docs in the same change: README route table + the "settings file" paragraph, the
      `apps/web` bullet in AGENTS.md, the "`<details>` hides the Environment panel" gotcha in
      AGENTS.md and `agents-instructions/gotchas-reference.md` (it stops being true), and the
      DOM probes in `docs/VERIFICATION.md` §10f that name "Details", "Voice settings", `tab=` and
      `/settings`.
- [x] **Check all existing tests and docs affected — update and retest**: `pnpm test`, then
      grep for `Details`, `/settings`, `/history`, `Voice settings` in `apps/web/test`,
      `docs/` and `README.md`.
- [x] **Check all existing features are still accessible from the new location** — the feature
      checklist is the table above; every control on today's `/settings` and every panel on
      today's `/` must appear in exactly one place.
- [x] **Add or update tests for new and changed behavior**: `apps/web/test/shell.test.ts` for
      the nav list (every route once, unique labels), `demoActionFor` and the status-bar
      derivations; extend `packages/cli/test/hud.test.ts` for the new status fields and the
      legend.
- [x] **Validate the change against the real system**: `pnpm build`, start the web host, and
      visit all seven routes in the in-app browser at desktop and phone width; confirm a mode
      change, an Ask, a mute, a record toggle, a ring map save and a health refresh each work and
      that each one is on the page that shows its effect. Check `ps` for leftover processes.
- [x] **Record the outcome against the original objective** — including what is still missing
      for the demo day.
- [x] **Move completed work** to `task-plans/done/features/` and update the backlog index line.

## Validation

- `pnpm typecheck` · `pnpm build` · `pnpm test` · `pnpm lint` · `pnpm format` · `pnpm lint:md`
- `pnpm run once -- --demo --plain --mute` for the CLI change, plus one live
  `--demo --duration 12 --interval 1 --mute` to see the new HUD.
- Web host: `curl -s localhost:3000/api/state`, and a browser pass over `/`, `/modes`,
  `/record`, `/voice`, `/ring`, `/setup`, `/diagnostics`.

## Outcome

The web host is seven pages inside one shell, each page owning the settings for what it
shows. Nothing is behind a collapse, and every control appears in exactly one place. The
terminal keeps one screen with the same voice.

- `components/app-shell.tsx` draws the brand, the always-on status line, the nav rail, the
  page title and the notice list. `nav.ts` names the seven routes and feeds the rail, each
  `<h1>` and each page's `metadata`. `status.ts` derives the status pills from
  `stats.runtime` in a fixed order. `ui.tsx` holds the primitives and `settings-cards.tsx`
  the setting cards; a board borrows a card, it does not rebuild one.
- `/` Live, `/modes`, `/voice`, `/record`, `/ring`, `/setup`, `/diagnostics`. `/settings`
  and `/history` are replaced, not aliased, and `hud.tsx`, `nav.tsx`, `page-header.tsx` and
  `settings-form.tsx` are gone with them.
- The CLI banner prints the brand line and the keyboard legend once; the status line ends
  with `rec <n>` or `rec off`. The transcript a screen reader reads back is byte-identical
  to before.
- Type size, target height, contrast, `aria-current` and the single live region per page
  were read out of the built page: `docs/VERIFICATION.md`, "Web app-shell UI pass deltas
  (2026-12-09)".
- 871 tests. `apps/web/test/shell.test.ts` holds the route table, the shell-per-board rule,
  the live-region rule and the status-bar derivations; `packages/cli/test/hud.test.ts` the
  HUD status line and the legend.

### Notes

- **No `Reconnect` button.** The plan listed one on `/diagnostics`. `use-hud.ts` has no
  reconnect and `EventSource` reconnects by itself, so the button would only reload the
  page. The health `Re-check` was exercised instead.
- **Names moved from the plan.** The pure status derivations live in `status.ts` rather
  than `labels.ts`; `pitchActionFor` rather than `demoActionFor`; the pages are
  `components/boards/*.tsx` rather than `mode-cards.tsx` / `record-page.tsx` /
  `voice-page.tsx`, so every route file reads the same way.
- **The status line carries the ring** (`Ring R1`), which README and both architecture docs
  already described. The CLI keeps the remote in its banner instead: on the command line it
  is a flag chosen at start, in the browser each tab picks its map while it runs.
- **Measuring the page found four things the compiler could not.** `step={0.5}` on a number
  input with `min={0.2}` made every whole second an invalid value, so the browser refused to
  submit the timing form — now `step="any"`. A caption spoken in Arabic had no `lang` or
  `dir` on the live region, so a screen reader used the page's language — `CaptionCard` sets
  both. Range inputs and checkboxes were below a workable touch target. Status-pill labels
  at `0.72em` fell under the size a low-vision reader needs — now `0.8em`. The first two
  fixes are in `settings-cards.tsx` and `caption-card.tsx`; the last two are element-level
  rules in `globals.css`.
- **Phone width is read from the CSS, not measured**: the browser tool used here has no
  viewport emulation. Below 900 px the shell is one column, the rail is a horizontal strip,
  and the status values share the header width with `flex-wrap`. Opening the page on a real
  phone before the demo is the one check left.
- **Parked, outside this task** (`todo/scratch.md`): changing the language leaves
  `document.documentElement.lang` at `en`; only the caption carries `lang` and `dir`.

### Review pass (2026-12-10)

Re-checked end to end in a real browser and in the code paths the web tests do not reach.
The structure held; the running page did not. Six defects, all fixed and now covered: the
keyboard handler stole `Tab` and keys from focused controls, a refused frame could not
stay on screen, `Looked · said` never moved while the record was off, `aria-hidden` hid
the card's own explanation, key hints rendered at 11–12 px, and nothing tested what the
engine tells a subscribed page. The timing card was on two pages, `AskBox` rendered twice
on `/`, and `tagline()` was dead.

- Review with the evidence and the audit findings that did not reproduce:
  `task-plans/done/analysis/2026-12-10-1124-app-shell-ui-review.md`.
- New measurements: `docs/VERIFICATION.md`, "App-shell UI review pass deltas
  (2026-12-10)" — the cold page per route, the keyboard probe matrix, and the
  "Not spoken" card for all three mixed-script outcomes, read from the live DOM.
- 880 tests (web 291).
