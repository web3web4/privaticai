# Operational Gotchas Reference

> Read this file before you re-learn a trap the hard way: a run that hangs, a
> camera that stays busy, a test that flakes in one file out of four, or a check
> that passes for the wrong reason. For the **why** behind a design, read
> [`docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md) instead — the `D`
> numbers below point there.

The seven repo-wide workflow traps (import-extension asymmetry, stale `.next` /
`dist/` output, the app-shell rule for new routes, the `settle()` tick, the
Edge-graph rule for `instrumentation.ts`, pnpm `--` and name shadowing) live in `AGENTS.md`
under **Gotchas That Cost Hours**. This file holds the rest: the traps you hit
while running or changing the thing.

## Processes and the camera

- **Leftover processes are the root cause of most "it hangs with no error"
  reports.** A leftover `ffmpeg` holds the camera; a leftover `next-server` holds
  it one level up and also blocks port 3000, so the next `pnpm web` fails to bind
  while looking like a Next.js bug; a leftover `/usr/bin/say` keeps talking aloud.
  `AGENTS.md` non-negotiable 4 has the `ps` check and the rule to kill by PID.
- **Never `killall say` or `killall espeak-ng`** — it silences VoiceOver and every
  other app (D10). `packages/core/src/audio/speech.ts` owns its children.
- **Probing flags carelessly starts the app** and can grab the FaceTime camera.
  Use `--demo --once --plain --mute` as the throwaway probe; it needs no camera and
  makes no noise.
- **macOS has no `timeout` binary** — use `curl --max-time N` (D10).

## ffmpeg and the capture devices

- **This MacBook's FaceTime camera accepts only `-framerate 30`,
  `-pixel_format uyvy422`, input `0:none`.** Anything else hangs silently. That is
  why `probeCaptureModes()` deliberately _fails_ ffmpeg to read its
  "Supported modes:" table (D9).
- **ffmpeg 9 prints the output of `-version` on stdout**; older builds use stderr.
  Read both streams.
- **Homebrew's ffmpeg has no `drawtext` filter.** Build overlays with `sharp` or
  skip them.
- **ffmpeg echoes its full input on stderr**, so anything secret in the command
  line reaches the HUD and any copied error text. `redactUrl()` runs per chunk, not
  per line, because chunk boundaries split strings mid-URL (D11). Keep the
  redaction, and never put a secret in a `buildArgs()` result.
- **If you ever add a source that needs credentials, read D18 first.** `fetch()`
  refuses a URL containing userinfo while ffmpeg only accepts credentials _inside_
  the URL.

## Model and speech

- **`gemma3:1b` is text-only** and answers an image request with HTTP 400. That 400
  _is_ the "this model cannot see" detection — don't paper over it.
- **Cross-process Ollama timings lie.** A model reload costs about 4 s per process,
  so compare timings only within one process.
- `num_predict` counts thinking tokens and `thinking_budget` is advisory (D3/D4);
  the speech throttle is checked **before** a sentence is recorded as seen (D8).
- **The Arabic vowelling pass is Arabic-only and hazard-exempt.** `markArabic()`
  returns the text unchanged unless the language is `ar`, the priority is not
  `hazard`, and a word still needs marks. So an English HUD, or a hazard alert,
  correctly shows unvoweled Arabic-looking text: checking the pass means setting
  the language to العربية first. Latency is the signal for which engine answered:
  the local `ichkil` engine costs 3–5 ms, so a voweled caption that took a few
  hundred ms was already marked; the `llm` engine costs about +1.2 s, and a
  caption that comes back in a few hundred ms skipped or failed the pass.

## CLI behaviour worth not breaking

- **`--source file` with no `--device` exits 2**, with
  `--source file needs a folder of images: --device ./photos`. There is no default
  folder to fall back to: a missing flag has to read as a missing flag, not as a
  missing asset.
- **`ask` without a question deliberately degrades to a general description**
  instead of erroring, so `pnpm run once -- --mode ask --plain --mute` is a usable
  probe. Don't turn that into a hard error.
- **A keyboard test needs a real pty**: `pty.fork()` + `os.execvp`, write the key
  bytes, strip `ESC[…` sequences before asserting, and drain with `select` _between_
  writes. Without a TTY `installKeyboard()` no-ops by design, and `--plain` turns
  off the status line the assertion greps.

## Web host contracts

- **`POST /api/command` returns `{ ok: true }` and nothing else.** The browser
  learns the new state from the SSE stream. Route responses are `{ ok: true }`,
  `{ error }`, or `{ error, level }`.
- **`/api/frame.jpg` returns `204 No Content` until the first frame exists.** Not an
  error; the client treats it as "no frame yet".
- **`settings.source` is the configured kind; `stats.source` is `kind:detail`.**
  Render `stats` first and `settings` only as a pre-first-tick fallback. A value read
  only from `settings` is frozen at its startup value, which is how a status chip ends
  up stuck on "starting…".

- **There are no SSE `event:` names to parse** (D23): grep the payload for
  `"type":"…"`, never for `^event:`.
- **The `globalThis` session singleton (D21) makes web tests leak state between
  files.** That is why the tests mock `getSession()` instead of importing the real
  one, and why `resetHealthCache()` and `resetShutdown()` exist.

## Tooling quirks on this machine

- **A `pnpm web` page that reloads itself dozens of times a second is the dev
  bundler, not this app.** Next 16.4.x restores `apps/web/.next/dev/cache` after a
  dev-server restart and answers a new page session's first HMR subscribe with
  `type: "restart"`, which the client implements as `window.location.reload()`; the
  broadcast then reloads every tab, including each fresh copy of itself
  (`vercel/next.js#100251`, `#100267`). `experimental.turbopackFileSystemCacheForDev:
false` in `apps/web/next.config.ts` is the mitigation and must stay. To confirm the
  cause in one command: attach exactly one tab and count `GET / 200` lines in the dev
  log over 10 s — a healthy server serves the document once. A loop only runs while a
  tab is attached, so a measurement with no tab proves nothing. Deleting
  `apps/web/.next` is the manual version of the same fix.
- `grep -c "npm "` counts `pnpm` followed by a space too; use `\bnpm \b`.
- `npx tsx -e` runs as CommonJS — use a `.mts` file for ESM scratch.
- **Vitest does not typecheck JSX the way `tsc` does.** A missing import can pass
  the tests and fail `pnpm typecheck`. Always run both.
