---
created: 2026-12-22 10:08
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Test viewFor() in ring-pad.tsx: what a ring cell sends, shows and disables, so a cell the pad forgets cannot render as an inert button.'
issue:
pr:
---

## Context

The ring picker (`apps/web/src/components/ring-pad.tsx`) is how a person wearing the ring
sees and drives the product. `ring-layout.test.ts` locks the groups, positions and letters,
and `remote-controls.test.ts` locks the commands a control asks for. The line between them
is `viewFor(key, state)`: it turns one ring button into a name, a tooltip, a disabled state
and the action a press runs. Nothing tests it. `apps/web/test` runs `environment: 'node'`,
so a button the pad forgets to wire renders as an inert cell and every gate stays green.

`viewFor` is already a pure function of `(key, state)`, so no refactor is needed. The
earlier note proposed a new map-over-function design; that is not required.

## Plan

- [ ] Export `viewFor`, `CellState` and `CellView` from `ring-pad.tsx` (or move them to a
      `ring-pad-view.ts` beside `ring-layout.ts` if the `'use client'` file cannot be
      imported in the node lane). Keep the move free of behaviour change.
- [ ] Test: every `RING_GROUPS` key yields a view whose `onSelect` reaches the matching
      handler (`onSelect`, `onToggleRun`, `onToggleVoice` or `onMic`); no key yields a
      silent no-op.
- [ ] Test the disabled and accessible-name rules: a mode cell is disabled when the page
      is, the microphone cell follows `canListen` and `listening`, and every name holds the
      ring letters when the map binds the button.
- [ ] Test the "no ring chosen" case: the shipped keyboard map names the buttons.
- [ ] Run `pnpm --filter @web3web4/privatic-web test` and `pnpm typecheck`.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
