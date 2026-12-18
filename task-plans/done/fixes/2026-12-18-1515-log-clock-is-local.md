---
created: 2026-12-18 15:15
created_by: GitHub Copilot (Copilot SDK in VS Code)
summary: Log timestamps print UTC while the HUD prints local time; one shared local-time stamp in core.
---

## Context

Both log sinks stamp a line with `new Date().toISOString().slice(11, 23)`, which
is UTC: `packages/core/src/logger.ts` (the console sink a host does not replace)
and `packages/cli/src/logger.ts` (the coloured terminal line). The HUD beside
them prints local time. `docs/VERIFICATION.md` records the mismatch as an
observation from a live run. A user comparing a log line with the HUD clock reads
two different times and cannot tell which one is real — and the machine's clock
is the one they trust.

Nothing parses the stamp: the web host forwards the record's text, not the stamp,
and no test asserts on it.

## Plan

- [x] One `logTimestamp()` in `packages/core/src/logger.ts` that returns a
      `HH:MM:SS.mmm` stamp in the machine's local time, exported with the logger.
- [x] Use it in the core console sink and in `packages/cli/src/logger.ts`, so the
      two hosts cannot drift apart again.
- [x] Test the format and that it follows the process time zone (set `TZ` in the
      test rather than assuming one).
- [x] Note the change in `docs/VERIFICATION.md` as a new dated line rather than
      rewriting the dated observation.
- [x] `pnpm typecheck`, `pnpm test`, `pnpm run once -- --demo --plain --mute`.

## Rationale

Local, not UTC-with-a-suffix: the stamp's only reader is a person looking at the
terminal next to their own clock, and the record of what happened keeps real
epoch timestamps. Putting the helper in core is what keeps the CLI and any future
host honest; it stays dependency-free.

---

## Outcome

`logTimestamp()` is in `packages/core/src/logger.ts` and exported from the package index beside the
other logger exports. It returns `HH:MM:SS.mmm` from `getHours()`/`getMinutes()`/`getSeconds()`/
`getMilliseconds()`, so the stamp is the machine's wall clock. `consoleSink` uses it, and
`packages/cli/src/logger.ts` imports the same export for its coloured line — one clock, two hosts.
The record is untouched: `analysis` rows keep real epoch timestamps.

`packages/core/test/logger.test.ts` locks the zero-padded format and proves the zone dependence by
setting `TZ`: one instant stamped in `UTC`, `Asia/Riyadh` and `America/Los_Angeles` gives three
different stamps. A live `--plain` run stamped `16:01:19.907` while `date` read `16:01:11` a few
seconds earlier, and the coloured HUD run stamped `16:01:29.559` against a wall clock of
`16:01:29`. `docs/VERIFICATION.md` gained a dated section at the top with those captures; the older
dated section that recorded the UTC mismatch keeps its wording because it is a record of what was
observed that day.

`pnpm typecheck`, `pnpm test` and `pnpm run once -- --demo --plain --mute` are green.

### Notes

- The web host needed no change: it does not render its own stamp, it forwards the record's text.
- `logTimestamp()` takes an optional `Date` so the test can stamp a fixed instant. The sinks call it
  with no argument.
