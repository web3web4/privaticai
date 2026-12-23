---
created: 2026-12-22 10:08
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'One run with the ring in hand: is a held press reachable, and do the gear-back and top-C buttons arrive as the profile says (iCade pairs)?'
issue:
pr:
---

## Context

`r1-keys` is `status: 'confirmed'` for its codes, but two things about it were never
measured on the device. Both need the ring in hand, and one run settles both, so they are
one card.

1. **A held press.** A held `L` `V` is the only button that interrupts speech. A hold is
   timed between the ring's own two letters, so it works only if the second letter waits
   for the finger (`docs/RING-MAP.md` → "How long a press may take").
2. **Two pairs that disagree with iCade.** The ring's keyboard mode is reported to speak the
   ION iCade protocol. Eight of the ten pairs in `R1_KEYS` (`packages/remote/src/profiles.ts`,
   `docs/RING-MAP.md`) match it. `X` `Y` (gear back, `guide`) and `Z` `T` (top C, `ask`)
   do not: iCade pairs `X`/`Z` and `Y`/`T` (Linux `drivers/hid/hid-icade.c`). If the ring is
   true iCade, each press opens one pair and closes with half of the other, both end as
   `pair-incomplete`, and `guide` and `ask` never fire from the ring.

The second item matters most: it could mean two of the seven modes cannot be reached from
the ring at all.

## Plan

- [ ] Run `pnpm build`, then `node packages/cli/dist/main.js --remote r1-keys --remote-log all --plain`
      with the ring in keyboard mode. Press each of the ten buttons once, short, and write
      down the letters and stamps. Check the `ps` clean-up from `AGENTS.md` afterwards.
- [ ] Hold `L` `V` for a second. If the two letters share a millisecond, lower
      `longPressMs` in `DEFAULT_TUNING` and change the promise in `docs/RING-MAP.md`.
- [ ] Press gear-back and top-C. Compare the letters with `X` `Y` and `Z` `T`. If they are
      the iCade pairs, correct `R1_KEYS`, its tests and `docs/RING-MAP.md` (diagrams and
      table) in the same change.
- [ ] Whatever the result, name iCade in `docs/RING-MAP.md`, the profile comment and
      `docs/DESIGN-DECISIONS.md` D39, and say in `RING-MAP` that iCade letters depend on the
      host keyboard layout (German against US).
- [ ] Record the measured letters and stamps in `Outcome`, not in the live docs.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
