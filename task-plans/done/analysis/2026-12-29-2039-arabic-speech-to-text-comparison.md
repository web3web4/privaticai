---
created: 2026-12-29 20:39
created_by: 'Copilot (Copilot SDK in VS Code)'
summary: 'Cohere Transcribe 2.0 against other Arabic speech-to-text and translation models, with dates, licences and scores (2026-12-29).'
issue:
pr:
---

## Context

The user brought a list of free Arabic speech recognition and translation models and asked how `cohere-transcribe-2.0` compares. The list does not include `cohere-transcribe-2.0`. The comparison is kept so it can be checked again later.

## Plan

- [x] Compare the speech models on one shared benchmark.
- [x] Check the claims in the list against model cards and announcements.
- [x] Record publication dates, licences, sizes and sources.

## Rationale

Model authors report scores on different tests. Only scores from one leaderboard are compared directly.

---

## Outcome

All facts below were read on 2026-12-29. No model was run for this card.

### Verdict

- `cohere-transcribe-2.0` has a better Arabic score than every model in the list that has a comparable score.
- Only Sirocco scores slightly better, and its licence forbids commercial use. It is not in the list.
- Keep `cohere-transcribe-2.0` in this project. Jais Speech is the one model worth testing next, for Arabic vowel marks and dialect detection.

### Speech models: publication and licence

"Published" is the day the model repository was created on Hugging Face. It can differ from the announcement day. "On leaderboard" is the day the Arabic leaderboard added the model. A dash means it was not looked up, or the model is not on the leaderboard.

