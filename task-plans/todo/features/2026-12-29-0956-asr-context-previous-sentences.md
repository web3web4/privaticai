---
created: 2026-12-29 09:56
created_by: Copilot (Copilot SDK in VS Code)
summary: Evaluate and safely use previous audio segments as context for final conference transcription.
---

## Context

The user wants the previous two or three voice files included with the current audio to improve transcription. The session already keeps recent text for translation, but the final speech transcription receives only its current audio. This card is independent of provisional captions.

Small exploratory probes found that concatenated audio caused models to repeat earlier sentences and sometimes lose current words. A Whisper text prompt helped one clipped example, but that is not equivalent to providing previous audio. These results are preliminary: evaluate both approaches against no context and do not assume that more context improves quality.

## Plan

- [ ] Build a reproducible local evaluation with consecutive, consented or synthetic utterances in supported languages. Include clipped beginnings, names, number changes, long sentences, pauses, silence and noise. Compare no context, the previous two and three audio segments, and previous transcript text where supported. Record word error rate, repetitions, omissions, hallucinations, latency, memory and model-specific results.
- [ ] Verify each selected engine's actual input and timestamp capabilities, including the Ollama transcription endpoint and the Whisper, Cohere and Sirocco paths in `tools/speech-server/server.py`. Add a bounded context interface only where the backend can actually honor it; report unsupported modes instead of silently ignoring requested audio. Do not assume a second uploaded file, prompt or timestamps are supported.
- [ ] For an audio-capable candidate, test joining previous audio to current audio with an explicit boundary and model-specific word timestamps. Request timestamps where supported and validate their format and alignment. Keep only the current segment when the boundary is reliable; a model without usable timestamps or another validated separation method cannot use this audio mode.
- [ ] Compare the candidate against a no-context read. A longer answer is not proof of correctness: do not use character count as a safety check. Define conservative rejection conditions for repeated context, missing or uncertain timestamps and invalid output; fall back visibly to the plain read on those conditions. Measure the extra inference cost and avoid unbounded work.
- [ ] Keep a bounded, in-memory ring in `packages/core/src/conversation/session.ts` for up to three prior accepted source segments and transcripts. One session has one microphone; output channels are translations, not separate input microphones. Bound total duration and bytes, preserve chronological order, clear the ring on session restart or stop, and never write context audio to history or send it outside the configured local backend.
- [ ] Define whether failed, silent, discarded, forced-cut and overlapping segments enter the ring; test each case. Only finalized, eligible segments may become context. Keep the existing translation text context separate from the new transcription context.
- [ ] Add an opt-in validated web setting for the context mode and count. Start with context disabled until the per-engine evaluation shows a benefit without unacceptable regressions. Document audio versus text behavior, latency and unavailable engines in `apps/web/src/server/settings.ts`, `.env.example` and README.
- [ ] Extend existing flat tests in `packages/core/test/transcribe.test.ts`, `packages/core/test/session.test.ts` and `apps/web/test/speech-engine.test.ts`. Cover transmitted context, limits, order, clearing, unsupported engines, boundary filtering and fallback. Test server-side model adapters with fakes or an explicit local smoke test; do not claim a fake HTTP server tests Python inference.
- [ ] Accept an engine and mode only after recording per-language results against the no-context baseline, including no repeated previous sentence and no material current-word loss. If no audio method meets the bar, leave it unavailable and record the result rather than substituting text while claiming the audio request was fulfilled.
- [ ] Update `docs/ARCHITECTURE.md`, the relevant design decision and README for the implemented behavior. Run the project quality gates and a real microphone pass. Check and stop only processes started for validation.

## Rationale

Previous audio may preserve pronunciation and prosody that text loses, but a model may transcribe it again or omit words at the boundary. Text context is a useful comparison and possible separate mode, not a replacement for the user's audio-context request.

---

## Outcome

_(To be filled in when this is complete.)_
