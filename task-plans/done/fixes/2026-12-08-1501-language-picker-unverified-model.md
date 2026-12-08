---
created: 2026-12-08 15:01
created_by: Copilot (Claude Opus 5)
---

## Context

On a live web run, selecting `aya-expanse:8b` left the language dropdown with
**no** selectable language, and `moondream:latest` allowed only English. Two
separate defects, one of which contradicts the documented contract:

1. `modelLanguageSupport()` returns `verified: false` for an unknown family
   (`packages/core/src/audio/languages.ts`), and `languageOptions()` computes
   `verified: support.languages.includes(code) && support.verified`. So an
   unknown family makes **all four** languages unverified, and the web picker
   hard-disables every unverified option. `docs/SPEECH-LANGUAGES.md` §7 says
   the opposite: an untested model is offered every language, marked untested.
2. The picker also disables any language without an installed browser voice,
   even though the same component says "captions only" is a supported state.
3. Adjacent trap found while proving it: the web model picker offers every
   pulled model, including text-only ones. `aya-expanse:8b` refuses images —
   Ollama answers `Multimodal data provided, but model does not support
multimodal requests.` — so every frame fails. Ollama's `/api/tags` already
   reports a per-model `capabilities` array; core throws it away.

## Plan

- [x] **Fix A — core: separate "known family" from "may answer".**
      `ModelLanguageSupport.verified` becomes `known` (is this a family the table
      recognises); `LanguageOption.supports` (model answers in this language) and
      `LanguageOption.known` replace the single conflated `verified`. No compat
      alias — the field is renamed.
- [x] Fix A — web: `controls.tsx` enables an option on `supports` only, and the
      untested note comes from `known`.
- [x] Fix A — CLI: `--language list` notes "unknown family, untested" instead
      of "may answer in English instead" for an unknown family.
- [x] Fix A — doctor: `health.ts` uses `known` for the untested warning.
- [x] **Fix B — web: a missing voice is a warning, not a lockout.**
      `speakableLanguages()` reports the languages this browser can speak; the
      dropdown no longer disables a supported-but-unspoken language.
- [x] **Fix C — capability-aware model list.** `OllamaVision.listModels()`
      returns `{ name, vision }` from Ollama's `capabilities`; `health.ts` prefers
      the real flag and falls back to the name table when the server does not
      report capabilities. `SourcesDto.models` carries the same shape; the Settings
      page marks non-vision models and warns when the chosen model cannot take an
      image; the vowelling picker keeps offering text-only models.
- [x] **Type safety** — no `any` on the `/api/tags` payload; the capability
      array is narrowed, and a server that reports no capabilities is treated as
      "unknown", not as "no vision".
- [x] **Failure handling** — a model list probe that fails still returns the
      existing `modelsError`; a model with no `capabilities` key must not be
      silently marked non-vision.
- [x] **Interface quality** — every state has a message: known family + voice,
      untested family, no voice (captions only), non-vision model.
- [x] **Code organization** — the capability decision stays in core; hosts only
      render it.
- [x] **Comment hygiene** — rewrite the doc comments whose semantics changed;
      no "renamed from" markers.
- [x] **Testing** — update `packages/core/test/languages.test.ts`,
      `packages/core/test/ollama.test.ts`, `packages/core/test/health.test.ts`,
      `apps/web/test/speech.test.ts`, `apps/web/test/session.test.ts`,
      `apps/web/test/sources-route.test.ts`; add focused tests that an unknown
      family leaves all four languages selectable and that a missing voice does
      not disable an option.
- [x] **Docs** — `docs/SPEECH-LANGUAGES.md` §7 wording and the §9 message
      table; README/.env notes only if a string changed there.
- [x] Run `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
      `pnpm format`, `pnpm lint:md`, `pnpm run once -- --demo --plain --mute`.
- [x] Verify live in the browser with `aya-expanse:8b` and `moondream:latest`.

## Rationale

The `verified` flag conflated two independent facts:

- **Does the model answer in this language?** — the only thing that should
  gate selection.
- **Do we know this family?** — a confidence statement, which belongs in a
  note.

`languageOptions()` ANDed them, so "we don't know" became "it cannot", which is
the opposite of what `docs/SPEECH-LANGUAGES.md` §7 promises and of what the CLI
does (it prints a note, never a block). Splitting the two restores the contract
without weakening the honest reporting.

For the voice gate: `controls.tsx` already treats "no installed voice" as
captions-only in its note, and `session.setLanguage()` deliberately accepts a
language no voice can speak. Disabling the option contradicts both; the browser
picks a fallback voice at speak time.

For the model list, Ollama's `capabilities` is authoritative where the name
prefix table is a guess. `gemma3:1b` and `gpt-oss:20b` report no `vision`;
`moondream:latest` reports it. A server that omits the field entirely is
reported as unknown so the UI keeps falling back to the name table rather than
wrongly blocking a working model.

---

## Outcome

The dropdown now gates a language on one question only: can this model answer in
it. `ModelLanguageSupport.verified` became `known` (is the family recognised by
the capability table), and `LanguageOption` carries `supports` (the model answers
in this language) plus `known` (we have measured that family) instead of the single
conflated flag. `controls.tsx` disables an option on `supports` alone and moves
`known` into the note, which restores the contract in `docs/SPEECH-LANGUAGES.md` §7
and matches the CLI, which always noted rather than blocked. A missing browser
voice no longer disables anything — the helper that did it is gone, and
`speechSynthesis` picks a fallback voice at speak time.

The model list is now capability-aware. `OllamaVision.listModels()` returns
`ModelInfo { name, vision }` read from the `capabilities` array Ollama's
`/api/tags` already reports per model; `health.ts` prefers that flag and falls
back to the name table when the server does not report capabilities.
`SourcesDto.models` carries the same shape to the browser, the Settings page marks
a model that cannot take an image and warns when the chosen vision model reports
`vision: false`, and the vowelling picker still lists text-only models because a
text-only model is exactly what vowelling needs.

Live check on a throwaway settings file: `aya-expanse:8b` offers all four
languages (`supports: true`, `known: false`, each labelled "untested");
`moondream:latest` offers English and marks German, Arabic and Turkish
"cannot answer". The stored `visionModel` row was cleared so the default model is
in effect again.

### Notes

- `aya-expanse:8b` and `command-r7b-arabic` are text-only: Ollama answers
  `Multimodal data provided, but model does not support multimodal requests.`
  They are useful as vowelling models, not as the vision model. `gemma3:1b` also
  reports no `vision` despite its name — the name table alone would have been
  wrong about it in both directions.
- Only the **top-level** `capabilities` array is populated; `details.capabilities`
  is null. Absent means unknown (`vision: null`), and the UI stays silent rather
  than warning, so an older Ollama cannot wrongly block a working model.
- `isLanguageUsable()` was deleted, not repurposed: every condition it tested
  (installed voice) is now a note. The `Labelled` helper the earlier
  `TashkeelSection` rewrite orphaned went with it.
- No server-side warning was added to `session.setModel()`. The page can already
  tell `vision: false` from `ModelInfo`, and a network probe per model change was
  not worth a second message path. `setModel()` still accepts any non-blank string
  — parked in `todo/scratch.md`.
- There is no `./tools` subpath in the core `exports` map, so a browser component
  cannot import `modelSupportsVision`; the UI decides from `ModelInfo.vision`
  alone. That keeps core's public surface unchanged.