| Model                                                                                                                      | Published                    | On leaderboard | Parameters   | Licence                       |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------- | ------------ | ----------------------------- |
| [`cohere-transcribe-2.0`](https://huggingface.co/CohereLabs/cohere-transcribe-2.0)                                         | 2026-12-04                   | 2026-12-07     | 2.15 billion | Apache 2.0                    |
| [`cohere-transcribe-2.0-nano`](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano)                               | 2026-12-04                   | 2026-12-07     | 0.46 billion | Apache 2.0                    |
| [Sirocco-ASR-v1](https://huggingface.co/AI71ai/Sirocco-ASR-v1) (not in the list)                                           | 2026-11-23                   | 2026-12-01     | 2.1 billion  | CC BY-NC 4.0 (non-commercial) |
| [Jais Speech (`IFM/Jais-ASR`)](https://huggingface.co/IFM/Jais-ASR), announced 2026-10-15                                  | 2026-10-06                   | 2026-10-18     | 5.7 billion  | Apache 2.0                    |
| [Whisper Arabic Dialectal V2](https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2)                        | 2026-07-12                   | —              | 1.54 billion | Apache 2.0                    |
| [`cohere-transcribe-arabic-07-2026`](https://huggingface.co/CohereLabs/cohere-transcribe-arabic-07-2026) (not in the list) | 2026-06-18                   | 2026-07-07     | 2.07 billion | Apache 2.0                    |
| [Whisper Arabic fine-tune, 8-bit](https://huggingface.co/dev-ahmedhany/whisper-large-v3-arabic-ft-v3-ct2-int8)             | 2026-05-02                   | —              | 1.5 billion  | Apache 2.0                    |
| [`cohere-transcribe-03-2026`](https://huggingface.co/CohereLabs/cohere-transcribe-03-2026) (not in the list)               | 2026-03-24                   | 2026-04-16     | 2.07 billion | Apache 2.0                    |
| [Whisper large-v3 Turbo](https://huggingface.co/openai/whisper-large-v3-turbo)                                             | 2024-10-01                   | —              | 0.81 billion | MIT                           |
| [Whisper large-v3](https://huggingface.co/openai/whisper-large-v3)                                                         | 2023-11-07                   | —              | 1.54 billion | Apache 2.0                    |
| [Faster-Whisper](https://github.com/SYSTRAN/faster-whisper), a runtime, release 1.2.1 on 2025-10-31                        | 2023-02-11 (code repository) | —              | runs Whisper | MIT                           |

### Arabic scores

Source: [Open Universal Arabic ASR Leaderboard](https://huggingface.co/spaces/elmresearchcenter/open_universal_arabic_asr_leaderboard), last update 2026-12-09. Values are word error rates in percent, except the character error rate column. Lower is better.

The six test sets are SADA (Saudi broadcast), Common Voice (read Modern Standard Arabic), MASC clean and noisy, MGB-2 (broadcast news) and Casablanca (conversation in eight dialects).

| Model                              | Average | Average character error rate | SADA  | Common Voice | MASC clean | MASC noisy | MGB-2 | Casablanca |
| ---------------------------------- | ------- | ---------------------------- | ----- | ------------ | ---------- | ---------- | ----- | ---------- |
| Sirocco-ASR-v1                     | 19.34   | 6.91                         | 26.26 | 4.93         | 14.82      | 22.19      | 7.38  | 40.46      |
| `cohere-transcribe-2.0`            | 19.96   | 7.35                         | 26.89 | 4.27         | 14.98      | 22.75      | 8.46  | 42.42      |
| `cohere-transcribe-2.0-nano`       | 22.29   | 8.51                         | 30.61 | 6.13         | 15.61      | 24.35      | 9.51  | 47.53      |
| Jais Speech                        | 22.82   | 8.31                         | 30.52 | 8.59         | 16.14      | 25.47      | 9.60  | 46.61      |
| `cohere-transcribe-arabic-07-2026` | 24.19   | 11.46                        | 36.83 | 5.27         | 16.35      | 25.65      | 15.33 | 45.68      |
| `cohere-transcribe-03-2026`        | 30.67   | 16.37                        | 60.11 | 8.17         | 8.66       | 19.01      | 25.33 | 62.71      |
| `gemma4:e4b` (this app's default)  | 32.98   | 13.71                        | 43.40 | 19.65        | 24.86      | 33.59      | 17.72 | 58.63      |
| Whisper large-v3                   | 36.86   | 17.21                        | 55.96 | 17.83        | 24.66      | 34.63      | 16.26 | 71.81      |
| SeamlessM4T V2                     | 38.16   | 17.03                        | 62.52 | 21.70        | 25.04      | 33.24      | 20.23 | 66.25      |
| Whisper large-v3 Turbo             | 40.05   | 18.87                        | 60.36 | 25.73        | 25.51      | 37.16      | 17.75 | 73.79      |

The `gemma4:e4b` row is the leaderboard's run of `google/gemma-4-E4B-it`, not of the Ollama build.

Two Whisper fine-tunes are not on the leaderboard. Do not compare their scores with the table:

- Dialectal V2 reports 32.0% on its own balanced test of 13 dialects.
- The 8-bit fine-tune reports 26.6% as the average of Modern Standard, Egyptian, Levantine and Gulf Arabic, on 100 clips each. On Modern Standard Arabic it is worse than plain Whisper large-v3 (10.52% against 8.51%).

### Cohere Transcribe 2.0 against Jais Speech

|             | `cohere-transcribe-2.0`                                         | Jais Speech                                                                             |
| ----------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Languages   | 14, including Arabic, English and German; no Turkish            | Arabic (19 country dialects), English, French, Spanish, Italian; no German or Turkish   |
| Extras      | word timestamps, forced alignment, verbatim or clean transcript | Arabic vowel marks, dialect label, "no speech" signal                                   |
| Missing     | live streaming, custom vocabulary, speaker labels               | word timestamps are not mentioned on the model card                                     |
| Size to run | the app uses 8-bit MLX weights                                  | 11.4 GB full weights, about 12 GB of graphics memory; smaller GGUF and MLX builds exist |

Cohere advises setting the language explicitly for clips under 4 seconds. Its [technical report](https://cohere.com/research/papers/cohere-transcribe-2-0-robust-speech-recognition-with-timestamps-2026-12-07) is dated 2026-12-07.

### Corrections to the list

- Faster-Whisper is not a model. It runs Whisper faster with less memory and does not by itself improve accuracy.
- Jais Speech's requirements are known; see the table above.
- Jais Speech led the models its authors compared at the [announcement](https://ifm.ai/jais3/press-release/) on 2026-10-15. Cohere 2.0 and Sirocco score better since.

### Translation models in the list

`cohere-transcribe-2.0` does not translate, so it is not comparable with these. All except SeamlessM4T V2 take text, after speech recognition. Translation quality was not compared.

| Model          | Published (repository checked)                | Licence                                    |
| -------------- | --------------------------------------------- | ------------------------------------------ |
| NLLB-200       | 2022-07-08 (`facebook/nllb-200-3.3B`)         | CC BY-NC 4.0 (non-commercial)              |
| SeamlessM4T V2 | 2023-11-29 (`facebook/seamless-m4t-v2-large`) | CC BY-NC 4.0 (non-commercial)              |
| MADLAD-400     | 2023-11-27 (`google/madlad400-3b-mt`)         | Apache 2.0                                 |
| Qwen 3         | 2025-04-27 (`Qwen/Qwen3-8B`)                  | Apache 2.0                                 |
| MarianMT       | 2022-03-02 (`Helsinki-NLP/opus-mt-ar-en`)     | Apache 2.0 for this pair; differs by model |

### This project

- The web app already runs `cohere-transcribe-2.0`, `whisper-large-v3-turbo` and, for non-commercial use, Sirocco ([decision D54](../../../docs/DESIGN-DECISIONS.md)).
- The [project's own measurement](../../../docs/VERIFICATION.md) (section 14) used a synthesized Modern Standard Arabic voice. It does not separate these models.

### Not verified

- No dialect speech, real microphone audio or mixed-language speech was tested here.
- Jais Speech was not run on this machine.

### How to check again

Read the current leaderboard scores from its [source file](https://huggingface.co/spaces/elmresearchcenter/open_universal_arabic_asr_leaderboard/blob/main/app.py). Read publication dates and licences from `https://huggingface.co/api/models/<model>`.

### Notes

The card went to `done/` at the user's request, without a separate review.
