---
created: 2026-12-06 16:07
created_by: Copilot (GPT-5.x, Copilot SDK in VS Code)
edits:
  - date: 2026-12-18 07:12
    author: '[AI: Copilot SDK]'
---

# The library/web split — what changed, and what it surfaced

Dated record of the 2026-11-26 monorepo split and the review passes that followed
it. It lives here because it is a record of one moment, not a description of the
current system: for what the repo _is_, read
[`docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md); for the reasoning,
[`docs/DESIGN-DECISIONS.md`](../../../docs/DESIGN-DECISIONS.md); for executed
proof, [`docs/VERIFICATION.md`](../../../docs/VERIFICATION.md).

## What changed in the split

The purpose was to turn one application into a library with two equal hosts, with
no change to shipped CLI behaviour.

- `src/**` → `packages/core/src/**` (library) and `packages/cli/src/**` (terminal
  host). The engine stopped reading `process.argv`, the OS TTS, and
  `process.stdout`.
- `tools/doctor.ts` became `checkEnvironment()` returning a `HealthReport`;
  `checkAll()` is that function with a printer bolted on (D20).
- `checkEnvironment` gained a `devices` option. The web panel passes `false` —
  enumerating capture devices from a browser-served process is slow and pointless.
- The vision client's URL/name/width and `maxTokens`/`timeoutMs`/`reserve` moved
  from `Config` into `OllamaVision`'s constructor options (D19).
- New in core: `EngineOptions`, `FrameSink`, `engine.setQuestion()`,
  `engine.sourceKind`, `engine.stats`, `engine.lastFrameAt`, and `encodeWebp()` —
  sharp stays inside core so the runtime dependency count stays at 1 (D14).
- New packages: `@web3web4/privatic-web` (Next.js App Router + API routes + SSE)
  and the workspace plumbing (`pnpm-workspace.yaml`, `turbo.json`,
  `tsconfig.base.json`).
- User-facing strings became `pnpm …` (`pnpm start`, `pnpm start -- --help`).

Behaviour was proven preserved rather than assumed: `--help` was diffed against the
pre-split output, the JPEG-parser/dedup/prompts files were byte-diffed against the
original implementation, and the behaviour probes were re-run (dedup across
restart, backoff, hazard cooldown, model-name drift, missing-frames error).

## Bugs found and fixed during and after the split

Eleven came from the refactoring and review rounds: six from the monorepo pass and
four pre-existing core defects fixed later under D27, plus four UX/config defects.
`VERIFICATION.md` keeps the condensed version; this is the full catalogue.

1. `normalize()` stripped quotes **before** trimming, so `""` became a literal
   `''`. An empty caption could never dedup or compare equal to empty.
2. `nearKey()` dropped 1–2 character number words, so "two" and "six" were never
   fuzzy-matched, and `find` narration re-spoke the same clock position.
3. `loadSpeechSettings()` accepted a JSON **array** from `localStorage`, so
   `settings.rate` became `undefined` and speech broke silently. Now guarded with
   `Array.isArray`.
4. A web `describe` command with an unknown `mode` was **silently dropped**. It now
   returns `{"error":"Unknown mode."}` like every other bad command.
5. `pnpm run <script> -- --flags` forwards a literal `--`, which made
   `pnpm run once -- --plain --mute` exit 2 with `Unknown option "--"`. The bug hit
   the documented web-launch command too. Filtered in the arg parser, covered by
   tests.
6. The web one-shot `describe` command **changed the standing mode**, contradicting
   core's `describeNow(modeOverride?)` contract. Fixed by review pass #1; locked by
   `apps/web/test/session.test.ts` (D26).

Four more came out of the UX/config pass, all user-visible: the header tagline
showed `demo (starting…)` forever instead of the live source; the Environment panel
never checked anything; `PRIVATIC_SPEAK` was parsed but never honoured; and the
page logged React hydration warning #418.

The four pre-existing core defects — a permanent vision park, a key press swallowed
by the hazard cooldown, `--llm-timeout` not being respected, and `ping()` accepting
a non-2xx — pre-date the split because they were in code moved verbatim. They
changed what the user hears, so the first review pass left them alone until each
had a failing regression test. **D27 is the record of those four**, including the
one place the fix deliberately deviates from the original behaviour and the reason
the first regression test for the park did not catch it.

---

## Outcome

Written when [`../fixes/2026-12-06-1607-retire-docs-handover-consolidate.md`](../fixes/2026-12-06-1607-retire-docs-handover-consolidate.md) retired the handover document. The record above is complete and frozen; the current state is in `docs/ARCHITECTURE.md`, D27 in `docs/DESIGN-DECISIONS.md`, and `docs/VERIFICATION.md`.
