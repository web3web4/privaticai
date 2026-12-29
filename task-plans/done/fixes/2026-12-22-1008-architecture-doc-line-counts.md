---
created: 2026-12-22 10:08
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Remove the line counts from docs/ARCHITECTURE.md: AGENTS.md forbids volatile numbers, and a script to keep them fresh would only guard a rule violation.'
issue:
pr:
---

## Context

`docs/ARCHITECTURE.md` §3 carries a measured line count in the preamble, in every per-tree
heading (for example `(8739 lines)`) and in a `Lines` column on every row of the module
map. `AGENTS.md` → "No volatile numbers in docs" forbids exactly this: a number that one
edited file invalidates, with nothing checking it against the code. A note in `notes.md`
proposed a script that recomputes every row and fails the Standards workflow when one is
stale. That would make every pull request that touches a source file also touch this
table, to keep a figure nobody decides anything with. The cleaner fix is to drop the
numbers and keep the part of the map that has value: one row per file and what it is
responsible for.

## Plan

- [x] Remove the `Lines` column from every module-map table and the counts from the section
      preamble and the per-tree headings. Keep the sentence that there is one row per
      source file, and the pointer to `VERIFICATION.md` §1 for tests.
- [x] Remove the line count after `types.ts` in section 2 (about line 135) and any other
      count of lines or files in `docs/` and `README.md`: search for `lines` and `files`
      next to a digit.
- [x] Run `pnpm format` (prettier owns table padding) and `pnpm lint:md`.
- [x] Check nothing reads the column: search `tools/`, `.github/` and the tests for
      `ARCHITECTURE.md`.
- [x] Remove the remaining measured source-size sentence from docs/DESIGN-DECISIONS.md, then repeat the live-doc count search and Markdown lint.

---

## Outcome

Removed the measured line and file counts from the live architecture module map:
the preamble, per-tree headings, `Lines` table columns and per-file numeric cells
are gone. The types contract no longer carries a measured size. Dated verification
counts remain in `docs/VERIFICATION.md`.

Removed two other live source-size measurements in `docs/DESIGN-DECISIONS.md`.
Verified formatting and Markdown lint, searched the tools and workflow paths for
references to the removed column, and ran the workspace quality gates. The
end-to-end demo smoke exited successfully.

### Review

2026-12-29 — Muhammad-Altabba — accepted.

- Removed the remaining "~110 fewer lines" source-size measurement.
- The live documentation search and Markdown lint pass.
