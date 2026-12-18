---
created: 2026-12-18 15:15
created_by: GitHub Copilot (Copilot SDK in VS Code)
summary: Record rows show model text in an untagged language; the hazard help hint promises repeats are spoken when the deduper drops them.
---

## Context

Two findings from `task-plans/todo/scratch.md`.

1. The scratch entry asks for `document.documentElement.lang` to follow the
   spoken language, on the theory that a screen reader then reads the nav rail in
   the right language. That premise is wrong: nothing in `apps/web` is localized —
   `nav.ts`, the status line, every card title and every label are English
   strings in the source. Tagging the document `lang="ar"` would announce the
   English chrome as Arabic and fix nothing.

   The real gap is the opposite end. The caption card, the discarded card and the
   two lines of an exchange each carry `lang`/`dir` because they hold model text.
   The record rows hold the same model text and carry neither: `HistoryPanel`
   (`NewestRow`, `OlderRows`) and `HistoryBrowser` render `entry.text` with no
   language, even though `HistoryEntryDto.language` already carries the code the
   row was written in. So a person on `/` or `/record` who switches to Arabic gets
   the live sentence read correctly and every stored sentence read as English.

2. The hazard mode's help hint reads `urgent obstacle warnings only`. The engine
   checks a hazard caption through the deduper with the "high priority" exemption,
   which means an _identical_ warning is not repeated — a fact a user only
   discovers by being surprised that the second identical warning was silent. The
   hint is the only text that describes the mode in `--help` and in the web mode
   picker, and it is generated from `MODES`, so one string fixes both hosts.

## Plan

- [x] Tag each record row's text with the language the row was written in:
      `lang` plus `dir` on the sentence in `HistoryPanel` (`NewestRow`,
      `OlderRows`) and in `HistoryBrowser` (the summary line). Direction comes from
      the language set the server sends (`rtlLanguages(hud.languageChoices)`), the
      same source the caption card and the exchange use — no second table.
- [x] Pass that set down from the boards that render these components; the
      components keep working when the language is unknown (an untagged row is the
      behaviour today, not a crash).
- [x] Reword the hazard `hint` in `packages/core/src/vision/prompts.ts` so the
      help text says an identical warning is not repeated. `helpText()` and the
      web picker are generated from the table, so no host changes.
- [x] Check nothing locks the old hint string (`apps/web/test/labels.test.ts` and
      the mode tests rebuild `ModeDto` from `MODES`, they do not pin the wording).
- [x] `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`,
      `pnpm run once -- --demo --plain --mute`.

## Rationale

Per-element `lang` is the correct mechanism the codebase already uses everywhere
else for model text, and it is the only mechanism that can be right here: a page
mixes English chrome with rows in four languages, so one document-level value
cannot describe it. `docs/DESIGN-DECISIONS.md` D40 keeps server HTML and client
HTML identical; a `lang` attribute computed from row data is deterministic on both
sides, unlike a runtime mutation of `<html>`, which is why the scratch suggestion
would have risked a hydration mismatch as well as being wrong.

---

## Outcome

`apps/web/src/components/labels.ts` now answers the direction question once for the whole host:
`languageDirections(hud.languageChoices)` returns a `LanguageDirections` map from language code to
`'rtl'`/`'ltr'`, and `rowTextTag(language, directions)` returns the `lang`/`dir` props for one row.
`HistoryPanel` (`NewestRow`, `OlderRows`) and `HistoryBrowser` spread it onto the sentence, so a
stored Arabic or Urdu sentence reads as that language on `/` and `/record`. The boards build the map
once and pass it down; a code the build does not offer is simply absent from the map, which leaves
the row untagged exactly as before.

The hazard `hint` in `packages/core/src/vision/prompts.ts` is now `urgent obstacle warnings only; an
identical warning is not repeated`. `helpText()` and the web mode picker are both generated from
`MODES`, so the CLI and the page changed with one string. Nothing pinned the old wording.

`apps/web/test/labels.test.ts` covers the helper: a language the build offers is tagged with its
direction, an unknown or empty code is left untagged, and an empty choice list gives an empty map.
`pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md` and
`pnpm run once -- --demo --plain --mute` are green. The scratch entry that asked for a document-level
`lang` switch was rewritten in `task-plans/todo/scratch.md` to say what the page actually is: English
chrome by design, with the model's text tagged per element.

### Notes

- The plan said to reuse `rtlLanguages()`. It was replaced rather than reused: it returned a set of
  RTL codes, so every caller had to write its own `set.has(code) ? 'rtl' : 'ltr'`. The new map
  answers both directions and keys on `string` (not `SpokenLanguage`) because
  `HistoryEntryDto.language` is a plain string — a row written by an older build or another host may
  name any code. Keeping both helpers would have been the second table the plan warned against.
- `rowTextTag()` does not call core's `isSpokenLanguage`. Client components import only
  `@web3web4/privatic-core/types` and `/modes`, and the map lookup already means "this build offers
  this code".
- The web host has no DOM test environment (`apps/web/vitest.config.ts` runs `environment: 'node'`),
  so the tag is locked at the helper level, not by rendering a row. The scratch file already tracks
  the missing DOM environment as its own item.
- The hazard wording is precise about what the deduper does: `engine.ts` checks a hazard caption
  with the fuzzy layer off (`spec.priority !== 'high'`), so hazards keep exact-repeat suppression and
  the throttle and lose only the near-duplicate match.
