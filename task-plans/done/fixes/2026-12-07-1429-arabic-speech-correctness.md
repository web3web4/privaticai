---
created: 2026-12-07 14:29
created_by: Copilot (AI assistant using Copilot SDK in VS Code)
edits:
  - date: 2026-12-18 07:12
    author: '[AI: Copilot SDK]'
---

# Arabic speech correctness: dedup, tashkeel, letter shapes

## Sources

- `task-plans/todo/scratch.md` — both items were parked there first; this artifact replaces those bullets.
- `packages/core/src/pipeline/dedup.ts` — `nearKey()`, `contentWords()`; the ASCII-only character filter.
- `packages/core/src/vision/prompts.ts` — `ARABIC_DIACRITICS`, `fold()`, `normalize()`, `LANG_RULES.ar`, `TEXTS.ar`.
- `packages/core/src/pipeline/engine.ts` — order of `normalize()` → silence gate → `deduper.check()`.
- `docs/SPEECH-LANGUAGES.md` — Arabic voice (`Majed` on macOS), which models answer in MSA, voice selection.
- `docs/DESIGN-DECISIONS.md` — D6 (two-layer de-duplication, hazards exempt), D3/D4 (nothing the model thinks may be spoken).
- `task-plans/done/features/2026-12-06-1751-spoken-language-selection.md` — why `normalize()` stopped deleting non-Latin letters.

## Decision

From the user, 2026-12-07:

- One artifact covering both defects, phased. The de-duplication collapse is a
  **P0 accessibility regression** — Arabic is effectively broken — so Phase 1 is
  P0; the tashkeel and orthography work is **P1 quality**, Phases 2–3.
- `normalize()` must not blindly strip hamza normalisation, tashkeel or similar
  marks from the output. The matchers may still fold internally: only strip what
  hurts the matcher, never what helps the speech.
- Ask the model for tashkeel **and** defend against wrong output with minimal
  safe post-processing. The voice is final, so the hearing test decides whether
  a rule survives.
- De-duplication uses Unicode-aware matching: strip combining marks (Mn) in a
  separate match key, never in the spoken text.

## Context

Arabic output is wrong in two separate ways, and both make Arabic unusable for a blind user.

**One: only the first sentence is ever spoken.** `nearKey()` and `contentWords()` in [dedup.ts](../../../packages/core/src/pipeline/dedup.ts) build their keys with `/[^a-z0-9 ]/g`, which is ASCII-only. Every non-ASCII character is dropped, so for Arabic both functions produce an empty string. Layer 1 of `Deduper.check()` is `this.recent.get(key) !== undefined`, so the first Arabic sentence registers the key `""` and every later sentence inside the dedup window (20 s by default) matches it and is dropped as a repeat. `check()` returns _"stay quiet"_, and hazard mode passes `fuzzy: false` — it skips the fuzzy layer but not layer 1, so hazards are silenced too. Measured against the built core (`minGapMs` set to 0 to remove the throttle from the result):

```sh
node -e "const {Deduper}=require('./packages/core/dist/pipeline/dedup.js');
const d=new Deduper(20000,0);
console.log('ar', ['إغلاق باب','شخص يمشي','درج نازل'].map(s=>d.check(s,false)))"
# ar [ false, true, true ]   — only the first sentence is spoken
# en [ false, false, false ] — the same three sentences in English are all spoken
```

**Two: the written word is deliberately mangled.** `normalize(raw, 'ar')` calls `fold()`, which removes `ARABIC_DIACRITICS` (`[\u064B-\u0652\u0670\u0640]`: fathatayn through sukun, the dagger alif, and tatweel) and maps `[أإآٱ]→ا`, `ة→ه`, `ى→ي`. That is applied to the text the user then reads and hears:

```sh
node -e "const {normalize}=require('./packages/core/dist/vision/prompts.js');
console.log(normalize('هُنَاكَ بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ','ar'))"
# باب مفتوح علي يسارك
```

So `نقطة` is displayed and spoken as `نقطه`, `على` as `علي`, and every short vowel is gone. The comment above that fold argues the opposite of what the user wants ("unvoweled text is how Arabic is normally written anyway"), so it is wrong guidance, not just wrong code. `fold()` exists because the silence matchers are written in folded form (`FRAME_PREFIXES.ar`, `NONE_WORDS.ar`, `NOTHING_PHRASES.ar`, `CANNOT_PHRASES.ar`). Those matchers all call `fold()` on their own input, so the output path does not need to fold — the two jobs are simply sharing one call.

