---
created: 2026-12-08 21:47
created_by: Strata - unsloth-qwen3-14b-q8_0
edits:
  - date: 2026-12-09 11:08
    author: Strata - unsloth-q8_0
---

## Context

An Arabic answer can carry letters from another script inside an otherwise Arabic sentence:

```text
الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَالْ沙发上 يَمِينُهُ، وَالنَّبَاتَاتُ عَلَى الْجِدَارِ الْأَيْسَرِ.
```

The vision model writes the foreign word. The tashkeel pass cannot be the source: its guards keep only words that come back unchanged, so a word it did not recognise is passed through, never inserted. The negative line now in the Arabic rule (`ولا تكتب أي حرف صيني أو ياباني أو كوري أو سيريلي`) lowers the chance and does not remove it, and the leak has not reproduced on demand, so the fix has to hold whatever the cause is.

Rejecting the whole answer was already in the tree: `isScriptContaminated()` in `packages/core/src/vision/prompts.ts`, and the engine treating a contaminated answer as `empty`. That is the safe floor and it stays as the last step. It is not a fix — in the sentence above it loses the one thing the user asked for, which is what stands to the right.

## Plan

- [x] Keep `isScriptContaminated(text, lang, mode)` as the detector. It checks letters only (`\p{L}`), so digits, `%` and punctuation pass; Arabic still admits Latin (a brand name, `WIFI`); `read` stays exempt because its content is the visible text.
- [x] Add `dropForeignClauses(text, lang)` next to `normalize()` in `prompts.ts`: split on the clause marks these models write (`، ؛ , ; 。 . ! ?`), drop every clause that still holds a foreign letter, re-join, and return `null` unless a whole clause survives. For the sentence above it returns

  ```text
  الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَالنَّبَاتَاتُ عَلَى الْجِدَارِ الْأَيْسَرِ.
  ```

- [x] Declare the repair policy in the mode table instead of a branch: `ModeSpec.prunable` is `true` for `guide`, `person` and `social`, `false` for `read`, `find`, `hazard` and `ask`. No host and no engine branch names a mode.
- [x] Run the ladder in `Engine.analyze()`, where the scheduled loop, `describeNow()` and the hazard check all pass, so a one-shot answer is repaired too. `system`, `prompt` and `frame.jpeg` are already in scope there.
  1. `hazard` (priority `high`): no repair, no second call — reject as before.
  2. A mode with `prunable: false`: ask once more, and if that answer is contaminated too, reject rather than prune.
  3. Every other mode: ask about the same frame once more with the same `system` and `prompt`, and use the retry when it comes back clean. Best-effort — a retry that throws, is late, or comes back empty falls through to the next step and never takes the error path. Skipped when the first answer already took its time (over `SCRIPT_RETRY_LIMIT_MS`, 8 s), so a slow model is not made slower.
  4. Still contaminated: prune with `dropForeignClauses`, and if that leaves nothing, `empty` — nothing spoken.
  5. The detector runs again on whatever the ladder returns, so the reject floor does not have to trust the repair.
- [x] Report every discarded answer through a `discarded` event carrying `DiscardedInfo` (mode, frame, the text as written, the outcome, what was spoken instead, repair time). A leak that turns into a slightly shorter sentence is otherwise invisible.
- [x] Show it without speaking it: one summary line plus a debug-log pair in the terminal, one `aria-hidden` card in the page. See "Shown, not spoken" below.
- [x] Measure it in `tools/prompt-lab`: `run.mjs` now asks core's own detector whether each answer is contaminated and records what `dropForeignClauses` would have kept, so `run.mjs <label>` prints a mixed-script rate per language and a repaired rate, and `fails.mjs` prints the kept sentence next to the rejected one.
- [x] Tests: detector and pruner per language and per mode; the ladder — retry clean, retry contaminated so the pruned clauses are spoken, `hazard` without a second call, `ask` rejecting instead of pruning, the retry re-using the same frame, one report per distinct raw text; the terminal transcript.
- [x] Document the shipped behaviour: a closing subsection in `docs/SPEECH-LANGUAGES.md` §8, where the other "is this sentence worth speaking" rules live, and a README section 7 row for an Arabic sentence that loses a phrase; the reason and the trap as `docs/DESIGN-DECISIONS.md` D38; `docs/ARCHITECTURE.md`'s engine-event list now names `discarded` and `analysis`.
- [x] Quality gates plus an Arabic smoke run.

## Rationale

