---
created: 2026-12-10 23:09
created_by: Claude (Sonnet 4.5, OpenCode)
---

## Context

The app has seven modes and shows them as one row in `MODE_ORDER`. A person wearing the ring
finds its buttons by touch in three groups — the gear's four directions, three buttons of the
two-by-two top surface, and the two front buttons — so matching a label on screen to a button
means counting around the ring. `docs/RING-MAP.md` already draws the ring; the pages do not.
For a pitch, the audience and the wearer should read the same picture.

Chosen with the user: the arrangement goes on **both** /Live and /modes; a button shows its
label only, with the ring's two letters as the tooltip and in the accessible name; the three
buttons that are not modes (start or pause `J` `N`, the sentence `L` `V`, the reserved `O` `G`)
appear where they sit, the first two working, the third present and disabled.

## Plan

- [x] `apps/web/src/components/ring-layout.ts` — the ring's physical arrangement as data: three
      groups (gear diamond, top surface two by two, front pair), each cell naming the control it
      holds and the codes the keyboard map sends there; plus the codes to show for the map in
      force, and the list of modes the arrangement does not name.
- [x] `apps/web/src/components/use-remote.ts` — expose the controls of the map in force, so a
      cell can name the letters this browser's map really sends.
- [x] `apps/web/src/components/ring-pad.tsx` — the pad: groups labelled, cells placed by
      position, visible text = the mode label, `title` and `aria-label` carry the ring's letters,
      the run and voice cells call the page's own actions, the free cell is disabled with its
      reason.
- [x] `apps/web/src/components/mode-bar.tsx` — deleted: the `/Live` picker is the pad, so no bar
      is left to render through it.
- [x] `apps/web/src/components/boards/modes.tsx` — the same arrangement, cards that keep the
      hint, plus a group for any mode the arrangement does not name.
