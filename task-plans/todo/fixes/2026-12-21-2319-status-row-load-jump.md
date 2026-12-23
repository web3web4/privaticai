---
created: 2026-12-21 23:19
created_by: 'strata-unsloth-q8_0'
summary: "Re-measure the load-time jump and reserve the status row's height before the first snapshot; chip existence stays static (hydration rule)."
issue:
pr:
---

## Context

The served header contains two chips (`Engine`, `Link`); the hydrated one contains up to
nine. The header grows from one row to four and the body moves down — measured 0.31–0.34
CLS on every page and 0.56 on `/diagnostics`, and on the HUD the grid moves about 210 px
with the stats `dl` and the record `details` involved, with no hydration error in the
console. The same render has a second, quieter problem: a chip whose _existence_ depends on
`stats.runtime.talk.open` is a hydration mismatch waiting on a prerendered route — the rail
fell into it and fixed it with static rows (`railSections()`, D40); the status row has not.
Files: `apps/web/src/components/status-bar.tsx` and `status.ts`, `app-shell.tsx`,
`globals.css`.

Low priority. The figures date from 2026-12-09 (`docs/VERIFICATION.md`), and the rail fix
since then may have changed them. The first step is the re-measure: if the jump is gone or
small, close the card with the numbers instead of doing the CSS work.

## Plan

- [ ] Re-measure first (the figures above predate the rail fix): `layout-shift` with
      `buffered: true` on every route, both `PRIVATIC_TALK` states, dev and production build;
      write the fresh numbers into `Outcome` before touching CSS.
- [ ] Reserve the chip row's height in CSS before the first snapshot arrives — a
      `min-height` per breakpoint, the safe shape. Do not render text the server does not
      have: client-only text is the hydration mismatch the rail already fell into.
- [ ] Apply the prerender rule to the status row: a chip's existence comes from the static
      `NAV`-shaped list, and the live `stats` value changes only its text and class; or
      render the chip row after the first snapshot. One of the two, not a mix.
- [ ] The HUD jump on `/`: diff the served HTML against the first client render. If web
      fonts grow the header, the fix is `size-adjust` or preloading those faces; if the
      stats `dl` or the record `details` move, they get the same reservation treatment.
- [ ] Accept: a production-build re-measure at CLS at or near zero on every route, recorded
      before-and-after in `Outcome`; `apps/web/test/shell.test.ts` stays green.
- [ ] No route is made dynamic to dodge this — prerendered routes stay prerendered.

---

## Outcome

[What was done and why, concisely. Filled before the work moves to review/]
