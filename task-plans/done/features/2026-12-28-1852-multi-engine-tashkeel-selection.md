---
created: 2026-12-28 18:52
created_by: Copilot (Copilot SDK in VS Code)
summary: 'Offer Ichkil, CATT and Kuwain as Arabic vowelling engines, plus consensus'
edits:
  - date: 2026-12-30
    author: Claude Sonnet 5.6
---

## Context

Arabic captions are vowelled after the vision model, today by one local engine, Ichkil
(`packages/core/src/vision/ichkilTashkeel.ts`). `TashkeelEngine` is `'ichkil' | 'llm'`,
and the local engine is reached only when the text model is unreachable. One engine means
one opinion: `كَرْسِيٌّ` was fixed, `يَنْظُرُ` was answered as the passive `يُنْظَرُ`, and
nothing can tell us which was wrong.

Three candidates, verified against upstream on 2026-12-28 and 2026-12-29:

- **Ichkil** — already shipped. A 22 MB ONNX graph, no ONNX Runtime install, on-device only.
- **CATT** (`github.com/abjadai/catt`, Apache-2.0, 87 stars, pushed 2026-12-27). Runs on CPU
  ONNX Runtime; release `v2` publishes `eo_model_onnx.zip` (77.9 MB encoder + 37 KB head) and
  `ed_model_onnx.zip` (93 MB). The `onnxruntime-gpu` pin is only in `requirements.txt` and in
  the `catt-tashkeel` PyPI metadata, which is why it failed to install before; the reference
  `run_onnx.py` needs only `numpy`, `tqdm` and CPU `onnxruntime`, and CPU wheels exist for
  macOS arm64 up to Python 3.14. **No longer a blocker.**
- **Kuwain** (`Misraj/kuwain-1.5B`, Apache-2.0). Public and ungated. Its 1.56 B `bfloat16`
  weights are about 3.1 GB, and its context is 2048 tokens. The model card says it is a base
  model, not instruction-tuned, with no chat template. It needs its own prompt,
  mark-alignment guard and evaluation.

So: CATT and Kuwain reach this machine only through Python. Ichkil's npm package is the
exception, not the pattern. Consensus between engines is worth building on its own: it is the
only mechanism that tells us an engine is unsure, and it is exactly the rule the current guard
already follows in the small — vowelled by the local engine where it is confident, bare
wherever it is not.

Four scope decisions set this plan:

- the new engines reach the machine through a **Python sidecar**, not a translation of their
  code into TypeScript;
- **consensus is built now**, not gated on what the bench measures;
- **Kuwain is in scope**: it is downloaded from its public, ungated repository and evaluated as
  a separate base model engine;
- a consensus pass runs **all three** engines, and **Ichkil stays the shipped default**.

## Plan

- [x] Add the local sidecar `tools/tashkeel-server/` for the engines Python owns, `server.py`
      plus `requirements.txt`, a copy of the shape of `tools/speech-server/`: it prints one
      ready line (a `127.0.0.1` URL on a free port) and serves
      `POST /v1/tashkeel {"text": "..."}`; it loads only pinned revisions; the model files are
      fetched by a separate `download` command, never at request time; it exits when its parent
      dies. One engine per process, so a failed or heavy engine cannot take the other down —
      which means consensus between CATT and Kuwain starts two processes, plus the in-process
      Ichkil package when selected.
- [x] Add `pnpm tashkeel:setup` in the root `package.json`, beside `speech:setup`: create
      `~/.privatic/tashkeel-venv`, install `requirements.txt` into it, copy the sidecar into
      `~/.privatic/tashkeel-venv/tashkeel/`, and run `server.py download` for each engine. The
      venv is user-owned and never part of `node_modules`, so it cannot break the dependency
      floor.
- [x] The sidecar ships upstream code by reference, not by copy: pin the CATT release tag and
      each model revision in one table in `server.py`, the way `tools/speech-server/server.py`
      pins its repos, and state each engine's license and access terms in that table's comment —
      CATT and Kuwain are Apache-2.0 and public. Load the Kuwain model repository with
      `trust_remote_code=False`; CATT's ONNX graphs carry no code.
- [x] Choose the CATT variant: encoder-only (`catt_eo.onnx`). One forward pass, one mark per
      letter, it cannot reword. The `allowed` morphological mask is not applied by the
      reference encoder-only path, so the variant does not change.