- [x] Tests (`apps/web/test/ring-layout.test.ts`, plus the shell test's invariants): the seven
      modes are placed exactly once and are the modes `R1_KEYS` binds; the letters follow the map
      in force and a map that binds no mode shows no letters; every mode core knows ends up on
      screen, placed or extra; only the front circle is unbound.
- [x] Browser pass on a production build: both pages render the three groups in the diagram's
      positions, a press of a pad cell changes the mode, the run cell starts and stops the loop,
      the front cell toggles this tab's voice, the reserved cell takes no focus.
- [x] Docs in step: `docs/RING-MAP.md`, `README.md`, `docs/ARCHITECTURE.md` and
      `docs/VERIFICATION.md` say the pages draw the ring.
- [x] `task-plans/todo/backlog.md`: the P1 bullet this artifact replaces is gone; the three
      wordings it carried that this pass did not take are kept as one smaller item.
- [x] Gates: `pnpm typecheck`, `build`, `test`, `lint`, `format`, `lint:md`,
      `pnpm run once -- --demo --plain --mute`.

## Rationale

_If needed — for reviewers_

**No protocol change.** `task-plans/todo/backlog.md` suggested carrying the pair letters in
`ModeDto`. The ring choice is per browser (`localStorage`, not `settings.db`), because keys go to
whichever window has focus, so the server does not know which map drives this page and a DTO
field would state the wrong thing for the second tab. The letters therefore come from the map
this browser already resolved (`remoteControls()` in `packages/remote`), and `ModeDto` stays as
it is.

**The arrangement is the web host's.** Which physical button is which direction is a fact about
one device, and only the pages show it, so it lives in `apps/web`. The app's mode list stays the
source of what a mode is called and what order `mode-next` walks; the layout reorders nothing. A
mode added in core that no ring button names still gets a cell, in a group that says so — the
rule the current cards already follow.

**Letters follow the map in force, the position does not.** With `r1-keys` the gear's forward cell
shows `W` `E`. With someone's own map the same cell shows whatever pair that map binds to
`find`, and no letters at all if it binds nothing, because the layout is a picture of the ring
and the pairing is data.

---

## Outcome

Shipped. `/Live` and `/modes` draw one ring instead of a row of seven buttons, and the bar under
the picture is the same ten cells as the page that explains them.

| File                                                    | Change                                                                                                |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `apps/web/src/components/ring-layout.ts`                | new: three groups with each cell's position, `ringLetters()`, `modesWithoutAButton()`                 |
| `apps/web/src/components/ring-pad.tsx`                  | new: the pad — one component, a compact form for `/Live`, the roomy form for `/modes`                 |
| `apps/web/src/components/mode-bar.tsx`                  | gone — nothing imports it                                                                             |
| `apps/web/src/components/boards/live.tsx` / `modes.tsx` | render `RingPad` in place of the bar and the cards; everything else each page held stays where it was |
| `apps/web/src/components/use-remote.ts`                 | `controls` on the head state: the controls of the map this browser resolved                           |
| `apps/web/test/ring-layout.test.ts`                     | new: 13 tests — the seven pairs match `R1_KEYS` one to one, positions, letters per map                |

A cell holds its label. The pair and the keyboard key are in the accessible name
(`Find door, ring W then E, key f`) and the tooltip (`Ring W then E · key f`), which is what the
requirement asked for and keeps a `140 × 84` cell legible. The `O` `G` cell says `Reserved`, is
`disabled`, and takes no focus, so a stray press there cannot reach a page shortcut.

The `J` `N` cell is `Start` / `Stop` against `stats.running`, and the `L` `V` cell is this tab's
voice switch, because a button in the ring's place that does nothing would be a lie about the
page. Its tooltip states what the ring does there — a short press pauses the sentence, a held
press ends it — so the cell does not promise the ring the behaviour of the page.

### Notes

- **Geometry, measured not looked at**: a production build at 1104 × 832. On `/Live` the gear's
  group is 440 px with cells at x 150, then 0 and 300, then 150 — a diamond — the top surface is a
  two-by-two 290 px block at x 0 starting under it, and the front is one 140 px column at x 310,
  beside the surface rather than under it. `/modes` is the same shape at 210 × 132. `Column`
  carries the old `minmax(92px, 140px)` and `minmax(150px, 210px)` bounds and each group is
  `min-w-0`: without a bound, `grid-template-columns: repeat(2, 1fr)` took the content's minimum
  and the front row stretched to 606 px, which pushed the front under the top surface. A
  `1fr` column is `minmax(auto, 1fr)`, so a wide label could break the picture. The same
  reasoning gave every cell a height floor: a grid row grows only to the tallest cell of its
  own group, so the front pair rendered 140 × 55 next to a top surface of 140 × 84, which read
  as a smaller button rather than a different place on the same ring. Both floors clear the
  44px target.
- **Input**: the in-app browser's synthetic pointer input fails on this build
  (`DOM.getNodeForLocation … No node found at the given coordinate`), so presses were made through
  `el.click()` and a focused `Enter`, and the a11y facts were read from the DOM. Measured effects:
  a mode cell moved `mode` in `/api/state` and its own `aria-pressed`; the run cell flipped
  `stats.running` and its label; the voice cell flipped the stored `speak`. A real finger on a
  real ring is still to be tried.
- Nothing moved between the two pages: `/Live` keeps the picture, its sentence, the question and
  the newest rows, `/modes` keeps the pace and the repeat rule. What changed is the control — the
  row of mode buttons is gone from both, so `/modes` no longer has cards to hold a `now` badge on,
  and the roomy form carries it instead.
- Test total moved 997 → 1010 (web 339 → 352); `AGENTS.md`, `README.md` and the architecture
  module map were updated with it, along with the two rows that still described the old `/modes`
  cards and the deleted `mode-bar.tsx`.
- Kept as one backlog item, because they are wordings rather than this screen: the status chip
  that reads `Ring R1-KEYS`, `describeCommand()`'s "start the camera" against the docs' "start the
  app", and `R1_KEYS.summary`, which describes the stick's mode instead of telling a person to
  set it.
- `pnpm lint:md` is clean. It reported two issues for part of this pass, both in
  `epo-filing/GUIDE.md`, a folder another process added while this was in flight; that folder is
  excluded locally and is no longer linted.

## Verification

All on the current tree, after the last edit.

```text
pnpm typecheck          10/10 successful
pnpm build              6/6 successful
pnpm lint               clean
pnpm format:check       clean
pnpm lint:md            0 issues, 56 files
pnpm test --force       1010 passed, 0 failed (web 352 · core 339 · cli 173 · remote 110 · history 22 · settings 14)
node packages/cli/dist/main.js --demo --once --plain --mute   exit 0
```

The screen, production build (`next start`), in the in-app browser at 1104 × 832:

- `/Live`: ten cells, all 140 × 84. Gear group 440 px, cells at x 150 → 0 and 300 → 150, the
  diamond; top surface a two-by-two 290 px block at x 0; front one 140 px column at x 310,
  level with the surface.
- `/modes`: the same ten positions at 210 × 132, every cell the same height, including the
  two front ones after the height floor.
- Names `Find door, ring W then E, key f`; tooltips `Ring W then E · key f`; the `O` `G` cell
  is `disabled` and stays out of the tab order; `now` shows only on `/modes`.
- Pressed: a mode cell moved `mode` in `/api/state` and its own `aria-pressed`; the run cell
  flipped `stats.running` and its `Start` / `Stop` label; the voice cell flipped the stored
  `speak`. Mode, running and voice were put back afterwards, and both pages logged no console
  error.
- Real pointer input is unavailable in this browser (`DOM.getNodeForLocation … No node
found`), so presses went through `el.click()` and a focused `Enter`.

`docs/VERIFICATION.md` holds the same evidence with the full numbers, and the shipped map
(`packages/remote/src/profiles.ts`) needs no change: all ten of its pairs are already drawn.

Two cross-reference lines were added to `docs/RING-MAP.md` afterwards, on request, because the
rewrite of that file had dropped them: a browser keeps the map choice per tab while the terminal
takes `--remote`, and everything the ring does is also a keyboard key — with the keyboard
reaching mute, the camera and the model, which no button carries.
