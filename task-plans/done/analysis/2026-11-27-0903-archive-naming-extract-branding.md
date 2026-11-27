---
created: 2026-11-27 09:03
created_by: Copilot (GPT-5.x, Copilot SDK in VS Code)
---

## Context

`docs/NAMING.md` mixed two things with very different shelf lives. Part 1 is a
_dated research record_: candidate names, the availability probes (RDAP/DNS/
npm/PyPI, measured 2026-11-26) and the reasoning that picked `PrivaticEye`.
Part 2 is the _live brand system_: the AI⇄Eye naming rule, slogan rules, voice
rules, brand vocabulary. Keeping both in a top-level live doc meant the live
half was buried under a pile of evidence that goes stale on purpose, and any
future reader risked acting on stale availability tables.

The ask: move the historical part under `docs/archive/` (or `task-plans/done/`)
and keep only the parts that need to stay under `docs/` — the branding hints
and directions.

## Plan

- [x] Move the file with `mv`: `docs/NAMING.md` → `docs/archive/NAMING.md`
      (`docs/archive/` created; first member)
- [x] Mark the archive copy as archived: header block with date, reason, and a
      pointer to the live doc; explicit "do not edit the branding half here"
      notice under the Part 2 heading; "history kept here" row updated
- [x] Fix the archive copy's relative links (`./DESIGN-DECISIONS.md` → `../…`,
      two occurrences) — moving a file a level deeper silently breaks them
- [x] Extract the still-live content into `docs/BRANDING.md`: the AI⇄Eye
      interchange rule + per-surface name table, trademark cautions, the
      currently-mintable names, Tier A/B slogans, voice rules, brand
      vocabulary, accessibility copy rules, assist modes as brand assets
- [x] Drop from the extracted copy everything that is measurement rather than
      direction: the availability tables and their "as of" dates. The rule
      "re-run the probes before acting on a name" is kept; the numbers are not
- [x] Update every referrer: `README.md` docs table, `AGENTS.md` documentation
      map, `docs/HANDOVER.md` header
- [x] `pnpm exec prettier --write` the touched files, then `pnpm format:check`
      and `pnpm lint:md`
- [x] Reference sweep: no live doc points at the old `docs/NAMING.md` path

## Rationale

_Why `docs/archive/` rather than `task-plans/done/`: `task-plans/` is the
work-tracking lifecycle for tasks, and the naming study is a reference record
about the product, not the residue of a task. A future reader looking for
"where did the name come from" looks in `docs/`, and `docs/archive/` keeps it
findable while signalling "do not treat as current". The same split already
governs `task-plans/done/analysis/`: that folder may reference the archive but
is not where the record lives._

_Archive, don't delete: the availability evidence is the only reason
`PrivaticEye` was chosen over six alternatives, and the RDAP method
documented in the appendix (a 404 means unregistered, which is *not* the same
as registrable) is worth keeping for the next naming decision._

## Outcome

`docs/archive/NAMING.md` is now a clearly-labelled historical record, and
`docs/BRANDING.md` is the single live doc for naming and copy direction: the
AI⇄Eye rule and which name goes on which surface, the trademark cautions, what
is safe to mint today, the slogan tiers, voice and accessibility copy rules.
The three referrers (`README.md`, `AGENTS.md`, `docs/HANDOVER.md`) list both
files with their roles spelled out, so nobody has to guess which is current.

### Notes

Prettier reformatted the new `docs/BRANDING.md` tables; `format:check` and
`lint:md` are green over all 20 markdown files after the pass. The archive
copy's branding half is intentionally left in place as the historical source
text rather than gutted — it is the provenance for `BRANDING.md`, and the
notice under its heading says it is superseded.
