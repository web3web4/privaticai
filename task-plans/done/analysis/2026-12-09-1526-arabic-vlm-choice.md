---
created: 2026-12-08 22:32
created_by: Strata - unsloth-qwen3-14b-q8_0
summary: 'Is a local vision model accurate in Arabic and fast enough for a live feed? No: keep qwen3-vl:2b-instruct.'
edits:
  - date: 2026-12-18 07:12
    author: '[AI: Copilot SDK]'
---

## Question

Is there a vision model that is accurate in Arabic, fast enough for a live feed, and still runs on the user's own machine — so that the Arabic output stops being a problem at the source?

Measured answer on 2026-12-09: **no, and the one candidate that changes Arabic output at all makes it worse.** `gemma4:e4b` is the only model here that writes Arabic vowel marks by itself, and it pays for that by translating the sign in `read` mode instead of reading it, and by answering the Arabic colour question wrongly in 2 of 2 samples. The default (`qwen3-vl:2b-instruct`) stays: it is the fastest warm model on this machine and it did not mix scripts once in 52 Arabic answers.

## Measured on this machine (2026-12-09)

MacBook Pro M4 Pro, Ollama 0.40.21, four saved frames from `tools/prompt-lab/data/`, and the shipped path itself: `OllamaVision` from `packages/core/dist` with `systemPrompt()` / `resolvePrompt()` from `packages/core/src/vision/prompts.ts`, `temperature 0.2`, `num_predict 128`. One process per model, one request to load it, then `guide` and `read` in Arabic and English over the four frames, three times: 48 timed calls per model, timed by core's own `latencyMs`.

`marks%` is the share of Arabic letters that carry a vowel mark, counted on the Arabic `guide` answers only. `script%` is the share of letters in those answers that are Arabic script. `leak` counts answers that core's shipped `isScriptContaminated()` rejects.

| Model                  |  GB | load  | warm p50 | script% | marks% | leak | `read` on the EXIT sign                                             |
| ---------------------- | --: | ----- | -------: | ------: | -----: | ---: | ------------------------------------------------------------------- |
| `qwen3-vl:2b-instruct` | 1.9 | 3.5 s |   162 ms |    100% |     1% | 0/24 | `EXIT Second floor` — the sign as written                           |
| `qwen3-vl:4b-instruct` | 3.3 | 5.6 s |   270 ms |    100% |     0% | 0/24 | `EXIT Second floor`                                                 |
| `gemma4:e4b`           | 9.5 | 8.5 s |   217 ms |    100% |    85% | 0/24 | `خَرْج طَابِقٌ ثَانٍ` — translated, and unstable: `خُرُوج` in another sample |
| `minicpm-v4.5`         | 6.1 | 4.2 s |   748 ms |     91% |     1% | 1/24 | `EXIT Second floor`                                                 |

This table replaces the one from the 2026-12-08 pass, which measured three calls per model best-of-3 from a throwaway script. Latency here is a warm p50 in one process, the same way `docs/VERIFICATION.md` §12 reads. Every model also had p90 spikes (1.7–2.8 s) while the previous model's memory was released; a live feed runs one model with `keep_alive`, so the p50 is the number that describes it.

The one leak was real mixed-script output from a real model, in Arabic: `minicpm-v4.5` wrote `الجدران البيضاء، الباب الوردي справاً، مقعد أحمر في اليسار.` — a Cyrillic word where "أماماً" belongs. The shipped check caught it.

## The shipped prompts, all four languages

`MODEL=<name> node tools/prompt-lab/run.mjs <label> 1` — 4 languages × 7 modes × 4 saved frames, one answer per cell, judged by the engine's own `normalize` / `isBareNone` / `isNone` verdict, with the mixed-script check and the clause repair from `packages/core/src/vision/prompts.ts` applied to every answer that speaks. "speaks" is the share of frames where an answer was expected and came; "silent" is the share where the mode must say nothing and did. 1 run per cell: 15 silence cells per language, so one cell is 7 points — these are first data points, not rates.