**A ladder, not one decision.** Three repairs cost nothing to detect and differ only in what they give up. A retry is the only one that can keep the whole sentence, because it is a fresh independent answer with no fidelity risk. Pruning is free and deterministic but can only remove, never name. Rejecting is always available and always safe. Trying them in that order keeps the most true information the model is willing to give.

**Prune a whole clause, never a word.** `وَالْ يَمِينُهُ` — "and on its right" with the object gone — is a sentence that invites the user to reach for something that was never named. A clause in these answers is one statement of the form _thing is at position_, so dropping one leaves the others independently true.

**`ask` and `find` do not prune.** Their answer is one statement that answers a question. Pruning can quietly delete the part that was asked about and leave a true sentence that answers nothing, which is worse than silence.

**`hazard` does not repair at all.** It is the high-priority channel: it must not wait for a second model call, and a partial hazard sentence is the one case where less information is actively dangerous. The next hazard check asks again about a newer frame.

**Shown, not spoken.** A rejected answer that nobody can read cannot be fixed, so all three hosts keep it visible — and none of them may say it. The terminal is the hard case: its transcript is read back by the user's screen reader, so a printed raw answer would speak the exact letters the engine just refused. The HUD therefore prints `mixed-script answer (guide) — the mixed clause was dropped` and nothing else; both sentences go to the debug log, which is off until `LOG_LEVEL=debug` and is a developer surface, not a narration surface. In a plain (piped) run the same split holds, because there the logger is the transcript and the raw lines sit one level below it.

The page can show the text without risk, because visual text is not spoken by the app — except that VoiceOver reads the page too. So `components/discarded-card.tsx` is `aria-hidden="true"`: strike-through text as written, the outcome in words, and the sentence that was actually spoken under it. It is the same rule the voice follows, applied to the DOM.

Core only emits. The event and its payload (`DiscardedInfo`, exported through `/types`) live in core; each host decides the surface, and no host learns about mixed scripts from another host.

**Why not the other options.** Translating the foreign word through the text model adds a second model that can be wrong about a word it picked from the same scene, and the pass cannot be checked the way the vowelling pass can — a vowelling repair must return the same words, a translation repair must not, so `tashkeelGuards.ts` cannot vouch for it. Cutting the foreign word out is the broken-phrase case above. Constraining the decoder to one script is the only true prevention, but Ollama exposes no script allow-list on the request this code sends (`/api/generate` with `temperature`, `num_predict`, `thinking_budget`), and a grammar strict enough to force Arabic letters also rejects digits and any brand name. Prompt wording stays as the cheap mitigation and the prompt-lab measurement is what tells us whether it is enough.

**Record stays honest.** A repaired answer records the text that was spoken. A rejected one records `empty` with the text as written, because that row is the only place the rejected answer survives when recording is on. With recording off it survives in the card and the debug log.

---

## Outcome

A contaminated answer is now repaired instead of only refused, and the answer that could not be used stays visible without ever reaching a voice.

`packages/core/src/vision/prompts.ts` gained `dropForeignClauses()` and `hasForeignLetter()`, and the mode table gained `prunable`, so which modes may lose a clause is one column of the table that already drives keys, help text and the web mode bar. `packages/core/src/pipeline/engine.ts` runs the ladder in `analyze()` — retry, prune, reject — and emits `discarded` with `DiscardedInfo` (`packages/core/src/types.ts`, exported through `/types`) for whatever it threw away. `hazard` is excluded by priority, `read` by the detector itself.

The CLI prints one summary line per discarded answer and puts both sentences on the debug log; the web page renders the `aria-hidden` **Not spoken** card. Both hosts subscribe to the same event and neither knows how the other displays it. `tools/prompt-lab/run.mjs` measures the shipped detector and repair rather than a copy of them, which is what makes "is the Arabic rule good enough" a number. The behaviour is documented where a reader meets it: the closing subsection of `docs/SPEECH-LANGUAGES.md` §8, a README section 7 troubleshooting row, `docs/ARCHITECTURE.md`'s event list, and `docs/DESIGN-DECISIONS.md` D38 for the reason and the trap.

### Validation

