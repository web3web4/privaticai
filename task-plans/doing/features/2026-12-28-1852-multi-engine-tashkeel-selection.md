---
created: 2026-12-28 18:52
created_by: Copilot (Copilot SDK in VS Code)
summary: Offer Ichkil, CATT and Sadeed as Arabic vowelling engines, plus a consensus engine
---

## Context

Arabic captions are vowelled after the vision model, today by one local engine, Ichkil
(`packages/core/src/vision/ichkilTashkeel.ts`). `TashkeelEngine` is `'ichkil' | 'llm'`,
and the local engine is reached only when the text model is unreachable. One engine means
one opinion: `كَرْسِيٌّ` was fixed, `يَنْظُرُ` was answered as the passive `يُنْظَرُ`, and
nothing can tell us which was wrong.

Three candidates, each verified against upstream on 2026-12-28:

- **Ichkil** — already shipped. A 22 MB ONNX graph, no ONNX Runtime install, on-device only.
- **CATT** (`github.com/abjadai/catt`, Apache-2.0, 87 stars, pushed 2026-12-27). Runs on CPU
  ONNX Runtime; release `v2` publishes `eo_model_onnx.zip` (77.9 MB encoder + 37 KB head) and
  `ed_model_onnx.zip` (93 MB). The `onnxruntime-gpu` pin is only in `requirements.txt` and in
  the `catt-tashkeel` PyPI metadata, which is why it failed to install before; the reference
  `run_onnx.py` needs only `numpy`, `tqdm` and CPU `onnxruntime`, and CPU wheels exist for
  macOS arm64 up to Python 3.14. **No longer a blocker.**
- **Sadeed** (`github.com/misraj-ai/Sadeed`, Misraj). A fine-tune of `Misraj/kuwain-1.5B`
  (Apache-2.0, 3.1 GB safetensors, 7 MB tokenizer, pushed 2026-12-24). The GitHub repo is the
  SadeedDiac-25 benchmark and eval notebooks only; the running reference is the public
  `Misraj/Sadeed-Demo` Space, whose `app.py` gives the exact inference recipe — system prompt,
  `prepare_chunks`, greedy generation, `align_tashkeel` back onto the original letters, and
  "return the input unmarked if the letters do not match". **But the weights repo
  `Misraj/Sadeed` answers HTTP 401 to anonymous requests**, and Hugging Face answers 401 the
  same way for a repo that does not exist, so it is gated or private: it needs an access
  request and an `HF_TOKEN`. It is not listed under the `Misraj` author at all — only
  `kuwain-1.5B` and `Baseer__Nakba` are. The public Space is not a usable runtime path — it
  sits behind a shared monthly per-IP quota (its own `quota.py`) and it sends the caption,
  which describes what the camera saw, to a third party.

So: CATT and Sadeed both reach this machine only through Python. Ichkil's npm package is the
exception, not the pattern. Consensus between engines is worth building on its own: it is the
only mechanism that tells us an engine is unsure, and it is exactly the rule the current guard
already follows in the small — vowelled by the local engine where it is confident, bare
wherever it is not.

Four scope decisions set this plan:

- the new engines reach the machine through a **Python sidecar**, not a translation of their
  code into TypeScript;
- **consensus is built now**, not gated on what the bench measures;
- **Sadeed is in scope**, reached through its own weights on the user's machine — an access
  request, or a supplied copy — and never through the public Space;
- a consensus pass runs **all three** engines, and **Ichkil stays the shipped default**.

## Plan

- [ ] Add the local sidecar `tools/tashkeel-server/` for the engines Python owns, `server.py`
      plus `requirements.txt`, a copy of the shape of `tools/speech-server/`: it prints one
      ready line (a `127.0.0.1` URL on a free port) and serves
      `POST /v1/tashkeel {"text": "..."}`; it loads only pinned revisions; the model files are
      fetched by a separate `download` command, never at request time; it exits when its parent
      dies. One engine per process, so a failed or heavy engine cannot take the other down —
      which means consensus between CATT and Sadeed starts two processes, and consensus against
      Ichkil starts one, since Ichkil stays an in-process npm package.