| Model                  | en speaks / silent | de speaks / silent | ar speaks / silent | tr speaks / silent | leaks (all repaired) | Arabic answer defects                             |
| ---------------------- | ------------------ | ------------------ | ------------------ | ------------------ | -------------------- | ------------------------------------------------- |
| `qwen3-vl:2b-instruct` | 13/13 · 14/15      | 13/13 · 7/15       | 13/13 · 10/15      | 11/13 · 12/15      | 0/112                | 5 × missing sentence ending                       |
| `qwen3-vl:4b-instruct` | 13/13 · 12/15      | 12/13 · 13/15      | 13/13 · 12/15      | 13/13 · 12/15      | 1/112                | 1 × missing sentence ending                       |
| `gemma4:e4b`           | 13/13 · 10/15      | 13/13 · 7/15       | 13/13 · 11/15      | 13/13 · 10/15      | 0/112                | wrong text in `read`, wrong colour in `ask` (2/2) |
| `minicpm-v4.5`         | 12/13 · 10/15      | 11/13 · 10/15      | 13/13 · 11/15      | 13/13 · 5/15       | 1/112                | wrong colour in `ask` (1)                         |

Two real leaks appeared here, neither of them in Arabic, and both were repaired into a truthful shorter sentence by `dropForeignClauses()`:

```text
qwen3-vl:4b-instruct  en/social:  One person visible,低头 looking down, appearing focused or concentrated.
                      repaired:   One person visible, appearing focused or concentrated.
minicpm-v4.5          tr/guide:   Kısa saçlı bir adamın üstü, beyaz bir duvara靠ictedir.
                      repaired:   Kısa saçlı bir adamın üstü.
```

The Turkish repair is worth reading: it keeps a subject with no predicate. It is not a fluent sentence, and it is not false — which is the bar the repair was built to clear.

## What follows

- **The vowelling argument for a bigger model is empty.** `gemma4:e4b` really does vowele (85% of Arabic letters carry a mark, against 0–1% for every other candidate). It buys nothing: `ichkil` vowels a caption in 3–5 ms on this machine (`docs/SPEECH-LANGUAGES.md` §8, D37), so the marks arrive either way, and gemma4 charges 9.5 GB, an 8.5 s load, and a broken `read` mode for them.
- **`read` mode is the axis a bigger model breaks.** The contract is "report the text as written". Both Qwen models and `minicpm-v4.5` return `EXIT Second floor` in Latin, which is what the sign says. `gemma4:e4b` answers in Arabic and guesses the word twice differently.
- **Accuracy, not script, is where the models disagree.** On the blank-wall fixture (a crop of a real frame, `tools/prompt-lab/mkframes.mjs`) `qwen3-vl:2b` and `:4b` describe a head and hair at the edge, `minicpm-v4.5` reports only the wall. The crop should be looked at by a human before either claim is trusted, but this is the difference that matters for a blind listener, and it is not a language difference.
- **Silence is the one thing `:4b` improves.** 12/15 rather than 10/15 in Arabic, 13/15 rather than 7/15 in German, and it is the only candidate with no Arabic answer defect. It costs 1.4 GB and 108 ms of warm p50. At 1 run per cell this is a hint, not a verdict.
- **The default is also the untidiest writer.** In Arabic it left 5 answers with no sentence ending, against 1 for each of the other three candidates. The lab flags that because the full stop is what the speech engine uses to breathe; the voweller and `normalize()` do not add one.
- **Nothing found here changes the guard's value.** The leak rate is low (1 real leak in 24 Arabic warm answers, 0 in 28 matrix answers, 1 in 112 across all languages for two of the four models) and the repair turned both matrix leaks into truthful sentences. A model choice lowers the rate; only D38 makes a wrong-script sentence unspeakable.

## What the public record says