The user's request is broader than the two bullets: everything that makes the spoken Arabic pronounce correctly. That is tashkeel, correct hamza seating, `ة` vs `ه`, `ى` vs `ي`, and the punctuation that Arabic text-to-speech uses for phrasing.

## Plan

Phase 1 is P0 and can ship alone. Phases 2–3 are P1 and depend on Phase 1,
because the hearing test is meaningless while only the first sentence is ever
spoken.

### Phase 1 — let every Arabic sentence through de-duplication

- [x] Make the de-duplication key Unicode-aware instead of ASCII-only: build it from `\p{L}\p{N}` under the `u` flag, in both `nearKey()` and `contentWords()`. This fixes Arabic and every future non-Latin language, rather than special-casing Arabic.
- [x] The match key is a separate string from the spoken text, and the key _does_ strip tashkeel (`\p{M}`) plus case. The model may re-word a scene with different vowel marks; that is still a repeat, and the de-duplication window must not be defeated by a re-voweled restatement. The spoken text keeps its marks.
- [x] Keep the separator behaviour of `nearKey()` (sorted word set, so word order does not matter) and the `STOPWORDS` lookup. Stopwords stay lowercase-Latin: they are matched after the same lowercase step, and non-Latin stopword lists are a separate piece of work.
- [x] Add Arabic cases to `packages/core/test/dedup.test.ts`: three different Arabic sentences inside one window all speak; the identical Arabic sentence repeats only once; a hazard-mode Arabic sentence is not swallowed by an earlier normal-mode one; `contentWords()` on Arabic is non-empty so layer 2 can work.
- [x] Check `docs/DESIGN-DECISIONS.md` D6 and update its wording if it implies an ASCII key.

### Phase 2 — write Arabic the way it is pronounced

- [x] Split the two jobs in `prompts.ts`: keep `fold()` as the matcher's normaliser, and stop using it as the output shaper in `normalize()`. `normalize()` keeps its newline/markdown strip, its quote strip, its frame-prefix pass, its whitespace collapse, and its Latin title-case rule; for Arabic it additionally drops tatweel `\u0640` (a glyph stretch, not a sound) and keeps every other mark.
- [x] Replace the comment above that fold in the same change. It states the opposite intent in words ("unvoweled text is how Arabic is normally written anyway, so the caption the user sees matches what the voice reads"), so leaving it behind invites someone to restore the folding as a "fix". The new comment says why the output keeps the model's spelling and the matchers do not.
- [x] **The trap in that change**: `normalize()` applies `FRAME_PREFIXES.ar` _after_ folding, and those regexes are written against the folded form (`هناك`, `الصوره`). Drop the fold and `هُنَاكَ` simply stops matching, so the framing comes back into spoken output. Fix it by making the Arabic prefix patterns tashkeel-tolerant rather than by folding the output: build them from the plain words with a small module-local helper that allows `[\u064B-\u0652\u0670]*` after each letter. The table stays readable (words are still written plainly) and the letter maps `أ→ا`, `ة→ه`, `ى→ي` still have to be handled — either widen the helper to accept both shapes per letter, or match on a folded copy and cut the prefix from the faithful string. Pick one, write it once, and cover it with tests: `هُنَاكَ بابٌ` must lose the opener and keep its marks.
- [x] `stripFrame()`, `isRefusal()` and `isBareNone()` already fold their own input and are called after `normalize()` in `engine.ts`, so they are unaffected — but the Arabic refusal cases in `prompts.test.ts` must be re-run unchanged to prove it, including a voweled refusal (`لا شَيْء`) which the fold inside `isBareNone()` already handles.
- [x] Defensive post-processing for marks the model gets wrong, kept deliberately minimal: canonical Unicode normalisation, drop repeated or impossible mark sequences (two full vowels on one letter, a vowel on a bare tatweel, a sukun on a word-initial letter where the model meant a hamza seat), and drop a mark that is structurally invalid rather than guessing a correct one. Shipped as two rules in `writeArabic()` instead of that list, and deliberately no normalisation step — see `Notes`. The list was written before measuring; a mark chained after a mark is legal, and only "no letter before it" is certain enough to act on. Wrong vowels mislead the listener, so "no mark" beats "wrong mark". This is a small, testable list of rules — not a general Arabic morphological analyser, which this project must not grow.
- [x] Ask the model for the shapes we want, in `LANG_RULES.ar` (`TEXTS.ar` was left alone — the rule is one line and repeating it per mode is prompt bloat): write the word correctly with hamza in its seat and `ta marbuta`, and add the short vowels. Arabic prompt strings live only in `prompts.ts`, so this stays in one place.
- [x] Update `packages/core/test/prompts.test.ts` — `:109` currently locks the folded output (`كوبا احمر علي الطاوله`) and must assert the faithful form instead. Add cases proving a voweled input keeps its marks, that `ة`/`أ`/`ى` survive, that tatweel is dropped, and that a model that answers with no vowels at all still passes the silence matchers.
- [x] Hearing test before the tashkeel rule is kept — the user's rule is that the voice is final. With the real Arabic voice on this machine (`Majed`, `ar-SA`; `--language list` and `--doctor` confirm readiness), speak the same set of model outputs three ways: as the model wrote it, fully voweled, and fully unvoweled. Vowels that are wrong are worse than no vowels; the prompt follows the voice, not the other way round. Record the verdict in `Notes` and in `docs/SPEECH-LANGUAGES.md`.
- [x] Confirm `packages/history` rows carry the same faithful text the user heard (D32) — the record stores `normalize()`'s output, so this should hold by construction, but it must be observed once.