- [ ] Add `pnpm tashkeel:setup` in the root `package.json`, beside `speech:setup`: create
      `~/.privatic/tashkeel-venv`, install `requirements.txt` into it, copy the sidecar into
      `~/.privatic/tashkeel-venv/tashkeel/`, and run `server.py download` for each engine. The
      venv is user-owned and never part of `node_modules`, so it cannot break the dependency
      floor.
- [ ] The sidecar ships upstream code by reference, not by copy: pin the CATT release tag and
      each model revision in one table in `server.py`, the way `tools/speech-server/server.py`
      pins its repos, and state each engine's license and access terms in that table's comment —
      CATT is Apache-2.0, Sadeed carries no license of its own, its base model `kuwain-1.5B` is
      Apache-2.0 and its weights are access-gated. Load the Sadeed weights with
      `trust_remote_code=False`; CATT's ONNX graphs carry no code.
- [ ] Choose the CATT variant: encoder-only (`catt_eo.onnx`). One forward pass, one mark per
      letter, it cannot reword. The `allowed` morphological mask is not applied by the
      reference encoder-only path, so the variant does not change.
- [ ] Add `'catt'` and `'sadeed'` to `TashkeelEngine` in `packages/core/src/types.ts` and to
      `TASHKEEL_ENGINES` in `packages/core/src/vision/tashkeel.ts`.
- [ ] Add the `'consensus'` engine (below). It is in the union whether or not CATT and Sadeed
      are installed: with one local engine ready it behaves as that engine, with none it falls
      back to the text model, so the choice is never a dead end.
- [ ] Add the CATT client `packages/core/src/vision/cattTashkeel.ts` and the Sadeed client
      `packages/core/src/vision/sadeedTashkeel.ts`, each mirroring the Ichkil contract exactly:
      a probe that answers "installed" without loading (for the Sadeed client: the weights
      present in the local cache), `warm*()` as the only loader, one shared process, a timeout
      that answers `loading` rather than failing a caption, and a status shape
      `{ installed, ready, detail }` per engine.
- [ ] Let core spawn and own the sidecar process the way `packages/core/src/audio/speech.ts`
      already spawns `/usr/bin/say`: `node:child_process` only, no `process.exit`, no signal
      handler, no `console.log`, the path from configuration (`PRIVATIC_TASHKEEL_VENV`, default
      `~/.privatic/tashkeel-venv`), and the process stopped by `closeTashkeelEngine()` so
      `engine.stop()` leaves no Python behind. Core must not know any monorepo path.
- [ ] The Sadeed path keeps the reference pipeline exactly: the Space's system prompt verbatim,
      greedy decoding, and its rule that the marks are adopted only when the letters still match
      once marks are stripped. This guard is not a nicety here: Sadeed is a 1.5 B generative
      model, the exact class that can rewrite a word or answer with something else, and such an
      answer must never reach speech. Treat a letter mismatch as "say nothing", like the
      existing guards do. A caption is one sentence, far under the model's 2048-token context,
      so the reference chunking stays unused; keep its constants in one place in the sidecar so
      a future longer input can adopt them.
- [ ] Route `addTashkeel()` through one registry keyed by the engine name instead of the
      current two-element `attempts` array, keeping its shape: a list of attempts, first answer
      that survives the guards wins, otherwise the caption unchanged. Each engine names its own
      fallback chain — `catt` and `sadeed` fall back to the text model as `ichkil` does, `llm`
      still falls back to the local engines, `consensus` falls back to the text model. Update
      the module docstring in `packages/core/src/vision/tashkeel.ts`, which currently says two
      engines do the job. `LocalTashkeelStatus` becomes per-engine (`Record<TashkeelEngine, ...>`
      or a list) so the HUD and `--doctor` can say which engine failed and why.
      `warmTashkeelEngine()` in `packages/core/src/pipeline/engine.ts` currently takes no
      argument and runs only when the engine is `ichkil`; give it the selected engine, warm
      every local engine a `consensus` pass can use, and keep the gate that a non-Arabic
      language or `tashkeel: false` starts nothing.
