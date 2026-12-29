---
created: 2026-12-29 08:52
created_by: Copilot (Copilot SDK in VS Code)
summary: Show provisional conference transcripts during speech and replace each with the settled sentence.
---

## Context

The conference board waits for `SpeechSegmenter` to close a segment before it can show a caption. The requested experience is a provisional transcript after roughly one to three words, followed by replacement of the whole provisional sentence when the final read is ready. This is a latency target, not a guarantee: word rate, model latency and machine load vary.

The work is split into three plans:

1. This card: provisional source transcript and final replacement.
2. `asr-context-previous-sentences`: previous audio or text as context for final transcription; independent of this card.
3. `translate-from-audio`: give the conference translator the original audio and final transcript; independent of this card.

Exploratory probes on one Apple Silicon machine with `mlx_audio` 0.6.13 found that repeatedly decoding a growing utterance produced readable updates, while an attempted Whisper streaming setup emitted no partials. The measurements used short synthetic samples and throwaway scripts. Reproduce them with the actual supported models and representative speech before selecting a decoder or promising a latency.

## Plan

- [ ] Measure the current end-to-end delay from speech to displayed caption. Create a repeatable, local benchmark with timed speech fixtures in the supported languages, short and long sentences, pauses, background noise and forced segment cuts. Measure first partial latency, words spoken before the first partial, update interval, final latency, word error rate and worker load. Do not retain private recordings without consent.
- [ ] Test incremental decoding where an engine supports it, including Whisper, and repeated decoding of the growing segment as a fallback. Test every selectable conference transcription engine, including Ollama models. Record capabilities and limitations; do not assume one server or decoder covers all engines. Use a single local speech backend per configured model and show an explicit unavailable state when an engine cannot meet the feature contract.
- [ ] In `packages/core/src/audio/segment.ts`, expose a bounded snapshot of the currently open PCM segment and its start time. Preserve segmentation, pre-roll and final segment behavior. Drive partial requests from `pushPcm()` in `packages/core/src/conversation/session.ts`, not from `pushSegment()`, which receives already closed segments.
- [ ] Add a session-local utterance identifier at segment opening. Carry it through segment closure, backlog admission, final captions, and a transient closure or failure event without changing persistent records unnecessarily. Link each provisional source row to its final segment explicitly; do not infer identity from timestamps or a tolerance. Handle multiple output channels, a segment with no caption, backlog overflow, forced cuts, stop and restart.
- [ ] Keep one in-flight partial request per session and at most one latest pending snapshot. Use a bounded cadence and minimum speech threshold; do not queue obsolete snapshots. Reject results from older generations, attempts or closed utterances. Schedule the final request ahead of further partial requests. A cancelled HTTP request may leave a Python worker running: measure and bound this delay instead of assuming cancellation stops inference.
- [ ] Retain a suitable non-speech and hallucination guard for partials. Evaluate any gate bypass against silence, noise, music and clipped speech before enabling it. An empty result must not become a committed caption. Emit an observable warning or status on partial failures without disrupting the final transcript.
- [ ] Add a shared provisional transcript type in `packages/core/src/types.ts`, a session event, and a `ServerEvent` in `apps/web/src/shared/protocol.ts`. Broadcast provisional updates without recording them or replaying stale drafts to late subscribers. Clear them on closure, refusal, error, disconnect, stop and session replacement.
- [ ] Update `apps/web/src/components/use-hud.ts`, `apps/web/src/components/caption-lines.ts`, `apps/web/src/components/boards/conference.tsx` and `apps/web/src/components/conference-viewer.tsx`. Keep provisional text visibly marked and separate from final records. Never speak provisional text; preserve the existing speech behavior for final captions. Replace the whole source draft with its matching final caption, with no duplicates or stale rows. The viewer currently builds its own list; adapt it explicitly. Do not show source-language text as if it were a translated channel.
- [ ] Add validated web configuration for enabling drafts and setting the update interval; document defaults and unsupported model behavior in `apps/web/src/server/settings.ts`, `.env.example` and README. This card targets the conference web page, not a new CLI feature.
- [ ] Add focused tests in the existing flat `packages/core/test/` and `apps/web/test/` folders for snapshots, cadence, bounded work, out-of-order results, failures, cuts, identity, channel filtering, closure, reconnect and final replacement. Verify that provisional text is never spoken and that final-caption speech stays unchanged. Use fake transcribers and fake timers. Test row logic as pure functions; the web package has no DOM test lane.
- [ ] Run the project quality gates and a real microphone pass on the conference page. Report first partial latency and words before the first partial across the fixture set, not just one example. Verify the final caption and existing translation remain correct with drafts enabled and disabled. If the one-to-three-word target is not met, document the measured gap and do not claim it is met.
- [ ] Update `docs/ARCHITECTURE.md`, the relevant design decision and README for the implemented behavior. Check and stop only processes started for validation.

## Rationale

The provisional transcript is a separate, replaceable observation. The final transcription and translation continue to use a closed segment, so an early guess never becomes a stored result merely because it appeared on screen. Incremental decoding is preferred only when a supported engine demonstrably emits useful partials; repeated decoding is a fallback, not an assumed performance guarantee.

---

## Outcome

_(To be filled in when this is complete.)_