- [x] Add `'catt'` and `'kuwain'` to `TashkeelEngine` in `packages/core/src/types.ts` and to
      `TASHKEEL_ENGINES` in `packages/core/src/vision/tashkeel.ts`.
- [x] Add the `'consensus'` engine (below). It is in the union whether or not the local engines
      are installed: with one local engine ready it behaves as that engine, with none it falls
      back to the text model, so the choice is never a dead end.
- [x] Add the CATT client `packages/core/src/vision/cattTashkeel.ts` and the Kuwain client
      `packages/core/src/vision/kuwainTashkeel.ts`, each mirroring the Ichkil contract exactly:
      a probe that answers "installed" without loading (for Kuwain, weights present in the
      local cache), `warm*()` as the only loader, one shared process, a timeout that
      answers `loading` rather than failing a caption, and a status shape
      `{ installed, ready, detail }` per engine.
- [x] Let core spawn and own the sidecar process the way `packages/core/src/audio/speech.ts`
      already spawns `/usr/bin/say`: `node:child_process` only, no `process.exit`, no signal
      handler, no `console.log`, the path from configuration (`PRIVATIC_TASHKEEL_VENV`, default
      `~/.privatic/tashkeel-venv`), and the process stopped by `closeTashkeelEngine()` so
      `engine.stop()` leaves no Python behind. Core must not know any monorepo path.
- [x] Give Kuwain its own base-model continuation prompt and generation settings; it has no chat
      template and is not instruction-tuned. Align generated marks back to the exact input
      letters, reject any letter mismatch, and never speak generated explanation or other text.
      Evaluate its prompt and decoding on the tashkeel benchmark rather than assuming that the
      base model follows instructions.
- [x] Route `addTashkeel()` through one registry keyed by the engine name instead of the
      current two-element `attempts` array, keeping its shape: a list of attempts, first answer
      that survives the guards wins, otherwise the caption unchanged. Each engine names its own
      fallback chain — `catt` and `kuwain` fall back to the text model as `ichkil`
      does, `llm` still falls back to the local engines, `consensus` falls back to the text
      model. Update
      the module docstring in `packages/core/src/vision/tashkeel.ts`, which currently says two
      engines do the job. `LocalTashkeelStatus` becomes per-engine (`Record<TashkeelEngine, ...>`
      or a list) so the HUD and `--doctor` can say which engine failed and why.
      `warmTashkeelEngine()` in `packages/core/src/pipeline/engine.ts` currently takes no
      argument and runs only when the engine is `ichkil`; give it the selected engine, warm
      every local engine a `consensus` pass can use, and keep the gate that a non-Arabic
      language or `tashkeel: false` starts nothing.
- [x] Make it load only what is selected: warming one engine must not start the others, and
      switching engines stops the sidecar that is no longer used. A `consensus` pass is the one
      case that holds more than one engine at a time — Ichkil in process plus up to two Python
      processes — so measure the resident memory and the warm latency of each engine alone and
      of all three live together, next to the vision model Ollama already holds. If all three
      together do not fit, that measurement is the evidence for a cap on how many engines a
      consensus pass may hold, not a guess.
- [x] Define the consensus rule in `packages/core/src/vision/tashkeelConsensus.ts`: vowelled
      letter by letter, so engines align by position with the letters we sent and only the marks
      are compared — never the returned strings, which differ over choices like Ichkil's
      double-yeh handling. For each letter, keep a mark emitted by at least two ready engines
      only when it is the sole mark to reach that threshold; a letter where no mark reaches two
      or two different marks tie at two votes stays bare. With one engine ready it is that
      engine; with none, the text
      model. No consensus mark is ever filled in by the text model, `isFaithful` still has the
      last word, and a word the consensus leaves entirely bare is treated as unvowelled by the
      existing guards rather than as an answer.
- [x] Give each engine its own timeout instead of sharing Ichkil's `LOCAL_TIMEOUT_MS` of
      1500 ms. CATT runs a 78 MB graph, and Kuwain generates with a 1.5 B model; on CPU either
      can take seconds for one caption, and one number tuned for one of them is wrong for the
      others. Keep the rule that a timeout answers `loading` and never fails a caption, and
      measure each engine's warm latency so the numbers in the settings come from this machine.
- [x] Run the engines of a consensus pass in parallel — the requests are independent — and let
      the pass cost the slowest engine, not their sum. The pass is off the caption path already,
      but the sum of three local engines is not speakable in real time.