- [ ] Make it load only what is selected: warming one engine must not start the others, and
      switching engines stops the sidecar that is no longer used. A `consensus` pass is the one
      case that holds more than one engine at a time — Ichkil in process plus up to two Python
      processes — so measure the resident memory and the warm latency of each engine alone and
      of all three live together, next to the vision model Ollama already holds. If the three
      together do not fit, that measurement is the evidence for a cap on how many engines a
      consensus pass may hold, not a guess.
- [ ] Define the consensus rule in `packages/core/src/vision/tashkeelConsensus.ts`: vowelled
      letter by letter, so engines align by position with the letters we sent and only the marks
      are compared — never the returned strings, which differ over choices like Ichkil's
      double-yeh handling. For each letter, take the mark at least two ready engines emitted; a
      letter where no mark reaches two — every engine differing, or fewer than two engines
      vowelling it — stays bare. With one engine ready it is that engine; with none, the text
      model. No consensus mark is ever filled in by the text model, `isFaithful` still has the
      last word, and a word the consensus leaves entirely bare is treated as unvowelled by the
      existing guards rather than as an answer.
- [ ] Give each engine its own timeout instead of sharing Ichkil's `LOCAL_TIMEOUT_MS` of
      1500 ms. CATT runs a 78 MB graph and Sadeed generates with a 1.5 B model; on CPU either
      can take seconds for one caption, and one number tuned for one of them is wrong for the
      others. Keep the rule that a timeout answers `loading` and never fails a caption, and
      measure each engine's warm latency so the numbers in the settings come from this machine.
- [ ] Run the engines of a consensus pass in parallel — the requests are independent — and let
      the pass cost the slowest engine, not their sum. The pass is off the caption path already,
      but the sum of three local models is not speakable in real time.
- [ ] Report consensus honestly: how many letters kept their mark, and the words where engines
      disagreed. This is the number that compares the engines, and it costs nothing to collect.
- [ ] Wire the choices everywhere `TashkeelEngine` is listed: the settings validator
      (`packages/settings/src/store.ts`), the web Zod schema and its `z.enum` error string and
      the two switch cases in `apps/web/src/server/http.ts`, the session DTO and
      `stats.runtime` in `apps/web/src/server/session.ts`, the `Vowels` board in
      `apps/web/src/components/boards/models.tsx`, `apps/web/src/components/use-hud.ts`, the
      diagnostics board, `packages/core/src/tools/health.ts` (one status line per engine) and
      the `FLAGS` row plus `PRIVATIC_TASHKEEL_ENGINE` in `packages/cli/src/config.ts`, so
      `helpText()` generates the new list.
- [ ] Rework the `Vowels` board: its one `<select>` encodes "ichkil" as the empty value and the
      text model as any model name, which no longer fits five choices. Split it into the engine
      and, for the text model, the model. Keep the board reachable by screen reader, and state
      plainly which engines are installed on this machine and which are not.
- [ ] A stored engine that is not installed must still read back: the validator accepts every
      value in the union, the board marks the stored one unavailable, and the engine falls back
      as it already does. A settings row must never fail to parse because a model is missing.
- [ ] Sadeed is reached through its own weights on the user's machine, decided 2026-12-28; the
      public Space is never called. So it ships in a specific state: the client, the warm-up and
      the tests exist and are skipped when the weights are absent, exactly as the Ichkil tests
      are skipped when the package is not installed. The board and `--doctor` must say "needs
      access" and name the request page plus the `HF_TOKEN` the download needs, rather than the
      misleading "not installed". The download runs in `tashkeel:setup`, at the terminal, where
      a token prompt and a 3 GB progress bar belong; nothing at runtime asks for a token.
- [ ] Extend `tools/model-bench/run.mjs` `tashkeel` for any subset, reporting per engine:
      per-caption latency cold and warm, letters changed, words returned bare, and the agreement
      matrix between engines with the disagreement list. Keep the existing comparison against
      the original captions; the current 8-caption set is too small to pick a default, and
      agreement between two engines is not correctness.