### Phase 3 — docs

- [x] `docs/SPEECH-LANGUAGES.md`: what Arabic output looks like, which marks are kept, what the hearing test showed, and how to override the voice.
- [x] `docs/ARCHITECTURE.md` text-shaping section: `normalize()` for Arabic is a light clean-up and the faithful text is what ships; matching is separate and folds.
- [x] New ADR in `docs/DESIGN-DECISIONS.md` (next free number after D32) for the split: output stays faithful to the model, matchers fold. Note the trap: `fold()` must never be used on the output path again, for the same reason `\b` must not be used in this file.

## Validation

- [x] `pnpm --filter @web3web4/privatic-core test` — the new Arabic de-dup and shaping cases, plus the existing Arabic refusal cases at `prompts.test.ts:151,166,186,199` still green.
- [x] Reproduce the bug before the fix and re-run after: the three-sentence Arabic script above must give `[false, false, false]` (nothing suppressed) in both normal and hazard mode, while the identical sentence repeated still gives `[false, true]`.
- [x] `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md` all green.
- [x] `pnpm run once -- --demo --plain --mute` still exits 0 (the English path must not move).
- [x] One Arabic pass over frames: `node packages/cli/dist/main.js --demo --language ar --duration 75 --interval 10 --mute` — 7 analyses, 5 different sentences, captions keep their short vowels. `--source file --device ./photos` was replaced by this: the repo has no `photos/` folder.
- [x] `ps -eo pid,etime,command | grep -E "dist/main|ffmpeg|/usr/bin/say" | grep -v grep` is empty afterwards.

## QA gates

- [x] **Type safety**: `pnpm typecheck` passes; no `any` introduced in `dedup.ts` or `prompts.ts`.
- [x] **Boundary validation**: the regex change must survive an empty string, a punctuation-only string, emoji, and mixed Arabic+Latin without producing a key that collides with the empty-string key. `""` must stay a valid "nothing left to compare" key, not a wildcard — decide explicitly what an empty key means in layer 1.
- [x] **Failure handling**: a language with no stopword list and no Latin characters must still de-duplicate sensibly; de-duplication must never throw and never be the reason a hazard is dropped.
- [x] **Interface quality**: `fold()` stays internal to `prompts.ts`; no new export unless a host needs it. De-dup key shape stays a `string`.
- [x] **Comment hygiene**: no comments explaining what a regex does character by character; one comment for the non-obvious rule — the reason the output path does not fold, and why `\b` and ASCII classes are banned in this file.
- [x] **Code organization**: the Arabic wording and the Arabic shaping rule live in `prompts.ts`; `dedup.ts` stays language-agnostic (it may not grow an Arabic branch).
- [x] **Testing**: each phase has a test that fails before the change; the de-dup tests are language-agnostic in their assertions where possible, so the third language is covered too.
- [x] **Docs**: the new ADR exists; `docs/SPEECH-LANGUAGES.md` and `docs/ARCHITECTURE.md` describe only the current state, with no "used to fold" phrasing.

## Rationale

