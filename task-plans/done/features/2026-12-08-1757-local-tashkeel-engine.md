---
created: 2026-12-08 17:57
created_by: Copilot (Claude, VS Code)
edits:
  - date: 2026-12-08 20:10
    author: Copilot (Claude, VS Code)
---

## Context

Arabic captions arrive with almost no vowel marks, so the voice guesses words. The
current fix is a second Ollama text pass (`packages/core/src/vision/tashkeel.ts`).
It works but it is slow (about 1.1 s per caption) and it rewrites what it should
only mark: measured over 8 typical captions it changed the letters inside words on
4 of them, returned one empty answer, and turned `3` into `٣٠`.

The user asked whether a dedicated diacritization tool could do the job instead,
and named three: CATT (abjadai), Ichkil v0.3 and Sadeed (Misraj). Verification:

- **CATT** — real (`github.com/abjadai/catt`, arXiv 2407.03236, Apache-2.0), but
  `pip install catt-tashkeel` cannot resolve on macOS arm64: it hard-requires
  `onnxruntime-gpu`. Python API only, no CLI or HTTP server. The "50M–100M params"
  and "outperforms GPT-4-turbo" claims are author-claimed, not verifiable.
- **Sadeed** — the paper (arXiv 2504.21635) and the `Misraj/SadeedDiac-25`
  benchmark are real; no public weights repository could be confirmed.
- **Ichkil v0.3** — real and installable: `ichkil` on npm (1.1.0, MIT), one
  dependency (`onnxruntime-node`), a 22 MB fp32 ONNX model (5.56M params) fetched
  from Hugging Face with a SHA-256 check and cached under `~/.cache/ichkil`.

Measured on this machine (M4 Pro) over 8 captions: LLM pass 8 992 ms total, Ichkil
23 ms total. Ichkil changed the letters of 0 of 62 words. On the sentence the user
reported, Ichkil returns `كُرْسِيٌّ` — the correction the user asked for. Its one
observed miss is `يَنْظُرُ` answered as the passive `يُنْظَرُ`.

Decision taken with the user: Ichkil as an **optional peer dependency of core**,
guarded dynamic import so core's runtime dependency count stays at 1; when Ichkil
is missing or fails, fall back to the existing LLM pass; Ichkil is the default
engine.

## Plan

- [x] **Engine abstraction in core** — a `TashkeelEngine` union (`'ichkil' | 'llm'`)
      declared in `packages/core/src/types.ts` and exported through `/types`.
      `addTashkeel()` tries the local engine first, then the text model, and the
      caption itself; nothing about the vision call changes.
- [x] **Local engine module** (`packages/core/src/vision/ichkilTashkeel.ts`) —
      dynamic `import('ichkil')` that is allowed to fail, one shared session,
      session warm-up started off the caption path so a caption is never held up
      by the 15 s cold start or the model download, input-length guard, a
      `closeTashkeelEngine()` for shutdown.
- [x] **Keep every existing guard on both paths** — `needsTashkeel()` short
      circuit, `isFaithful()`, `wordNeedsTashkeel()`, the `priority === 'high'`
      hazard skip, and "never fail or delay an analysis".
- [x] **Optional dependency wiring** — `ichkil` as an optional
      `peerDependencies` entry in `packages/core/package.json`, no runtime
      dependency added; `pnpm add -w ichkil` at the repo root is what enables it.
      Check the web build does not try to bundle it.
- [x] **Settings and flags** — new `tashkeelEngine` key: `FLAGS` row +
      `PRIVATIC_TASHKEEL_ENGINE` env + `helpText()` in the CLI, `packages/settings`
      key and validation, web command + DTO, `stats.runtime` so the UI shows which
      engine is live, and the select in `TashkeelSection`.
- [x] **`--doctor`** — report whether the local engine is installed and whether its
      session is ready.
- [x] **Tests** — engine selection and fallback order, the availability probe,
      length and failure guards, the settings key round-trip, the CLI flag and env
      parsing.
- [x] **Docs** — `docs/SPEECH-LANGUAGES.md` §8, the tashkeel ADR in
      `docs/DESIGN-DECISIONS.md`, `README.md`, `.env.example`, `AGENTS.md`.
- [x] **Quality gates** — `pnpm typecheck`, `build`, `test`, `lint`, `format`,
      `lint:md`, plus `pnpm run once -- --demo --plain --mute`.

## Rationale

The two knobs do not overlap: `tashkeel` (bool) already means on/off and is kept,
`tashkeelEngine` chooses which voweller runs. Adding `'off'` to the engine union
would give the same switch two homes.