- **Arabic scene understanding is the hard part, and small off-the-shelf models are far from accurate at it.** The ImageEval 2026 shared task ([arXiv:2608.30475](https://arxiv.org/abs/2608.30475), ArabicNLP 2026) ran Arabic visual question answering with an off-the-shelf 3B multimodal baseline (`Qwen2.5-Omni-3B`): 0.19–0.59 accuracy across its two tracks, against 0.83–0.96 for the top submissions, which fine-tuned a vision-language model on Arabic data. Picking a different small stock model does not close a gap like that; fine-tuning does, and fine-tuning is not available to a local-first POC. The Arabic `ask` failures above (wrong colour, 2/2 on `gemma4:e4b`) are the same gap seen from a laptop.
- **The strongest open multilingual vision model is on a runtime this project does not have.** Aya Vision 8B (Cohere, [arXiv:2505.08751](https://arxiv.org/abs/2505.08751)) is trained on 23 languages including Arabic and reported best-in-class among open models at its size. `ollama.com/library/aya-vision` is a 404 (re-checked 2026-12-09) and an Ollama search returns only the text-only `aya` and `aya-expanse`, so running it means a second runtime (an OpenAI-compatible server such as `mlx-vlm` on Apple Silicon) — which is the provider abstraction already sketched in `2026-12-07-1012-deploy-online-bring-your-own-local-ai.md`, not a config change.
- **Arabic-first open models are text-only or too big for this loop.** Jais 2 (Inception/MBZUAI/Cerebras, [arXiv:2608.13580](https://arxiv.org/abs/2608.13580)) ships 8B and 70B chat models with no vision; the Fanar 2 family (QCRI) is multimodal but its language model is 27B (≈16–17 GB at Q4) and it is not in the Ollama library either; ALLaM and Falcon-H1-Arabic are text. Two are installed here and neither is a `--model` value: `aya-expanse:8b` and `command-r7b-arabic` are text-only, so they answer nothing about a frame.

## Verdict

Keep `qwen3-vl:2b-instruct` as the default, keep the voweller, keep the mixed-script ladder. The measurement closes the question in its own terms: no model on this path improves Arabic accuracy for a live feed, and the candidate that changes Arabic orthography breaks the one mode whose contract is to copy text.

The next measurement worth doing is not about Arabic. Run `qwen3-vl:4b-instruct` and the blank-wall fixture past a human eye, then re-run the matrix at 3 runs per cell:

```sh
ollama pull qwen3-vl:4b-instruct
MODEL=qwen3-vl:4b-instruct node tools/prompt-lab/run.mjs silence-4b 3
MODEL=qwen3-vl:2b-instruct  node tools/prompt-lab/run.mjs silence-2b 3
```

If `:4b` keeps the silence advantage at 3 runs per cell, moving the default is a `packages/core/src/vision/ollama.ts` constant, the benchmark in `docs/VERIFICATION.md` §12, and the matrix in `docs/SPEECH-LANGUAGES.md` §7. Do not move it on the numbers above.

## Outcome

Asked whether a different vision model would fix the Arabic output. Measured four candidates on this machine through core's own request path, warm, on the shipped prompts: keep `qwen3-vl:2b-instruct`. It has the fastest warm latency (162 ms p50) and mixed script in 0 of 52 Arabic answers; `qwen3-vl:4b-instruct` is the only candidate with no Arabic answer defect and the better silence record, at +1.4 GB and +108 ms; `gemma4:e4b` is the only one that writes Arabic vowel marks itself and it breaks `read` mode to do it; `minicpm-v4.5` is the slowest and produced the only real mixed-script Arabic sentence, which the shipped check caught and the repair made safe. Orthography stays with the voweller, mixed-script safety stays with D38.

### Notes

- The two measurement scripts for this pass live in a temp directory, not in the repo: a warm latency bench (`ar-bench-d38.mjs`, per-call rows in `ar-bench-d38.jsonl`) and the stand-in Ollama used to drive the repair ladder in `2026-12-08-2147-repair-mixed-script-answers.md`. Promoting one into `tools/` is a decision, not a step in this analysis; `tools/prompt-lab/run.mjs` already takes `MODEL=`, and now records the model in every row it writes, which is what made this comparison possible without a new tool.
- The 2026-12-08 pass also measured two models that are not candidates: `gemma3:1b` answers `400 Multimodal data provided, but model does not support multimodal` in Ollama, and `moondream` returns Arabic letters that repeat one word twelve times. Both are excluded by those facts, not by latency.
- Ollama on this machine reports 0.40.21; `AGENTS.md` "Verified Environment" records 0.33.3.
- An earlier draft of this file named `aya-vision:8b` and `minicpm-v:4.6` as the two pullable candidates. Only `minicpm-v4.6` is pullable (`ollama.com/library/minicpm-v4.6` exists; `aya-vision` is a 404), and `minicpm-v4.5` is the tag measured here. `MODEL=minicpm-v4.6 node tools/prompt-lab/run.mjs minicpm46 1` is the whole procedure if that number is ever wanted.