- [x] Report consensus honestly: how many letters kept their mark, and the words where engines
      disagreed. This is the number that compares the engines, and it costs nothing to collect.
- [x] Wire the choices everywhere `TashkeelEngine` is listed: the settings validator
      (`packages/settings/src/store.ts`), the web Zod schema and its `z.enum` error string and
      the two switch cases in `apps/web/src/server/http.ts`, the session DTO and
      `stats.runtime` in `apps/web/src/server/session.ts`, the `Vowels` board in
      `apps/web/src/components/boards/models.tsx`, `apps/web/src/components/use-hud.ts`, the
      diagnostics board, `packages/core/src/tools/health.ts` (one status line per engine) and
      the `FLAGS` row plus `PRIVATIC_TASHKEEL_ENGINE` in `packages/cli/src/config.ts`, so
      `helpText()` generates the new list.
- [x] Rework the `Vowels` board: its one `<select>` encodes "ichkil" as the empty value and the
      text model as any model name, which no longer fits five choices. Split it into the engine
      and, for the text model, the model. Keep the board reachable by screen reader, and state
      plainly which engines are installed on this machine and which are not.
- [x] A stored engine that is not installed must still read back: the validator accepts every
      value in the union, the board marks the stored one unavailable, and the engine falls back
      as it already does. A settings row must never fail to parse because a model is missing.
- [x] Kuwain's public weights download without an access request or `HF_TOKEN`. The board and
      `--doctor` must report its cached weights; setup
      reports download progress, and runtime never asks for a token.
- [x] Extend `tools/model-bench/run.mjs` `tashkeel` for any subset, reporting per engine:
      per-caption latency cold and warm, letters changed, words returned bare, and the agreement
      matrix between engines with the disagreement list. Keep the existing comparison against
      the original captions; the current 8-caption set is too small to pick a default, and
      agreement between two engines is not correctness.
- [x] Tests: the consensus rule (agree, two-of-three, three-way disagreement, 2–1 split,
      bare-against-a-mark, one engine ready, none ready); per-engine fallback on timeout, refused, wrong script
      and a sidecar that never becomes ready; the status probe never loading a model; the
      settings validator accepting an uninstalled engine; the sidecar client against a fake HTTP
      server, so no engine needs to be installed for CI. A test that cannot run here is skipped
      explicitly.
- [x] Rule items this task can touch: `packages/` and `apps/web` follow
      `agents-instructions/code-rules-reference.md`; anything failing reports explicitly and a
      call across the local sidecar is safe to retry; shared types stay declared once in core;
      the dependency counts (core 1, history 0, settings 0) do not move; no new dependency in a
      host without saying so; nothing the model thinks may be spoken, and an answer that was not
      produced is never spoken; every process started is stopped.
- [x] Update the live docs: `docs/SPEECH-LANGUAGES.md` §8, the tashkeel ADR in
      `docs/DESIGN-DECISIONS.md`, `README.md` sections 1 and 5, `.env.example`, and
      `agents-instructions/gotchas-reference.md` for the venv and the sidecar; keep the
      2026-12-08 card as history and correct the claim in the new card instead.
- [x] Quality gates: `pnpm typecheck build test lint format lint:md`, `actionlint`,
      `pnpm run once -- --demo --plain --mute`, `plans.mjs check`, and the leftover-process
      check from `AGENTS.md` extended to the sidecar's Python process.
- [x] Show why each selected engine did or did not contribute to every vowel pass.
- [x] Let the user select vowel engines and a preferred tie-breaker, with matching persisted settings and validation.

## Rationale

**A sidecar, not a port.** CATT has a reference pipeline whose normalization and alignment must
be preserved. Kuwain is a base model, not a vowelling implementation, so it needs its own prompt
and guarded generation path. The sidecar keeps both Python engines out of `node_modules`, leaves the dependency floor untouched, and
keeps a model-install failure from breaking `pnpm install`. `tools/speech-server/` already
proves the process shape in this repo; a pinned, isolated venv keeps model files out of the
project install.

**The sidecar contract is not the OpenAI audio one.** The speech sidecar answers
`/v1/audio/transcriptions` because it replaces a whisper.cpp deployment. Vowelling has no such
standard to live up to, so it gets one honest route, `POST /v1/tashkeel`, and returns the
vowelled text or refuses. Same transport discipline, no invented compatibility.

