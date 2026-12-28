---
created: 2026-12-27 18:27
created_by: 'copilot'
summary: 'Where conference mode loses transcription and translation quality, and what to change first.'
issue:
pr:
---

## Context

The user asked which areas can be improved to raise transcription and translation quality in conference mode.

## Plan

- [x] Trace the path: browser capture, segmenter, transcription, dialect rewrite, translation, checks
- [x] Measure the suspected limits on the local models
- [x] Rank the improvements

---

## Outcome

### Summary

These runs reproduce specific failures, but they do not show which losses dominate in real conferences. Silent text truncation is a confirmed correctness bug. The long segment and all-or-nothing translation failures are also reproduced; the proposed segment limits and sentence-by-sentence path still need latency and quality checks. Build an evaluation set before tuning capture or choosing a different model.

### What was measured

2026-12-27, Apple M1 Max, Ollama 0.40.21, `gemma4:e4b` for both speech and text, the built `packages/core`. Audio was synthetic (`say`, one clean voice, no room noise). Each case ran once.

| Case                                                                   | Result                                                                       |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 42 s of talk with normal sentence pauses, through `SpeechSegmenter`    | 1 segment of 43 s                                                            |
| Transcription, 10 to 42 s                                              | complete and correct apart from one name spelling                            |
| Transcription, 30 to 120 s                                             | word count grows with length; no loss seen                                   |
| 40 numbered sentences, English to German, cap of 400 tokens as shipped | `done_reason=length`, stops inside item 17, check says `ok`                  |
| 12 sentences, English to Arabic, with one name left in Latin letters   | `language-mismatch`: the whole segment is shown in English                   |
| The sentence with that name, translated alone                          | name written in Arabic letters, passes                                       |
| "half past twelve", "sixty two", English to German                     | both wrong in the 12-sentence call (11:30, 26); "sixty two" also wrong alone |
| "62", as the recogniser writes it                                      | correct                                                                      |
| "white canes", "sighted guide", English to Arabic                      | "white crutches", "visual guide"                                             |

### Improvements, most important first

1. **Stop silent truncation** (confirmed bug). At the time of this measurement, `textPass()` in `packages/core/src/vision/ollama.ts` capped answers at 400 tokens and ignored `done_reason`. It served translation, dialect rewrite and the model vowel pass. `checkTranslation()` and `checkRewrite()` reject some invalid answers, but neither detects a plausible-looking answer cut short. Scale the cap with the input length and treat `length` as a failure.
2. **Cut shorter segments** (observed latency; proposed limits untested). At the time of this measurement, `packages/core/src/audio/segment.ts` ended a segment after 700 ms of silence or at 120 s. The 42-second sample stayed in one segment, so fluent speech can wait close to the hard limit for a caption. A shorter pause after about 10 s and a hard cut around 20 to 25 s at a quiet point are hypotheses to test. They remain below Gemma 4's 30-second audio clip limit in Ollama.
   - D48 says the defaults copy the browser recorder. They do not: in `apps/web/src/components/use-talk.ts`, 4 s is how long it waits for speech to start, and a recording stops at 12 s after speech starts. The segmenter keeps 4 s of earlier audio and stops at 120 s. A 300 to 500 ms lead-in is a starting point to test, not a measured threshold.
3. **Translate and check sentence by sentence.** One refused sentence should not erase the other sentences in a segment. This matches the prompts, which ask for one spoken sentence and forbid a second. Join successful results into one caption while marking any refused sentence as partial. Separate calls may add latency, so measure both the delay and how often a refusal affects neighboring text.
4. **Build an evaluation set before tuning.** No accuracy figure exists for conference mode. Use consented recordings, opt-in local storage, human-checked transcripts and reference translations. Score word error rate, omissions, numbers and names. A few synthetic runs are useful for regressions but cannot establish room performance.
5. **Give the translator context and a glossary.** Each segment is translated alone. Pass the previous one or two sentences as context only, plus a per-talk list of names and terms. Ollama ignores the transcription `prompt` field for Gemma 4, so names misheard by the recogniser can only be fixed in a text step. The `/setup` translation rules are shared with Talk, so a glossary needs its own setting.
6. **Compare models.** The speech model and the text model are separate settings already (`PRIVATIC_CONFERENCE_SPEECH_MODEL`, `PRIVATIC_CONFERENCE_TEXT_MODEL`), and both fall back to the Talk models, `gemma4:e4b` by default. Try a larger Gemma 4 and a translation-specific model for text. None was tested.
7. **Tune capture for a room.** Not tested with real audio.
   - The loudness floor is fixed (0.01). Steady noise above it means no silence, so only the hard ceiling cuts. A quiet or distant speaker below it starts no segment, and nothing reports the loss. Use a floor that follows the room noise.
   - `use-room-audio.ts` turns on echo cancellation, noise suppression and automatic gain, which are made for calls. Compare with each one off.
   - It resamples by linear interpolation with no low-pass filter. Ask for `new AudioContext({ sampleRate: 16000 })` and let the browser resample.
8. **Guard numeric meaning, not digit presence.** The observed error was a number spoken as words and translated to a different value. A check that only compares digits in source and output would miss that case. Normalize numeric expressions in the supported languages and scripts, then warn on value mismatches; do not reject or silently rewrite a translation based on this heuristic.
9. **Dialect rooms.** The speech model is told only `ar`, so its prompt says "Arabic", not Egyptian; D49 says the variety is asked for by name. The rewritten sentence gets vowel marks before it is translated. Test translating the unmarked text and adding marks only for display and speech.

### Already in `todo/notes.md`

- `gemma4:e4b` sometimes writes its transcription instructions into the caption.
- Nothing checks the language of a transcript.

### Notes

- No source file changed.
- Not measured: real room audio, Arabic, German or Turkish speech input, a live microphone session, other models, or the proposed segment and sentence-level trade-offs.

### Review

2026-12-28, reviewer-1. Verdict: **accepted with corrections to the conclusions**.

- The baseline code confirms the fixed 400-token cap, missing truncation check, 700 ms silence gap and 120 s segment ceiling. The reported single-run failures support those specific observations, not the broader claim that text handling is the dominant source of real-room errors.
- I narrowed the summary to separate the confirmed truncation bug from proposed changes that still need evaluation. Sentence-by-sentence translation can add latency, so the report now calls for measuring that trade-off.
- The proposed digit-presence warning did not address the observed spoken-number error. I replaced it with a numeric-value check, with a warning-only requirement.
- The Gemma 4 clip limit and ignored transcription prompt are confirmed for Ollama 0.40.21. Real-room performance remains unverified.