- **Why the key is the fix, not an Arabic exception**: `dedup.ts` is deliberately language-agnostic — it receives an already-normalised string and knows nothing about languages. An `if (ar)` branch there would spread language knowledge into the pipeline and leave the next non-Latin language broken. A Unicode-aware class fixes the whole class of languages at once.
- **Why the empty key is the dangerous part**: `""` is a legitimate value when a sentence has no content characters. Today layer 1 treats it as a match, which turns "I have no key" into "I am a repeat of everything else". The change must make "no key" mean "fall through to the other layers", otherwise the same bug returns for Chinese, Hindi, or a frame that produces only punctuation.
- **Why output fidelity and matching must be two calls**: the silence matchers are written in folded Arabic on purpose — one shape to match against, whatever the model emitted. That is a matching decision, and `stripFrame()` / `isRefusal()` / `isBareNone()` already fold their own input. Deleting the output-side fold keeps matching intact and stops the mangling; widening the fold would keep the mangling and double the risk.
- **Why the prompt change is separate from the code change**: dropping the fold restores whatever the model writes. It does not invent vowels. If the goal is heard vowels, the prompt must ask for them, and only after the hearing test shows the model's vowels help the voice. Shipping unverified tashkeel to a blind user risks confident mispronunciation, which is worse than the current under-voweled but correct text.
- **Why hazards are called out**: D6 exempts hazards from the fuzzy layer because a missed hazard is a fall. Today the exact-match layer overrides that exemption for Arabic. Any change to de-duplication is a safety change, so it needs its own hazard-mode test.
- **Why no new dependency**: text shaping is a regex and a prompt. Core keeps its single runtime dependency (D14).

## Acceptance criteria

- [x] Spoken in Arabic inside one 20 s window: three different sentences are all spoken, in normal mode and in hazard mode.
- [x] `normalize('نقطة','ar')` returns `نقطة`; the same for `على` and a voweled word. `normalize()` on Arabic still removes tatweel and control characters.
- [x] `isNone` / `isBareNone` still reject every Arabic refusal listed in `prompts.test.ts`, whether the model wrote it voweled or not.
- [x] `normalize('هُنَاكَ بَابٌ مَفْتُوحٌ','ar')` drops the `هناك` opener **and** keeps the remaining vowel marks — the frame-prefix pass and the faithful spelling both hold.
- [x] The web caption, the CLI HUD, the spoken sentence and the SQLite record all show the same faithful text.
- [x] `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md` green; `pnpm run once -- --demo --plain --mute` exits 0.
- [x] The hearing test verdict is written down, and the tashkeel rule in `LANG_RULES.ar` matches it.

## Notes

- Reproduce both before touching code; the two one-liners in `Context` are the fastest form of each.
- Phase 1 is small, self-contained, and can ship on its own. Phase 2 changes user-visible text and needs the hearing test, so it should not be merged blind.
- `packages/core/test/dedup.test.ts` has no Arabic test today — that gap is exactly why this shipped.
- Two rules written in `Context` needed adjusting while implementing. `canonical Unicode normalisation` was left out: it rewrites nothing in these outputs and would be an untested step in the hot path. The mark rules that shipped are two, in `writeArabic()`: delete tatweel, then delete any run of marks that has no letter or another mark before it. A mark chained after a mark is legal (`كُرْسِيٍّ`, shadda then kasratan), so "impossible sequence" turned out to be the wrong test — a test caught that and stopped the rule from eating the shadda.
- `\b` does not work with Arabic: `/^جالس\b/u.test('جالس على')` is `false`, because a combining mark counts as a word character in a way that breaks the boundary here. The working form is `stem[\p{L}\p{M}]*(?![\p{L}\p{M}])`. Same class of trap as the ASCII key: a Latin assumption that fails quietly.
- Tatweel `\u0640` is `\p{L}`, not a mark, so the de-dup key keeps it. `writeArabic()` deletes it before that, and deleting it can join a mark to the letter before (`بَـــابٌ` → `بَابٌ`), which is why the deletion happens first.
- Residual edge case, measured and accepted: `لاوَ شَيءَ` is not recognised as silence, while `لاَ شَيْءَ إِلاَ الكُوبُ` is. `isBareNone()` matches stems within three words, and the voweling of that one phrase moves the letters apart. Guessing the intended word from a voweled two-word phrase is the morphological analyser this file must not grow. A missed refusal costs one spoken sentence; a wrong silence match costs a hazard.
- Model compliance was measured, not assumed, on the same demo frames with three prompts and three models. See `Outcome`.

## Outcome

Both defects are fixed and the tashkeel rule is kept.