**Local only, with no exceptions made quietly.** Every engine here answers the same question
about the same sentence. A remote call would not be "another engine"; it would move the caption
— a description of what the camera saw in the user's surroundings — onto someone else's
computer, which is what requirement 1 and the local-first promise rule out. The public base
model, `Misraj/kuwain-1.5B`, is Apache-2.0, but not instruction-tuned. It gets a
distinct local engine with its own prompt and evaluation; its answers still pass the
letter-alignment guard before any marks can be spoken.

**Consensus leaves a letter bare rather than picking.** Between a missing mark and a wrong one,
the Wrong one reads as a confident error. A mark is kept when at least two engines emitted it,
which is why the pass runs all three. With two ready engines, agreement means unanimity; with
three, a mark needs two votes. If marks tie at two votes, the letter stays bare.
The rule matches what the guards already do within one engine — mark what it is sure of, leave
the rest — and it degrades to a single engine instead of to silence.

**The default does not change.** Ichkil stays the shipped default: it is measured, it answers
in milliseconds, and it cannot reword. Consensus is a choice the user makes until the bench has
enough captions to argue for more, and it stays off the default until the same bench shows it
keeps enough marks and fits the memory and latency of three engines beside Ollama. The user
chooses; the fallback chain is what makes the choice safe.

---

## Outcome

Ichkil, CATT, Kuwain and `consensus` work end to end on real weights. The measurements are
in `docs/VERIFICATION.md`, section 15.

The first implementation was reworked on 2026-12-30:

- **CATT** now runs its encoder-only ONNX graphs. Marks go back onto the caption's own text,
  so digits, punctuation and existing marks survive.
- **Kuwain** puts its marks back the same way and stops at the end of its line.
- **Engine layer**: `tashkeelEngines.ts` is one registry. `tashkeelSidecar.ts` replaces the two
  copied client modules. A caption no longer waits for a process to start, a failed start says
  why, and a process that ignores `SIGTERM` is killed.
- **Consensus** compares whole mark sets per letter with the shadda order normalised, keeps the
  text's own marks, and logs the disputed words.
- **Web**: the engine picker no longer lists a fake Ollama model named after the engine; CATT
  and Kuwain show measured facts.
- **Benchmark**: reports load and sentence latency, letters changed, bare words, the agreement
  matrix and the disagreements.

Verified by every command in `AGENTS.md` → `Commands`; the benchmark; a memory measurement; and
a web host on a temporary settings file, where switching engines started and stopped the right
processes and the sidecar exited with its host.

`pnpm tashkeel:setup` works on a clean install (`uvicorn` and `huggingface-hub` pins, `certifi`
for the CATT download), and "Download another model" refuses engine names.

On 2026-12-31, the fixed consensus and fallback choices were replaced by a
persisted selection of Ichkil, CATT, Kuwain and the text model. A strict majority
wins each letter; otherwise the preferred engine wins, or the original marks
remain when it cannot answer. Each selected engine reports its outcome in the
caption details and record. Ichkil releases stale loads after a selection change.

Verified with `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`,
`pnpm lint:md` and `actionlint`. `pnpm build` passed in an isolated copy with
its Turbopack root adjusted to resolve existing dependencies; it warned that
the sidecar spawn causes broad filesystem tracing. The demo smoke test passed
against a local fake Ollama endpoint, not real model weights. A browser test
checked selection, preferred-engine removal, persistence after restart, and
visible contributed and not-installed outcomes. The isolated test servers
were stopped; the existing user-owned processes were left running.

### Notes

- 2026-12-31: The user requested selectable engines, a preferred tie-breaker, and
  per-caption reasons when an engine does not contribute. The earlier plan's fixed
  consensus membership and fallback chains are superseded. When no strict majority exists, use the
  preferred engine's mark. If its answer is unavailable, keep the original mark.
  If no selected engine answers, keep the original caption.
- Kuwain rewords long sentences: it left 37 of 40 unmarked, holds 3.7 GB, and consensus waits
  1.4 s for it while scoring worse than CATT alone. Suggested: take it out of consensus.
- CATT measured more accurate than Ichkil. The default stays Ichkil, as this card decided.

### Review

2026-12-30, Claude Sonnet 5.6, asked by the user to rethink and rewrite. Returned: CATT
returned its input unchanged; consensus, the benchmark report and the memory measurement were
incomplete; engine selection was repeated in four places; a caption could wait for a sidecar
to start. Claude Sonnet 5.6 did the rework, so acceptance needs someone else.
