---
created: 2026-12-06 17:51
created_by: GitHub Copilot (Claude Sonnet 4.5)
---

## Context

The app answers in English and speaks with whatever voice the OS has, whatever the user speaks. A user who speaks German, Arabic or Turkish gets an English caption read out in an English voice. The user asked to be able to choose the spoken language.

"Language" touches three separate places. Two are in scope:

1. **What the model says** — `packages/core/src/vision/prompts.ts` holds one English prompt per mode plus an English "answer in 3–11 words" rule. A non-English prompt produces a non-English answer.
2. **What does the saying** — a TTS voice. The CLI resolves a language to an installed system voice; the browser sets `utterance.lang` and picks a matching `SpeechSynthesisVoice`.
3. **On-screen labels** — button names, mode labels, help. Out of scope; parked in `task-plans/todo/scratch.md`.

Scope agreed with the user: `en`, `de`, `ar`, `tr` on day one. Selectable with `--language` / `PRIVATIC_LANGUAGE` on the CLI and at runtime in the web HUD. Only languages this machine can actually speak are offered — no code can install a voice (macOS voices are installed in System Settings, browsers expose no install API), so the app lists what is already there and a new doc explains how to install the rest.

## Plan

- [x] `packages/core/src/types.ts` — `SpokenLanguage` (the four codes) and `SpeechLanguage` (code, English name, native name, RTL flag).
- [x] `packages/core/src/audio/languages.ts` — `LANGUAGE_TABLE`, `languageForLangTag()`, `languageForVoice()`, `voiceNameForLanguage()` / `voiceNameForLanguages()`, `selectableLanguages()`, `preferredLocales()`, `defaultLanguage()`, `modelLanguageSupport()`. Only the leading subtag may choose a language: `ta-TR` is Tamil written in Turkey, so a region subtag is used for an exact voice match and never as a fallback.
- [x] `packages/core/src/audio/speech.ts` — `SpeechEngine.voices` is now `SpeechVoice[]` (`{ name, language? }`); each OS engine reports the locale it used to throw away (`say -v ?` column 2, `espeak-ng --voices` code column, SAPI `VoiceInfo.Culture`); `Speech` gained the `language` option, `setLanguage()`, `availableLanguages()`, `spokenLanguage` and `resolvedVoice`. The voice is resolved once per language, so `pump()` never re-runs a voice probe per utterance.
- [x] `packages/core/src/vision/prompts.ts` — `SYSTEM` plus a `TEXTS` table holding the seven mode bodies in all four languages, `resolvePrompt(mode, language, question)`, `languageDirective()`, `fold(text, language)`, and `nothingPhrase(language)` for the "nothing visible" replies. English output is byte-identical to before the change.
- [x] `packages/core/src/vision/ollama.ts` — the two English "nothing visible" replies became `nothingPhrase(language)`.

  Deviation: the plan also asked to strip a model scratchpad living behind `NO_RESULT_REPLIES`. `ollama.ts` has no scratchpad stripping, so there was nothing to keep in order; the anti-chain-of-thought rules live in `SYSTEM` (D3/D4).

- [x] `packages/core/src/pipeline/engine.ts` — required `language` in `EngineOptions`, `currentLanguage`, `get language()`, `setLanguage()` mirroring `setMode()` (resets dedup, emits `language`), language passed to every prompt and normalise call, `stats.language`.
- [x] `packages/core/src/tools/health.ts` — reports the model's answer-language coverage and the voice that will speak the chosen language, and warns when no installed voice speaks it.
- [x] `packages/core/src/index.ts` — the language API is exported through the root subpath hosts are allowed to use.
- [x] CLI — `--language` / `PRIVATIC_LANGUAGE` (`FlagDef` + `Config` + `envSchema` + `HELP_SECTIONS`), `--language list`, banner speech line, status tag, `--doctor`, `engineOptions()`. This also fixed a parser bug: `FlagDef.apply` now receives the already-parsed value instead of a `take()` thunk that double-consumed the next token.
- [x] Web — `PRIVATIC_LANGUAGE` in `settings.ts`, `language` command + `StateDto` fields in `protocol.ts`, Zod schema + error + `applyCommand()` in `http.ts`, live state + broadcast in `session.ts`, language picker in `controls.tsx`, `utterance.lang` + voice matching in `speech.ts`, RTL `dir` on the caption card.

  Deviation: the plan said "first-run default in `use-hud.ts`". The language is server-owned state (the engine answers in it), so it is **not** stored in the browser's `privatic.speech` settings. `speak()` takes it as a fourth argument and `use-hud.ts` keeps it in a ref fed from `state.language` and the `language` event. That removed `withStoredSpeechSettings()` instead of extending it.