- [ ] Tests: the consensus rule (agree, two-of-three, three-way disagreement, bare-against-a-
      mark, one engine ready, none ready); per-engine fallback on timeout, refused, wrong script
      and a sidecar that never becomes ready; the status probe never loading a model; the
      settings validator accepting an uninstalled engine; the sidecar client against a fake HTTP
      server, so no engine needs to be installed for CI. A test that cannot run here is skipped
      explicitly.
- [ ] Rule items this task can touch: `packages/` and `apps/web` follow
      `agents-instructions/code-rules-reference.md`; anything failing reports explicitly and a
      call across the local sidecar is safe to retry; shared types stay declared once in core;
      the dependency counts (core 1, history 0, settings 0) do not move; no new dependency in a
      host without saying so; nothing the model thinks may be spoken, and an answer that was not
      produced is never spoken; every process started is stopped.
- [ ] Update the live docs: `docs/SPEECH-LANGUAGES.md` §8, the tashkeel ADR in
      `docs/DESIGN-DECISIONS.md`, `README.md` sections 1 and 5, `.env.example`, and
      `agents-instructions/gotchas-reference.md` for the venv and the sidecar; keep the
      2026-12-08 card as history and correct the claim in the new card instead.
- [ ] Quality gates: `pnpm typecheck build test lint format lint:md`, `actionlint`,
      `pnpm run once -- --demo --plain --mute`, `plans.mjs check`, and the leftover-process
      check from `AGENTS.md` extended to the sidecar's Python process.

## Rationale

**A sidecar, not a port.** Both new engines are Python projects whose behaviour lives in their
normalisation and their alignment code. The reference code is small and already battle-tested
on the public Sadeed Space and in CATT's published ONNX runner, so the faithful thing is to run
that code unchanged and talk to it over loopback. It also keeps the boundary honest: nothing
new enters `node_modules`, the dependency floor is untouched, and a botched model install
cannot break `pnpm install`. `tools/speech-server/` already proves the shape in this repo, and
misreading CATT as uninstallable cost one planning pass; a pinned, isolated venv is how that
gets avoided next time.

**The sidecar contract is not the OpenAI audio one.** The speech sidecar answers
`/v1/audio/transcriptions` because it replaces a whisper.cpp deployment. Vowelling has no such
standard to live up to, so it gets one honest route, `POST /v1/tashkeel`, and returns the
vowelled text or refuses. Same transport discipline, no invented compatibility.

**Local only, with no exceptions made quietly.** Every engine here answers the same question
about the same sentence. A remote call would not be "another engine"; it would move the caption
— a description of what the camera saw in the user's surroundings — onto someone else's
computer, which is what requirement 1 and the local-first promise rule out. The Sadeed Space is
therefore a thing to read, not a thing to call. Sadeed is integrated through its weights, which
the user unlocks with an access request, and until then it is reported as needing access. The
base model of the same family, `Misraj/kuwain-1.5B`, is open and 1.5 B; a text-model pass with
it works today through the `llm` engine with no new code, which is the fallback to point a
user at while the weights are gated.

**Consensus leaves a letter bare rather than picking.** Between a missing mark and a wrong one,
the wrong one reads as a confident error. A mark is kept when at least two engines emitted it,
which is why the pass runs all three: with two engines, agreement means unanimity and one
silent engine turns into a false agreement, while with three a letter can be confirmed by two
and a three-way split shows up as the disagreement it is. The rule matches what the guards
already do within one engine — mark what it is sure of, leave the rest — so it needs no second
concept of confidence, and it degrades to a single engine instead of to silence.

**The default does not change.** Ichkil stays the shipped default: it is measured, it answers
in milliseconds, and it cannot reword. Consensus is a choice the user makes until the bench has
enough captions to argue for more, and it stays off the default until the same bench shows it
keeps enough marks and fits the memory and latency of three models beside Ollama. The user
chooses; the fallback chain is what makes the choice safe.