Why optional peer and not a host dependency: `packages/core` is held at exactly one
runtime dependency because that number is what keeps the mobile port a port. A
`peerDependencies` entry with `peerDependenciesMeta.optional` advertises Ichkil
without putting it in core's install graph, and `onnxruntime-node` (about 185 MB
native) stays off the mobile story. The hosts do not declare it either: enabling it
is one documented command, which keeps a fresh install free of a 185 MB native
binary for a user who never picks Arabic.

Why the load is not awaited on the caption path: `Diacritizer.create()` measured
15.7 s cold with the model download and 67 ms warm. A caption cannot wait for that,
so the first Arabic captions use the LLM pass and the local engine takes over once
its session exists.

---

## Outcome

Arabic captions are now voweled by a local character model instead of a second
visit to the text model. `pnpm run doctor` reports the voweller, the web page
chooses the engine under **Settings → Arabic pronunciation**, and the choice is
stored in `~/.privatic/settings.db` like every other setting.

- `TashkeelEngine` (`'ichkil' | 'llm'`) is declared once in
  `packages/core/src/types.ts` and exported through `/types`. `addTashkeel()`
  asks the chosen engine, then the other, then returns the caption unchanged.
- `packages/core/src/vision/ichkilTashkeel.ts` owns the local engine: a guarded
  dynamic import, one shared session, `warmTashkeelEngine()` as the only path
  that loads or downloads, an input-length guard, a faithfulness check, and
  `closeTashkeelEngine()` on shutdown. The pure guards moved to
  `vision/tashkeelGuards.ts` so both paths share them.
- The hazard path (`priority === 'high'`) is still never delayed or marked.
- `ichkil` is an optional `peerDependency` of core plus a `devDependency`, so
  core's runtime dependency count is still 1 and `onnxruntime-node` (~185 MB)
  stays out of a fresh install.
- New `tashkeelEngine` setting: `FLAGS` row, `PRIVATIC_TASHKEEL_ENGINE`,
  `helpText()`, `packages/settings` key + validation, web command + DTO,
  `stats.runtime`, the engine select, and the `--doctor` line.
- Measured here: warm session 54 ms, 3–5 ms per caption, 0 of 62 words' letters
  changed, and `كَرْسِيٌّ` corrected to `كُرْسِيٌّ` — the report that opened this
  task. Full evidence in `docs/VERIFICATION.md` → "Local Arabic voweller pass
  deltas".
- Gates: typecheck 8/8, build 5/5, lint, format, markdownlint 0 issues, 669 tests
  (core 310 · cli 88 · history 22 · settings 14 · web 235),
  `pnpm run once -- --demo --plain --mute` exit 0.

### Notes

- **The engine select had no submit control.** The first browser pass found that
  the engine `<select>` changed nothing: the form it lives in had no button. It
  now has **Vowel with this**, and the model field's label becomes "Fallback
  vowelling model" when the local engine is chosen. Every settings `<form>` needs
  its own submit control — the existing forms each had one, and this one was
  added as a select inside an existing block.
- **The availability probe uses `import.meta.resolve('ichkil')`, not
  `import('ichkil')`.** A dynamic import of a package that is not installed is an
  unhandled rejection risk and is slow to answer; resolving the specifier answers
  "is it installed?" synchronously. `packageInstalled()` caches the result.
- **Ichkil spells the double yeh without a tatweel** (`كُرْسِيٌّ`, `رَمَادِيٌّ`),
  which is its own normalisation, not a defect. `vowelLocally()` takes the
  caption's own letters and copies only the marks across, so spacing and
  punctuation cannot leak.
- **The first Arabic caption is usually unvoweled.** A cold `Diacritizer.create()`
  measured 15.7 s (a 22 MB download); a warm one 46–67 ms. Loading is never
  awaited on the caption path, so captions are spoken as they arrive and the
  voweller takes over once its session exists. This is the intended behaviour, not
  a race: `--demo --mode guide --language ar` speaks frame 1 at 0.6 s and voweles
  frames 2 and 3.
- **`'off'` was deliberately not added to the engine union.** `tashkeel` (bool) is
  already the off switch; a second home for it would let the two disagree.
- **Install stays guidance-only.** Settings and `--doctor` tell the user to run
  `pnpm --filter @web3web4/privatic-core add ichkil`; nothing in the app installs
  a 185 MB native binary by itself. If a scripted install is wanted later, the
  place for it is the doctor, not the settings page.
- **CATT and Sadeed are not available here.** CATT's `pip install catt-tashkeel`
  cannot resolve on macOS arm64 (it hard-requires `onnxruntime-gpu`) and is
  Python-only; Sadeed has no confirmed public weights. Both would need a Python
  sidecar, which the local-first, one-dependency rule does not allow.
- **`--tashkeel-engine` help lines start at the section column** (32 in SPEECH),
  which is why they sit two spaces right of `--language`, the one flag in that
  section with its own narrower `col`. That is the renderer working as designed.