- [x] Tests — core `languages.test.ts` (new), `prompts`/`engine`/`ollama`/`health` updates.
- [x] Tests — CLI `config.test.ts` (flag, env allow-list, `--language list`), web `http`/`session`/`speech`.
- [x] Docs — `docs/SPEECH-LANGUAGES.md` (install a voice per OS), README flag + env rows + troubleshooting, `.env.example`, `AGENTS.md` doc map, `docs/VERIFICATION.md` deltas section.

### Quality checklist (Procedure 3)

- [x] **Boundary validation** — `PRIVATIC_LANGUAGE` validated by Zod on both hosts; the web `language` command rejected with an actionable message when unsupported; the browser list is intersected with installed voices.
- [x] **Type safety** — `SpokenLanguage` is a union, not a string; no `any`; the shared type is declared once in core and imported by both hosts.
- [x] **Failure handling** — a language with no installed voice falls back to the OS default voice and says so (banner / status / health), it never silences the app; an unknown `lang` on a voice degrades to "no locale info".
- [x] **Interface quality** — `--language list` prints what this machine can speak; the web picker shows only selectable languages; Arabic captions render right-to-left.
- [x] **Code organization** — language tables are data in core; no host branching in core; no `if (language === …)` in a host.
- [x] **Comment hygiene** — only non-obvious WHY comments.
- [x] **Testing** — language-tag matching, per-language sentinel/none handling, prompt selection, engine `setLanguage`, voice matching, default-language resolution, CLI flag/env, web command validation and state.

## Rationale

_If needed — for reviewers_

**The existing English-only text post-processing is the central risk.** `isBareNone()` lowercases, strips everything outside `a-z`, and matches a fixed English list. For Arabic it strips the whole string to empty; for German and Turkish it never matches. A mode with `canBeSilent: true` would then read the foreign word for "none" out loud — the class of failure `AGENTS.md` non-negotiable #1 forbids. So the sentinel set is per-language, the "keep the literal token `none` in every prompt" trick is deliberately rejected (a model asked to answer in Turkish does not reliably obey it), and `normalize()` no longer deletes the punctuation and letters of non-Latin scripts.

**Silent-vs-spoken are two different questions, so they are two different matchers.** Deciding "say nothing" must not depend on whether a voice is installed: `modelLanguageSupport()` is model-first for that, while `voiceNameForLanguage()` / `selectableLanguages()` are voice-first for choosing what speaks. `languageOptions(model, voices?)` keeps both visible: `voices` omitted means every row is "model supports it, voice unknown", which is what the web picker shows before it has a browser voice list; a row with a voice and `verified: false` means the model was never checked.

**The system prompt stays English.** The three rules that prevent chain-of-thought from reaching speech (D3/D4) have been verified in English and are unambiguous; a mistranslated rule is an accessibility failure. The language instruction is the only translated part of the system prompt, and the user prompt is fully translated because that is what reliably moves the answer's language.

**Language is not a `lang` attribute alone.** A browser `speechSynthesis` utterance with `lang: 'de-DE'` but an English voice still speaks English. The web path therefore picks a voice whose language matches and sets both; the CLI must resolve a language to a voice name because `/usr/bin/say` has no `--language` flag at all.

**Voice listing changes shape.** `SpeechEngine.voices: string[]` is too narrow to match a language, and all three OS backends already know the locale and discard it. It becomes `SpeechVoice[]`. This is a breaking change to an exported type, which `AGENTS.md` explicitly allows — the POC has no external consumers, so no compat shim.

**Only the caption is spoken, and the caption is already the model's text.** The web `speak()` call receives `event.caption.text`; nothing reads a mode label aloud. So the translated prompt table is enough for speech to be fully in the chosen language, and the English `MODES[*].label` / `hint` strings (which are UI, not speech) stay out of scope — recorded in `scratch.md`.

**RTL is a data flag, not a language check.** `SpeechLanguage.rtl` drives a `dir` attribute, so adding a language never means editing a host.

---

## Outcome

The user can now pick the language PrivaticEye answers in and the voice that speaks
it. `en`, `de`, `ar` and `tr` are supported, and both hosts only offer languages this
machine can actually speak.

Core:

- `SpokenLanguage`, `SpeechLanguage` and `LanguageOption` in
  `packages/core/src/types.ts`; the language tables and matchers in
  `packages/core/src/audio/languages.ts`.
- `vision/prompts.ts` rebuilt as an English `SYSTEM` block plus a `TEXTS` table
  (7 modes × 4 languages). Only the output rule inside `SYSTEM` is translated; the
  anti-chain-of-thought rules stay English.
- `isNone()` / `normalize()` are language-aware, so a German, Arabic or Turkish word
  for "none" is recognised and never spoken.
- `Engine.setLanguage()` mirrors `setMode()`: resets dedup, emits `language`, does
  not touch the standing mode.
- `Speech` resolves one `SpeechVoice[]` per engine and picks the voice matching the
  language. `SpeechEngine.voices` changed from `string[]` to `SpeechVoice[]`.
- `--doctor` and `checkEnvironment()` report the model's answer coverage and the
  voice that will speak the chosen language.

CLI: `--language <code>`, bare `--language` lists what this machine can speak,
`PRIVATIC_LANGUAGE` for the environment, the banner shows the language and the
resolved voice, the status tag shows the live language, `--doctor` accepts it.
`packages/cli/src/language.ts` resolves the choice and is shared by `main.ts` and
`doctor.ts`.

Web: `PRIVATIC_LANGUAGE` sets the startup language, the HUD has a language picker,
`POST /api/command {"type":"language"}` changes it at runtime, an SSE `language`
event updates every open tab, and the caption card gets `dir="rtl"` for Arabic.

Docs: `docs/SPEECH-LANGUAGES.md` is the per-OS/browser install and verification
guide. README, `.env.example` and the `AGENTS.md` doc map point at it.

Verified here: `--language list`, `--language de`, `--doctor --language ar`, and
`--language tr` against the real model produced translated sentences and the right
`say` voice (`de` → Anna, `ar` → Majed, `tr` → Yelda). On the web: `/api/state`
lists the four languages, `"zz"` is rejected with the message
`"language" must be one of: en, de, ar, tr.`, `de` returns `{"ok":true}` and
broadcasts the event, and `state.language` becomes `de` while
`state.settings.language` stays `en`. The English prompt text is byte-identical to
the pre-feature table. Quality gates: typecheck 4/4, build 3/3, lint, format,
markdownlint, 400 tests (was 294), `pnpm run once -- --demo --plain --mute` exit 0,
`pnpm run doctor` all checks passed.

### Notes

Deviations from the plan:

- The plan's "strip scratchpad text" step was wrong: `qwen3-vl:*-instruct` emits no
  scratchpad, and the anti-CoT guard already lives in `SYSTEM` (D3/D4). Nothing was
  added for it.
- The web language is server-owned state, so it is **not** stored in the browser's
  `privatic.speech` settings. `speak()` takes it as a fourth argument and
  `use-hud.ts` keeps it in a ref fed from `state.language` and the `language`
  event. That removed `withStoredSpeechSettings()` instead of extending it. Voice,
  rate and pitch stay per-browser as before.
- `LanguageOption` and `languageOptions()` moved into core (the CLI had a duplicate
  type; the web had a third copy as `LanguageDto`). `languages.ts` is Node-only, so
  the browser subpath must never reach it; the web client takes its list from
  `StateDto.languages`.
- The web defaults to `en`; the CLI defaults to the OS's own language
  (`defaultLanguage()` over the installed voices) and prints a notice when that
  language cannot be spoken. The web cannot see installed voices from the server.
- `WebSession.setLanguage()` compares the current language **before**
  `await this.ensure()`, so re-selecting the live language is a no-op instead of a
  restart.
- Adding `--language` exposed a latent parser bug. `FlagDef.apply` received a
  `take()` thunk, but the parser had already consumed the value, so an `apply`
  that called `take()` read the _next_ argument. No flag used the thunk before,
  so nothing was broken until now. The contract is `apply(cfg, value)` (bool
  flags pass `''`) plus the existing `map`, which removes the footgun.
- `voice   none` in the banner under `--mute` is expected: `Speech` sets
  `engine = null` when disabled. A run with speech on prints the real voice.
- A normal CLI run probes the voice list twice (banner and `Speech`). One shared
  probe would be cleaner; it is not user-visible and was left alone.

Deferred / unverified:

- UI label localisation (mode labels, buttons, CLI help) is not part of this
  feature; it is recorded in `task-plans/todo/scratch.md`. The `SpeechLanguage.rtl`
  flag added here is what an RTL-capable HUD needs.