**Phase 1 (P0).** `dedup.ts` builds its keys through a new `matchForm()`:
lowercase, then strip every combining mark (`\p{M}`). `nearKey()` filters
`[^\p{L}\p{N} ]` instead of `[^a-z0-9 ]`, and `contentWords()` uses the same
form. Layer 1 is now `key !== '' && recent.get(key) !== undefined`, so "no key"
falls through instead of matching every other key-less sentence. The file is
still language-agnostic and the key is still a plain `string`.

**Phase 2 (P1).** `normalize()` no longer folds Arabic. `fold()` stays as the
matcher's normaliser, used by `stripFrame()`, `isRefusal()` and `isBareNone()` on
their own input. The output path calls `writeArabic()` last: drop tatweel, drop
orphan marks, trim. The Arabic frame-openers table is built by `arFoldedWord()`,
which accepts both the faithful and folded spelling of each letter with an
optional mark run after it, so the same patterns work on the folded copy inside
`stripFrame()` and on the faithful text inside `normalize()`. `LANG_RULES.ar` asks
for the full form in one line: tashkeel, hamza in its seat, `ة`, `ى`. That rule
lives only in `LANG_RULES.ar`; the mode prompts in `TEXTS.ar` are unchanged.

**Evidence.** The `Context` one-liners, before and after:

| Check                                        | Before                 | After                                    |
| -------------------------------------------- | ---------------------- | ---------------------------------------- |
| Three different Arabic sentences             | `[false, true, true]`  | `[false, false, false]`                  |
| Identical sentence repeated (ar)             | `[false, true, true]`  | `[false, true, true]` — still suppressed |
| Identical sentence repeated (en)             | `[false, true, false]` | unchanged                                |
| `normalize('هُنَاكَ بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ','ar')` | `باب مفتوح علي يسارك`  | keeps the marks, drops the opener        |

A live Arabic run (`--demo --language ar --duration 75 --interval 10 --mute`)
produced 7 analyses, 5 of them different sentences, with the marks visible in the
HUD. The record holds what the voice was given: the recent Arabic description
rows in `~/.privatic/history.db` carry their marks (`marks=3/82`), no tatweel,
Arabic commas intact, so D32's "verbatim" claim still holds for the output text.

**Model compliance, measured on the same demo frames.** `qwen3-vl:2b-instruct`
vowels part of each sentence (0–9 marks per 50–70 letters, sometimes none).
`qwen3-vl:4b-instruct` gave 0–1 marks per 36–38 letters and `qwen3-vl:4b` 0–1 per
16–45, so the bigger models do not do better here. Adding an inline example to
the rule moved 2B to 3–6 marks, no real gain. Asking it to "add a short vowel to
every letter" also gave 3–6 and produced one 320-character repetition loop. The
prompt therefore asks once and the code only removes what is certainly wrong.

**Hearing test.** macOS voice `Majed`, one sentence three ways: folded
(`باب مفتوح علي يسارك`), fully voweled (`هُنَاكَ بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ`),
and as the model actually wrote it. Verdict from the user: **keep** — the voweled
Arabic is clearly better. The rule stays, and `docs/SPEECH-LANGUAGES.md` §8 now
carries the two-command version of that comparison plus the advice to change the
voice rather than the spelling if the marks read badly.

**Docs.** New `docs/SPEECH-LANGUAGES.md` §8 "How the sentence is written" (the
old §8 and §9 moved to §9 and §10), D33 in `docs/DESIGN-DECISIONS.md`, D6's
exact-layer wording now names `matchForm()`, `docs/ARCHITECTURE.md`'s module map
says `normalize()` keeps the marks and both de-dup keys ignore diacritics, and
`docs/VERIFICATION.md` has the dated pass section.

**Gates.** `pnpm typecheck` 6/6 · `pnpm build` 4/4 · `pnpm lint` clean ·
`pnpm format:check` clean · `pnpm lint:md` 0 issues in 30 files · `pnpm test` 6/6
with **498** tests (core 234 · cli 65 · history 22 · web 177), up from 491: 4 new
de-dup cases and the rewritten Arabic shaping cases.
`pnpm run once -- --demo --plain --mute` exits 0, English unchanged. The process
check at the end held only the developer's own `next dev`; no `dist/main`,
`ffmpeg` or `/usr/bin/say` was left behind.

**One validation step changed.** The plan asked for
`--source file --device ./photos --language ar`. This repo has no `photos/`
folder and creating one with planted images would have proven less than a real
model run on real frames, so the Arabic pass used the synthetic source instead:
the command in the evidence table above.

---

## Follow-up — the vowels the vision model will not write

