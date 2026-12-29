---
created: 2026-12-29 09:56
created_by: Copilot (Copilot SDK in VS Code)
summary: Evaluate conference translation using the original speech and its settled transcript.
---

## Context

The user wants the conference translator to receive both the original voice and its transcription. The conference session already makes the segment WAV in `runSegment()` and produces target-channel translations in `answerChannel()` and `translateSentences()` in `packages/core/src/conversation/session.ts`. Its source channel shows the words as heard; it is not a translation.

Exploratory probes did not find a working audio-plus-text translation path through the installed Ollama interface. The requested direction is a local audio-capable model in the speech server. No suitable candidate has been measured on the project's language pairs. This card is independent of the draft and context cards.

## Plan

- [ ] Establish a reproducible baseline using the existing conference evaluation fixtures and `tools/model-bench/run.mjs translate` where appropriate. Include the same source audio, final transcript, target language and glossary for both paths. Measure translation quality, omissions, hallucinations, refusal rate, latency, memory and model load for each supported language pair. Use consented or synthetic audio and keep it local.
- [ ] Evaluate locally runnable audio models that accept both audio and text instructions. Confirm model license, pinned revision, model format, language support, installation size and API behavior. The candidate must translate the actual supplied audio and transcript, not merely transcribe or ignore one input. Record the results. If no candidate provides a meaningful quality benefit within the conference latency and hardware budget, stop and document that outcome.
- [ ] Add the selected model as an optional, explicitly requested download in `tools/speech-server/server.py`. Follow the existing `Repo` entries and `download`, `list` and `serve` subcommands; do not make `pnpm speech:setup` download it by default. Update setup guidance and describe any new or changed dependency before adding one.
- [ ] Add a local audio-translation route with validated model, target language, transcript and original WAV inputs. Preserve the existing origin restriction and upload limits, bound combined input size and request time, and return explicit errors for unavailable models, unsupported languages and invalid input. Keep the existing transcription route unchanged.
- [ ] Account for `ThreadPoolExecutor(max_workers=1)`: concurrent channel requests, transcription and optional partial reads share a worker. Benchmark scheduling, model loading and final-caption delay. Bound queued work and avoid assuming that aborting an HTTP request cancels running inference. Do not retain or log audio, transcripts or glossary contents.
- [ ] Add a typed client in `packages/core/src/llm/`, using existing endpoint, timeout and error patterns. Inject it from the web host into the conference session. Keep core at one runtime dependency and do not write audio to a temporary file in core.
- [ ] Pass the WAV already produced by `runSegment()` and the settled transcript to target-channel translation. Define how the dialect-rewritten source, original as-heard text, glossary, previous text context and target variety are supplied without losing their distinct meanings. Preserve one source transcription per segment, source-channel behavior and channel ordering. Do not translate provisional drafts.
- [ ] Preserve the existing output checks, refusal reporting, sentence handling, Arabic vowelling and caption outcomes. Check audio-model output with the applicable existing translation validation before display or speech. If the audio path is unavailable, times out, returns an invalid answer or is refused, report the reason and use the existing text path where its budget permits; otherwise preserve the existing explicit source-only outcome. Never present an invalid answer as a translation.
- [ ] Add a validated web setting, disabled by default, for selecting this path. Show unavailable model and unsupported language states; do not trigger downloads automatically. Document configuration, fallback, storage and latency implications in README and the web settings reference.
- [ ] Add focused tests in the existing flat `packages/core/test/` and `apps/web/test/` folders. Verify the audio and transcript sent for the correct segment and channel, original versus rewritten text, glossary, multiple channels, missing model, timeouts, refusal, fallback, validation, source channel and no drafts. Test the Python route with a local smoke test or an appropriate existing test harness, and clearly distinguish fake-client tests from model validation.
- [ ] Run the project quality gates and a real conference microphone pass with the feature on and off, including noise and ambiguous names. Record per-language measurements and fallback behavior. Update `docs/ARCHITECTURE.md`, the relevant design decision and `docs/SPEECH-LANGUAGES.md`. Check and stop only processes started for validation.

## Rationale

Audio may carry cues that a transcript omits, but adding it does not guarantee a better translation or prevent the model from mishearing. The transcript remains an explicit input and a basis for validation; neither input makes the output automatically trustworthy. The measured gate avoids shipping an expensive additional model without evidence that it helps.

---

## Outcome

_(To be filled in when this is complete.)_