- The Windows and Linux install steps in `docs/SPEECH-LANGUAGES.md` were written
  from knowledge and have not been run on that hardware, like the rest of the
  non-macOS matrix.
- The `de` output was checked by reading it. The `ar` and `tr` prompt wording needs
  a native speaker's review before it can be called correct.
- `docs/SPEECH-LANGUAGES.md` restates `MODEL_CAPABILITIES` in prose and quotes the
  user-visible messages; both can drift. A test that asserts the doc matches the
  constants is the fix, parked in `scratch.md`.

Corrections made while completing this artifact: two `Rationale` paragraphs named
APIs that never existed (`StatsDto.modeName`, `speakModeName`,
`languageSupport()`). They are rewritten against the real code — only the caption is
spoken, and the matcher is `modelLanguageSupport()`. The plan text was wrong; the
implementation was not.

### Historical record moved out of `docs/`

A later pass removed every historical framing from the live docs (standing rule in
`AGENTS.md` → _No legacy context in docs or code_). `docs/VERIFICATION.md` became a
present-tense record of the current state. The narrative that came out of it is
kept here, because this is the artifact that produced the newest part of it.

`docs/VERIFICATION.md` used to open with three dated "deltas" sections that
compared each pass against the previous one. Their content:

- **Spoken-language pass (2026-12-06)** — the pass that shipped this feature. Test
  count moved 294 → 400; the added cases covered the translated prompt table,
  `audio/languages.ts`, the engine's `setLanguage()`, the CLI flag and the web
  picker. `en` prompt text was diffed byte-for-byte against the pre-feature table
  to prove English output did not move. A `voice   none` banner line was explained
  as "speech is off", not "no voice installed". Sections 5, 7, 9 and 11 were
  skipped as untouched, and the Windows/Linux steps of
  `docs/SPEECH-LANGUAGES.md` were flagged as never run on that hardware.
- **Standards pass (2026-11-27)** — the org engineering standards were adopted in
  full (D29). `lint`, `format:check`, `lint:md` and `actionlint` were introduced;
  markdownlint reported "18 files, 0 issues" then. Two Zod cases took the CLI from
  38 to 40 tests. The whole repo was reformatted with Prettier and the web app
  moved to Tailwind utilities, both style-only.
- **Monorepo pass (2026-11-26)** — the engine moved to `packages/core` with
  behaviour unchanged. Commands became `pnpm`, the CLI entry point became
  `packages/cli/dist/main.js`, `--doctor` printed `Run: pnpm start`, and
  `checkEnvironment()` returned a `HealthReport` instead of printing it (D20).
  `pnpm run <script> -- --flags` used to fail with exit 2 because pnpm injects a
  literal `--`; fixed at the parser root.

  Eleven bugs came out of the review passes, each with a regression test. Six were
  from the monorepo pass: `normalize()` stripped quotes before trimming,
  `nearKey()` dropped 1–2 character number words, `loadSpeechSettings()` accepted a
  JSON array, `describe` silently ignored an invalid one-shot `mode`, the pnpm `--`
  separator, and a one-shot web `describe` changing the standing mode (D26). The
  four suspects the pass left open were then fixed too — a dead vision model
  re-pinged every tick, a failed `describeNow()` opening a backoff window that
  swallowed the next scheduled description, a timeout reported before the request
  had expired, and a per-request deadline overrun by a whole extra timeout — and
  fixing the second exposed a defect in that fix itself (the "this model cannot
  see" park was never cleared by a later success). `docs/DESIGN-DECISIONS.md` D27
  has the details.

  The same pass removed the network-camera sources: `--source` became
  `webcam | file | demo` only, deleting `rtspSource.ts`, `snapshotSource.ts` and
  `credentials.ts` with their 12 tests. Nothing in the repo mentions V720 cameras,
  RTSP, HTTP snapshot URLs or camera credentials any more.

Verification evidence from that spoken-language pass that could not be re-captured
later, kept because it is not reproducible from the current repo:

- During the pass, `person` and `social` were pointed at a saved frame of a real
  person (`--source file --device <folder> --mode person --once --plain --mute`)
  and answered the photo instead of the synthetic demo shape, which is what proves
  the mode reaches the prompt. Section 4 of `docs/VERIFICATION.md` now shows only
  what a `--demo` run produces, because that is all a reader can reproduce.
- `docs/REQUIREMENTS.md` → Review passes keeps its dated wording about those
  findings. It is a record of what the review passes found, not a description of
  the system.