The user reported the Arabic caption arriving **without** tashkeel after this fix
shipped, and asked for full tashkeel while keeping
`qwen3-vl:2b-instruct` as the vision model. That is a different requirement from
the one above: "stop deleting the marks the model wrote" is not "make the model
write them".

### Measurement first

The default vision model was asked directly, over Ollama's API, on frames of a
composed scene: six modes (everything except `hazard` and `ask`), five
temperatures, and two wordings of the rule (the shipped Arabic one and an
English one). Nearly every answer carried **zero** vowel marks — one exception
reached 7 marks per 48 letters, and an earlier "6% with English wording" reading
turned out to be an artefact of the probe image, not the wording.

Two further levers were tested and are dead:

- **Few-shot examples.** Two fully voweled example answers inside the vision
  prompt: 2B stayed at 0% marks; 4B reached 2%. A model asked to describe a
  picture does not imitate the spelling of the examples.
- **A bigger model as the describer.** `qwen3-vl:4b-instruct` 0–2%,
  `gemini-4-hydrogen` 0–2%.

The same models were then asked to voweler a **given sentence**, with no image.
That is a text task, and the ranking changes completely:
`qwen3-vl:4b-instruct` wrote full tashkeel (74% of letters carried a mark);
`qwen3-vl:2b-instruct` 29%; `gemma3:1b` 0%; the reasoning models either refused
the input (`gpt-oss:20b` answered empty after 8.7 s, `done_reason: length`) or
took 50 s (`deepseek-r1:8b`). Reasoning models are out for a per-frame pass.

So the vision model cannot do this and the vision prompt cannot make it. The
vowels come from a second, text-only model.

### Decision

**D35** in `docs/DESIGN-DECISIONS.md`: a guarded second text-model pass. The
caption is composed exactly as before, then sent as plain text to
`qwen3-vl:4b-instruct`, and the answer is kept word by word only where it is
faithful to the caption. The vision model stays `qwen3-vl:2b-instruct`.

The guard is not optional. Unchecked, the voweller rewrote digits
(`3` → `٣٠`, `1.5` → `١٠٥`), swapped letters inside words
(`المنتصف` → `الْمَنْتَعْفِ`), replaced words with near-homographs
(`مكتب` → `مُوَكَّبٌ`), and sometimes answered with nothing. Every one of those is
worse than no vowels.

### What shipped

- **`packages/core/src/vision/tashkeel.ts`** — `addTashkeel(caption, vision, model, timeoutMs)`.
  Asks the text model for the sentence with every letter vowelled and nothing
  else, aligns the answer word by word with the caption, and keeps the voweled
  word only when its canonical spelling equals the caption's. The canonical form
  is `foldArabic()`, so marks, letter seats, hamza form and digit system all fold
  away and only the letters are compared. Punctuation comes from the caption, not
  the answer. `isFaithful()` rejects the whole answer on a changed word count,
  fewer than half the words matching, fewer than half carrying marks, or bracket
  characters. Rejection returns the caption unchanged and is logged at debug;
  failure never reaches the user, and never delays the hazard path.
- **`OllamaVision.textPass()`** — a chat call with no image: `temperature 0`,
  `keep_alive "5m"`, `num_predict 400` (reasoning models overflow 64 tokens with
  an empty answer), no thinking option, timeout 3 s, no retry.
- **`Engine`** — `tashkeel` (default on) and `tashkeelModel`. `markArabic()` runs
  after `normalize()` and before the silence gate. It is skipped when the pass is
  off, the language is not Arabic, `priority === 'high'` (hazard keeps its
  latency budget and the text is short enough to read raw), or the text already
  carries marks. It falls back to raw text on empty or failed output. Because it
  runs before the gate, a voweled refusal is caught by `isBareNone()` as usual.
- **Both hosts** — CLI `--tashkeel-model <name>` / `--no-tashkeel` and
  `PRIVATIC_TASHKEEL` / `PRIVATIC_TASHKEEL_MODEL`; web `PRIVATIC_TASHKEEL` /
  `PRIVATIC_TASHKEEL_MODEL` in `settings.ts` → `WebSession` → engine options.
  Startup-only like `PRIVATIC_RECORD`: not in the web `live` block, not in
  `RuntimeDto`, so no new UI state.
- **Docs** — D35 (with D33's wording corrected: the vision model writes almost
  nothing), `docs/SPEECH-LANGUAGES.md` §8 rewritten, `.env.example`, both README
  env tables, and the dated section in `docs/VERIFICATION.md`.

### Validation