| Command                                                             | Result                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                                    | 10/10 tasks                                                                           |
| `pnpm build`                                                        | 6/6 tasks, web `Compiled successfully`                                                |
| `pnpm test`                                                         | 10/10 tasks — core 334, cli 163, web 261, history 22, settings 14, remote 50          |
| `pnpm lint:md`                                                      | 0 issues over 39 files                                                                |
| `pnpm run once -- --demo --mode guide --language ar --plain --mute` | `أَمَامَكَ جَدَارٌ رَمَادِيٌ، وَتَحْتَهُ جَدَارٌ بَنِيٌّ…` , exit 0                                          |
| `node tools/prompt-lab/run.mjs mixed-script 1`                      | `ar … mixed-script 0% (repaired -)` over 48 answers, p50 432 ms — no leak in that run |

`pnpm lint` and `pnpm format:check` still fail, and every remaining failure is in the concurrent Bluetooth-ring work: three unused-import errors (`packages/cli/test/keyboard.test.ts`, `packages/remote/src/controller.ts`) and eleven unformatted files under `packages/remote`, `packages/cli/src/{config,remote,ui/keyboard}` and `apps/web/src/components/{cue,remote-settings-form}`. Nothing in the scopes touched here fails eslint or prettier.

Tests added here: 20 in core (the ladder and the `prunable` policy in `packages/core/test/engine.test.ts`, the detector, pruner and policy column in `packages/core/test/prompts.test.ts`) and 6 in `packages/cli/test/hud.test.ts`, which is new and asserts what a screen reader would read back. The other numbers in the table include the concurrent ring-remote work, which owns `packages/remote` and its own cli and web tests.

### Notes

- **The page has no path from a refused answer to a voice**, and it is structural: `use-hud.ts` calls `speak()` in two places — the `caption` handler, and `repeatLast`, which replays `lastSpokenRef`, text that was already spoken. A `discarded` event only sets state for the card. This is a code-level check, not a test: the web suite runs in Node with no DOM (`apps/web/test/speech.test.ts` records that), so a hook that calls `speechSynthesis` cannot be driven here. `packages/cli/test/hud.test.ts` is the tested half of the same rule, because the terminal has the same exposure through the screen reader.
- **The detector is the contract, the repair is not.** `dropForeignClauses` is only reached when `isScriptContaminated` already said no, so tightening the detector automatically narrows the repair. The two are tested against the same fixtures.
- **Arabic test fixtures cannot use Latin.** `ANSWER_SCRIPTS.ar` allows Latin on purpose, so a "contaminated" Arabic fixture must use a third script (the fixtures use CJK). A fixture written with `red` or `blue` looks right and proves nothing.
- **A capture group in the splitter was the bug.** `String.split()` drops the separators when the pattern has no capture group, so the first version of `dropForeignClauses` lost each clause mark and then swallowed the following clause as a mark — the foreign clause survived pruning. `CLAUSE_MARKS` is `/([،؛,;.!?。؟])/u`.
- **The retry is gated on the first answer's latency**, not on a timeout of its own: 8 s. Measured warm cost of the second call was 0.28–0.45 s, and only ever on an answer that was going to be unusable anyway.
- **Prevention is measured, but thinly.** `node tools/prompt-lab/run.mjs` reports a mixed-script percentage per language from core's own detector. One pass of 112 answers (4 languages × 7 modes × 4 frames, `qwen3-vl:2b-instruct`) measured 0%, and the leak has still not reproduced from a real model on demand. One sample per cell is not a leak rate; it is the first point on one.
- **The ladder was watched in a real terminal run.** The leak cannot be provoked from a model, so it was provoked from a stand-in Ollama that returns the field sentence on demand. All three outcomes, plus the `hazard` single-call rule and the debug pair, are recorded with their observed output in `docs/VERIFICATION.md`, "Mixed-script repair pass deltas (2026-12-09)".
- **A discarded `--once` run exits 1**, the same as any frame with no usable answer, and a legitimate `لا شيء` still exits 0 with `nothing to report`. Nothing here changed that contract; it is recorded because the exit code is how a script notices a silent frame.
- **The web side is untested and unverified.** The leak has not reproduced, so the card has never been seen, and the suite has no way to drive an engine event into the SSE stream: `apps/web/test/session.test.ts` mocks `ensure()` and its fake engine has no `on()`, so no `engine.on(...)` handler in `server/session.ts` is covered, this one included. The `discarded` wiring is therefore three lines that match the `silent` handler beside them — event, `DiscardedDto`, broadcast — plus a presentational component. Closing that gap needs a fake engine that is an `EventEmitter`, which is a change to every session test, not to this task.
- The model-choice question raised in the same conversation is measured separately in `task-plans/done/analysis/2026-12-09-1526-arabic-vlm-choice.md`. That analysis is the place to look before concluding a different model would make this ladder unnecessary.