One-sentence end-to-end run on a composed scene (flat colour fills and two
boxes, not an ffmpeg test pattern — the pattern drives the model to answer
"nothing"):

| Run                   | Sentence                                                         | Marks / letters |
| --------------------- | ---------------------------------------------------------------- | --------------- |
| pass on               | `الكرسيُ فِي الْيَمِينِ، وَالطَّاَوْلَةُ فِي الْيَسَارِ، وَالْمُسْتَوَى فِي المنتصف.`     | 26 / 47 (55%)   |
| `PRIVATIC_TASHKEEL=0` | `الكرسي بجانب المكتب، والطاولة في المقدمة، والجدران في الخلفية.` | 0 / 51          |

`المنتصف` came back unvoweled: the gate rejected that one word, which is the
guard working as designed.

- The vision model is not deterministic between runs, so the two sentences above
  differ in wording as well as marks. Verification compares marks, not words.
- No stray processes after the runs.

**Follow-up outcome.** The requirement is met within the measured limit: a full
tashkeel pass over the finished sentence behind a fidelity gate, at about 1.2 s
per analysis on this machine, with the vision model unchanged and the hazard
path untouched. `pnpm typecheck` 6/6 · `pnpm build` 4/4 · `pnpm lint` clean ·
`pnpm format:check` clean · `pnpm lint:md` 0 issues in 32 files · `pnpm test`
with **589** tests (core 277 · cli 70 · history 22 · web 220): 18 new
`tashkeel.test.ts` cases, engine cases for skip/on/off/hazard/already-voweled,
and host config tests for both switches. `pnpm run once -- --demo --plain --mute`
exits 0.

**What it does not reach.** 55% of letters, not 100%: the model leaves function
letters bare and the gate drops words it rewrites. Pushing the number higher
means either weakening the gate — unacceptable in a navigation path — or a proper
Arabic morphological voweller, which is out of scope for this project.

**Web host proof.** The same pass was verified through the built web host, since
that is where the missing vowels were first reported. After `pnpm build` and a
restart, with the source switched to a probe folder and the language set to
العربية, 8 of 9 captions arriving over 40 s were fully voweled (106 marks per
100 letters on average); the 9th took 264 ms and is the fidelity gate rejecting
the pass. The browser renders the marks. The requirement therefore holds in both
hosts. Two conditions decide whether it is visible: the running server must be
newer than the last `pnpm build`, and the language must be Arabic — outside
Arabic the pass is a no-op by design. `docs/VERIFICATION.md` records the
measurements.

---

## Follow-up: a half-voweled caption, and the first caption of a session

Two reports came back after the pass shipped.

1. `الشخصُ فِي المَقْدِمَة، إِلَى يَسَارِهِ كَرْسِيٌّ أَحْمَر، وَخَلْفِهِ بَابٌ خَشْبِي.` —
   some letters carried marks, `المَقْدِمَة` needed the shadda on the `د`
   (`المَقْدِّمَة`), and `خَشْبِي` was missing its tanwin.
2. "Still the UI does not show the tashkeel."

They turned out to be three separate bugs, one of them not in this feature at all.

**Bug 1 — the pass skipped a half-voweled caption.** The old skip test asked
whether the caption contained _any_ mark. The reported caption carries 30 marks
on 42 letters (71%): the decision was "already voweled", `addTashkeel()`
returned the text untouched and the missing marks stayed missing. The test is now
per word (`wordNeedsTashkeel()`): a word is a gap when a letter inside it has no
mark. Bare letters that Arabic leaves bare by rule do not count — the last
letter of a word, `ال` and the hamza carriers, an alef following a letter, a word-final
`و`/`ي` that is a long vowel, and a lam before a doubled letter. `needsTashkeel()`
also returns true for the pass's own imperfect output, so the next caption gets
another attempt.

**Bug 2 — the pass could remove marks.** The fidelity gate compared words after
stripping marks, so a word returned without its marks was accepted as identical
and replaced the voweled original. A bare letter had a second escape: a word with
no marks at all skipped the comparison entirely. The gate now requires strictly
more marks than it started with, and a word that comes back with fewer marks than
it went in with keeps the caption's own.

**Bug 3 — the first caption of a session lost the pass.** The pass model is a
second Ollama model with its own load. Ollama unloads it after its keep-alive, and
the request that reloads it costs 3.1–4.3 s against 1.2–3.4 s once resident. The
ceiling was 3 s, so the pass was aborted, the abort was swallowed by design, and
the caption was spoken unvoweled — exactly the symptom reported, on the first
Arabic sentence and after any idle gap. `TASHKEEL_TIMEOUT_MS` is now 8 s. Measured
on the production path with the model forced out of memory first: 8 marks in, 35
out (35 marks on 42 letters, 83%), in 3.1 s cold and 4.0 s warm. A test locks the
budget the pass asks for, because a shorter one fails without any output.

**Measured after the fixes.**

| Case                                        | Marks / letters           |
| ------------------------------------------- | ------------------------- |
| Reported caption, pass off                  | 30 / 42 (71%)             |
| Reported caption, pass on                   | 28 / 42 → 33 / 49 (67%)   |
| Composed scene, pass on                     | 35 / 42 (83%)             |
| Composed scene, `PRIVATIC_TASHKEEL=0`       | 0 / 47                    |
| Cold pass model, production `addTashkeel()` | 8 / 42 → 35 / 42 in 3.1 s |

The reported caption keeps the same word count and its own letters; the marks per
letter rise from 0.71 to 0.67 over more letters (the pass adds tanwin endings, so
the denominator grows) and `خَشْبِي` comes back `خَشْبِيٌّ`.

**What no route recovers: the shadda in `المَقْدِّمَة`.** The pass model does not
know that doubling. Five ways:

| Route                                                                                                   | Result                                                   |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Proofread round at temperature 0                                                                        | Byte-identical answer, no shadda                         |
| Proofread round ×5 at temperature 0.7                                                                   | 0 of 5 produced it; 5 of 5 corrupted other letters       |
| Prompt spelling out "every doubled letter, even one already written"                                    | Same text, `مَقْدَمَةِ`; a stricter variant returned empty    |
| Weak-word refine (ask only about the weak words)                                                        | 0% coverage gain, and the answer failed the letters gate |
| Other installed models (`gemma3:1b`, `moondream:latest`, `qwen3-vl:2b-instruct`)                        | Empty answers                                            |
| Larger general models as the pass model (`qwen3-vl:4b`, `deepseek-r1:8b`, `gpt-oss:20b`, 120 s ceiling) | Empty answers for every one of them                      |

`qwen3-vl:4b-instruct` — the pass model — also writes `المَقْدَمَةِ`. A model
upgrade alone does not help either: the three larger installed models answered
the pass request with nothing at all, so the lever is a model trained for
Arabic vowelling, selected with `--tashkeel-model` / `PRIVATIC_TASHKEEL_MODEL`.
`docs/SPEECH-LANGUAGES.md` §8 says so.

**Rejected as fixes for the cold load.** A `keep_alive` request with no prompt
returns in 6 ms and does not load the model. Token-bearing warm-ups were
inconsistent: one left the next caption at 3.3 s, one produced a caption with 0
marks, one timed out at 20 s. An immediate retry on an unmarked result gained
about two marks (24→26, 4→4). Raising the ceiling is the fix that holds.

**Also fixed: a stale server, not a code bug.** The "UI does not show the
tashkeel" report was reproduced against a `next-server` started before
`packages/core/dist` contained the pass. `next start` binds core at startup, so
that server ran the pre-pass code and no UI change could have helped. After
`pnpm build` and a restart the marks render. Stopping that server released the
`ffmpeg` holding the camera — restarting a running web host is a user-visible act
and should be asked about first.

**Made visible in the web UI.** Both reports started with "I cannot see it
working", so the web Settings page now has an **Arabic pronunciation** section:
whether the pass is on, which model does the vowelling, and a warning when that
model is not in Ollama. The two values travel in `StateDto.settings`, next to
the model and the Ollama address, because they are start-up configuration —
`WebSession.build()` reads them once, so the page reports them instead of
offering a control the server cannot honour. A value the user can change while
running would have to come from `stats.runtime` instead.

**Gates after the follow-up.** `pnpm typecheck` 6/6 · `pnpm build` 4/4 ·
`pnpm lint` clean · `pnpm format:check` clean · `pnpm lint:md` 0 issues ·
`pnpm test` with **598** tests (core 284 · cli 70 · history 22 · web 221).
`packages/core/test/tashkeel.test.ts` is now 25 cases (the old 18, plus the
coverage rule, the never-lose-marks rule and the cold-start budget); the
end-to-end A/B in `packages/core/test/engine.test.ts` is unchanged. This
supersedes the 589-test and 55%-coverage figures earlier in this artifact —
55% was one run of a caption the model happened to start half-voweled, and 83% is
what the composed-scene A/B reproduces now.
