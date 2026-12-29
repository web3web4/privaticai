---
created: 2026-12-07 10:12
created_by: '[AI: Copilot SDK]'
issue:
pr:
---

## Context

The question: how do we put this online so a person can type in their own local
AI connection and use PrivaticEye in a browser now, and from a phone app later.
[AnalyzicAI](https://github.com/web3web4/analyzicai) is the org reference for
deployment and bring-your-own-key (`user_profiles` with encrypted per-provider
key columns, RLS, tier rate limits, `ENCRYPTION_KEY`); its stack is Next.js 16 +
Supabase + Vercel.

The POC today is deliberately the opposite of a deployed service: the web host
binds `127.0.0.1` with no auth (D25), one engine is cached on `globalThis` per
process (D21), all configuration comes from env at startup
([settings.ts](../../../apps/web/src/server/settings.ts)), and the vision client
only speaks Ollama's `BaseUrl + /api/tags + /api/generate`
([ollama.ts](../../../packages/core/src/vision/ollama.ts)). Since the analysis
record landed, the same host can also serve stored camera frames and verbatim
prompts out of a local SQLite file when recording is on (D32), which is a second
reason exposure cannot be an afterthought.

This artifact is the assessment and the ordered path. It changes no code.

## Plan

### The decision first

Deploy the **front end**, not the product. The camera, the model and the speech
stay on a machine the user owns; the browser is told where that machine is. The
URL a person types in is therefore a _reachability_ question, not a _where does
inference happen_ question.

| Topology                                       | Verdict for the shipped path                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------------------- |
| A. Cloud-held camera + cloud inference         | ❌ Kills local-first, and the token bill is real (§Rationale 6)                  |
| B. Public front end + engine on user's machine | ✅ This is the answer; it is what "enter his local AI data" means                |
| C. B + opt-in account layer (AnalyzicAI-style) | ✅ Later, and only for settings sync / tiers / admin — never in the offline path |

Three consequences of B that are not optional:

1. The page must be HTTPS, and it must be allowed to reach a private address
   (§Rationale 2). Raw `http://<laptop>:3000` shared over the internet is not a
   plan, it is an exposure. The Phase 0 camera decision raised the bar further:
   HTTPS is needed on the plain LAN too, because `getUserMedia` is a
   secure-context-only API.
2. D25 (no auth, loopback) and D21 (one engine per process) have to be
   superseded by explicit decisions, not quietly violated.
3. The camera lives in the browser on mobile, which fixes the mobile route as
   "PWA uploader first, native `FrameSource` later" and makes the HTTPS work in
   Phase 4 a prerequisite of Phase 6 rather than an optional extra.

Execution order is therefore **1 → 2 → 3 → 4a (LAN HTTPS) → 6 → 4b (tunnels) →
5 → 7**, not strictly numeric: the phone camera is worth more than a public URL.

### Phase 0 — Decisions (made 2026-12-07)

- [x] **Camera on mobile: the phone's own camera, via a PWA `getUserMedia`
      uploader into a host-side `FrameSource`.** The native app (`todo/scratch.md` `[P2]`) is
      the later step, not the first one. The desktop-camera / remote-control idea
      is dropped, so D28 stands untouched.
- [x] **Auth: a per-machine bearer token. No accounts, no identity provider in
      v1.** Supabase Auth stays a possible later layer (§8), behind the same
      token-checking interface.
- [x] **Storage: browser storage only.** The entered endpoint and token are never
      written to disk, a database, or a log (§7).
- [x] **Access: nothing public at first.** Stay on the local machine and the local
      network; the tunnel work moves to the back of the plan.

**The one consequence that reshapes the order — `getUserMedia` needs HTTPS on the
phone.** MDN states it flatly: the feature is available "only in secure contexts
(HTTPS)". `http://192.168.1.20:3000` is a secure context on the laptop, because
`localhost`/`127.0.0.1` are special-cased; it is _not_ one on the phone, which is
reaching a LAN IP from a different device. So the PWA-camera route cannot be
tested on a phone until the phone loads the page over real HTTPS — and that is
true even with "no tunnel, nothing public".

`next start` cannot close this gap by itself: `--experimental-https` (and its
`-key`/`-cert`/`-ca` forms) are documented options of `next dev` only; `next
start` accepts `-H`, `-p`, `--keepAliveTimeout` and nothing TLS-related. Ranking
the ways to get a trustworthy HTTPS origin on the phone:

1. **Tailscale `serve`** — real certificate, tailnet-only, nothing listening
   publicly, one command on the machine, plus the phone app. This is the smallest
   honest way to honour "local-only, nothing public" _and_ get HTTPS, so it is the
   recommended first step rather than a Phase 4 extra.
2. **`mkcert` local CA** — a private root whose cert you install and trust on the
   phone, then hand to a reverse proxy (Caddy) in front of `next start`. Truly
   zero third party, more setup per device.
3. **`next dev --experimental-https`** — self-signed, dev-only. Fine for a
   30-second check on a laptop; useless on a phone and not a product path.
4. **Cloudflare Tunnel + Access** — correct for sharing beyond the user's own
   devices; deferred with the rest of Phase 4.

The Local Network Access gate (§2) mostly disappears under this shape, which is a
bonus of the decision rather than an accident: the page, the frames and the engine
share one origin, so there is no public-page-to-private-address request to gate.
The gate still matters for the one case where the browser dials Ollama directly
with a user-entered endpoint, which is why that path stays experimental.

### Phase 1 — Bring-your-own connection (no exposure yet)

- [ ] Add a runtime connection surface to the web host: `GET`/`PUT /api/connection`
      returning `{ baseUrl, model, hasToken }` and accepting
      `{ baseUrl, model, token? }`. Zod-validated in `server/http.ts` like
      `CommandBody` (D31: env stays forgiving, request bodies are strict).
- [ ] Persist it in the browser (`localStorage`, per origin) and replay it on
      load; the server keeps it in memory for the lifetime of the session. The
      connection details are never written to disk, a database, or a log. That
      rule is about the connection only — the separate analysis record (D32)
      does put frames and prompts on disk, opt-in, and is handled in Phase 3
      rather than contradicted here.
- [ ] Validate on save through the existing probe (`OllamaVision.ping()` →
      `/api/tags`, plus `listModels()` for the model picker) and surface a real
      error string in the UI instead of the silent "ollama down" path.
- [ ] Redact the token everywhere. `redactUrl()` (`packages/core/src/sources/ffmpeg.ts`,
      D11) only masks `//user:pass@` URL userinfo — it does nothing for a bearer
      token, and D18 was superseded by D28. So: a dedicated masking step for the
      token in logs, in `PUT /api/connection` error text, and in health output;
      keep `redactUrl()` for what it already covers.
- [ ] Keep the browser boundary in one place: anything the HUD must show about
      the connection goes through `apps/web/src/shared/protocol.ts`, whose
      `ServerEvent` / `ClientCommand` unions are the only contract between the
      two sides — the shape is declared once and never redeclared in a component.
- [ ] Keep `OLLAMA_URL` / `OLLAMA_MODEL` as the operator default when no
      connection has been entered, so the current zero-config demo still works.

### Phase 2 — One session per viewer (supersedes D21)

- [ ] Replace `getSession()`'s `globalThis.__privaticSession` with a session map
      keyed by session id, with an idle TTL and an explicit `close()` per entry.
      The ffmpeg child must die with its session — a leftover `ffmpeg` holds the
      camera and hangs the next run silently
      (`agents-instructions/gotchas-reference.md`), and that risk multiplies per
      session.
- [ ] Make the lookup request-scoped. `getSession()` is called with no arguments
      from nine places — the seven route handlers, the `runCommand()` helper in
      `server/http.ts`, and `server/shutdown.ts`. Once more than one viewer can
      exist, the session has to come from the request's credential, so every
      call site gains the request (or an already-resolved session) and the
      zero-argument form is only allowed for the `default` session.
      `shutdown.ts` must close **all** sessions, not one.
- [ ] Keep a `default` session for the single-user local case so `pnpm start` with
      no auth behaves exactly as today.
- [ ] Give every session its own state, not module state. The latest frame is
      already per-session (`WebSession.latest`), but the log sink
      (`setLogSink()` in `packages/core/src/logger.ts`) and the health cache are
      process-global: with two sessions, one viewer's logs and environment
      report overwrite the other's. Decide per item whether it becomes
      per-session or stays global on purpose.
- [ ] Per-session the analysis record must be flushed and closed, not only the
      child process. `WebSession.close()` already flushes the forwarder before
      closing the store (D32); a session map inherits that obligation per entry,
      and a host that records must flush before reading `count()`.
- [ ] Bound the number of live sessions (one engine per viewer means one model
      stream per viewer; the local GPU is the limit, not the process).

### Phase 3 — AuthN/AuthZ on every route (supersedes D25)

- [ ] Credential shape is decided: **one long random bearer token per machine**,
      generated on the engine host, entered once in the browser and kept in
      browser storage. No accounts, no sessions, no password reset in v1. Every
      route requires it, including `GET /api/events`, `/api/frame.jpg` and
      `/api/state`. D25's own consequences section already says the open port is
      "unacceptable the moment it is exposed" and names `Authorization` on every
      route as the precondition — partial coverage is no coverage.
- [ ] The record routes are the highest-value target and must be in scope from
      the first commit of this phase: `/api/history` returns the verbatim prompt
      and model output for every analysis, `/api/history/<id>` one row, and
      `/api/history/<id>/image` serves the stored camera picture — the most
      sensitive surface in the system, and the only one that reads images at
      rest. `/api/history/<id>/image` is also `max-age=31536000, immutable`, so
      a shared browser caches camera frames for a year: the credential must be
      required on it, and the response must stay `private` and uncacheable by a
      CDN. When recording is off these routes 404, which is not a substitute for
      auth: the same port serves them the moment `PRIVATIC_RECORD=1` is set.
- [ ] Solve SSE auth explicitly: `EventSource` cannot set headers, so use a
      fetch-based SSE reader in the client (also gives retry control) or a
      short-lived single-purpose token in the query string. Decide, don't inherit.
- [ ] CSRF: `POST /api/command` needs a same-origin check plus the credential.
- [ ] Rate-limit the unauthenticated surface (`/api/connection` validation probes
      and the token entry step) so a public host cannot be used to port-scan a
      laptop.
- [ ] Keep `-H 127.0.0.1` as the default in `apps/web/package.json`. Because the
      phone must reach the LAN address, `-H 0.0.0.0` becomes an explicit opt-in
      (`--lan` flag or `PRIVATIC_LAN=1`) that refuses to start without a token
      set; on `0.0.0.0` without a token the app exits with the reason.

### Phase 4 — HTTPS, then reaching the machine from outside

Phase 0 moved the first half of this phase forward: HTTPS is no longer only a
"going public" concern, it is the price of the phone camera. Order within the
phase is now (1) a trusted HTTPS origin on the LAN, (2) tunnels for anything
beyond it.

- [ ] Provide a trusted HTTPS origin for LAN use. Recommended default: **Tailscale
      `serve`** on the engine host — real certificate, tailnet-only, no public
      listener, satisfies the phone's secure-context requirement. Documented
      alternative for users who want no third party at all: **`mkcert`** private
      CA + Caddy in front of `next start`, root certificate installed on the
      phone. Note in the docs that `next start` has no TLS options (the
      `--experimental-https*` flags belong to `next dev`) and that a self-signed
      certificate is not a usable substitute.
- [ ] Defer the public route (Tailscale `funnel`, **Cloudflare Tunnel + Access**)
      until Phases 1–3 are done, and only then for sharing beyond the user's own
      devices. Never forward a port and never expose Ollama itself
      (`OLLAMA_HOST=0.0.0.0` without a token is the leak).
- [ ] Put the token _in front of_ Ollama, not on Ollama: the engine is the only
      thing that talks to `127.0.0.1:11434`, so the model port stays loopback.
- [ ] Handle the browser's local-network gate for the remaining case that triggers
      it: the page is served from a public origin while the model endpoint is a
      private address. Chrome replaced the held Private Network Access work with
      Local Network Access (§Rationale 2): the user gets a permission prompt, so
      the response must still satisfy CORS. Test against real Chrome. Under the
      chosen topology the engine serves the page, so this prompt is avoided
      entirely — which is the practical argument for it.
- [ ] Prefer same-origin streaming: when the engine serves the page, frames go
      over the existing `/api/frame.jpg` + SSE and no cross-origin rule applies.
      Keep direct browser→Ollama as an explicitly experimental path only.
- [ ] Run `checkEnvironment()` behind `/api/health?refresh=1` as the pre-flight a
      remote user sees first (ffmpeg, Ollama, model, voices) — the machine that
      runs the engine is the only machine that can answer those questions.

### Phase 5 — Provider abstraction ("AI connection data" is not only Ollama)

- [ ] Introduce a `VisionClient` interface in core and make `OllamaVision` the
      first implementation. Its surface today is `model`, `ping()`,
      `listModels()` and `describe()`, so those four names become the contract —
      `ping` is the health check and `listModels` is what a connection form needs
      for the model picker.
- [ ] Add an OpenAI-compatible implementation (`/v1/chat/completions` with
      `image_url` data URLs + `max_tokens`) for llama.cpp server, LM Studio,
      vLLM, and a self-hosted gateway. Bearer-token header support comes here;
      `OllamaConfig` gains no token field.
- [ ] Preserve D3/D4 in both: non-thinking defaults, `max_tokens` as the hard
      ceiling, and no chain-of-thought field reaching speech. Test it per provider.
- [ ] The connection body becomes `{ provider, baseUrl, model, token? }`. No new
      runtime dependency in core (§Non-negotiables).

### Phase 6 — Mobile (phone's own camera, PWA first)

- [ ] Make the web host a PWA (manifest, icons, standalone display) so a phone can
      add it to the home screen. Zero core change. This is only useful in
      combination with the HTTPS work in Phase 4 — over plain `http://<lan-ip>`
      the page loads but `getUserMedia` is unavailable.
- [ ] Add the upload-fed `FrameSource` in the **host**: browser `getUserMedia` →
      canvas or `VideoFrame` JPEG → `POST` → engine. Core gains an interface
      implementation, not a browser dependency. `FrameSource.id` is a free-form
      string (today `avfoundation:<device>`, `file:<dir>`, `demo:synthetic`), but
      the closed lists that must grow are the CLI's `SOURCES` and the web's
      `WEB_SOURCE_KINDS`. Bound the upload rate to the engine's interval so a
      phone cannot queue frames faster than the model reads them, and drop rather
      than buffer.
- [ ] Add a camera permission state to the HUD: denied, unavailable (insecure
      context — say so explicitly, it is the most likely support ticket), and
      active.
- [ ] Then the real port (`todo/scratch.md` `[P2]`): native `FrameSource` (VisionCamera /
      CameraX) + native `SpeechEngine` (`expo-speech` / `AVSpeechSynthesizer`).
      D4 already guarantees `speechSynthesis` quality is good enough there. The
      PWA uploader is not a throwaway: it is the same host-side `FrameSource`
      shape the native app implements against the same contract.
- [ ] `FfmpegStreamSource` stays the documented extension point for a LAN camera;
      D28 is unchanged by any of this.

### Phase 7 — Reconcile the documents, then the gates

- [ ] New ADRs: supersede D25 (auth + exposure) and D21 (session per viewer);
      record the camera-location decision and the "credentials never leave the
      device" rule as its own decision; extend D32 with what exposure changes
      about the record (an authenticated surface now serves its images, and a
      tunnel makes a local file readable from outside).
- [ ] `docs/REQUIREMENTS.md` §4 lists "HTTPS / public deployment" and
      "user authentication" as explicit non-goals, and B9 asserts "no third-party
      requests from the web app" — both must be amended in the same change, not
      after. X2 / D32 stay true either way, but the line between "a file in the
      user's home directory, not a server" and "a file a remote browser can read"
      is exactly what this plan moves, so X2's wording needs the same pass.
- [ ] The record's user-facing docs (README section 1, "The record: check what
      the model was shown and told") must state the combination that matters:
      `PRIVATIC_RECORD=1` plus any exposure serves stored camera frames over the
      network, and the rotation cap limits how many rows survive, not who can
      read them.
- [ ] `docs/ARCHITECTURE.md` §7 already has the `cloud / multi-user` row, whose
      note is "needs auth + one session per user (M6)"; extend it with the
      connection-profile shape.
- [ ] README §1/§6 and `agents-instructions/architecture-reference.md` in step;
      the `todo/scratch.md` line "Phone as a second pair of eyes" is this same
      question and must be re-worded, not left to contradict the plan.
- [ ] A deployed target is what D29 says unlocks Playwright e2e
      (`todo/scratch.md` `[P3]`) —
      add it as part of Phase 4, not as a separate epilogue.
- [ ] `pnpm typecheck` · `pnpm build` · `pnpm test` · `pnpm lint` ·
      `pnpm format:check` · `pnpm lint:md` ·
      `pnpm run once -- --demo --plain --mute` all green; the local
      zero-config path (`pnpm start`, no credentials, no tunnel) must still work
      unchanged.

- [ ] **Boundary validation** — every new request body and stored profile is
      Zod-validated in the host before the engine sees it; a bad URL is a 4xx
      with a message, never a stack trace.
- [ ] **Type safety** — `VisionClient` is a discriminated union on `provider`; no
      `any` in the token path; `noUncheckedIndexedAccess` stays satisfied.
- [ ] **Failure handling** — an unreachable or wrong endpoint fails with a
      one-line cause in the UI, the session survives, and a retried save is safe;
      closing a session always kills its ffmpeg child.
- [ ] **Interface quality** — a first-time user can enter a connection, see
      health, and reach a spoken sentence without reading the README; the HUD
      never blocks the caption, and it stays operable on a phone viewport.
- [ ] **Code organization** — auth, tokens, sessions and identity stay in the
      hosts; core keeps exactly one runtime dependency (`sharp`) and no process,
      network-identity or storage concerns (D14, non-negotiable 3).
- [ ] **Comment hygiene** — only non-obvious WHY (e.g. why the token is never
      persisted, why SSE avoids `EventSource`).
- [ ] **Testing** — connection profile validation, session map lifecycle
      (create/idle-expire/close kills the child), SSE auth, provider request
      bodies + aborts against a fake `fetch`, and a token-redaction test that
      would fail if the token were logged.

## Rationale

_If needed — for reviewers_

1. **The obstacle is not deployment, it is where inference lives.** The frames
   are already ~52 KB webp and the loop is latency-driven (3 s deadline,
   `engine.ts`). Moving inference to a cloud GPU adds a network hop and a per
   token price to the one path the product promises is local, and it does nothing
   for the actual user need, which is "use the model already on my machine".
2. **A public page calling a laptop is now permission-gated, and it changed
   recently.** Chrome's first attempt (Private Network Access: a preflight
   carrying `Access-Control-Request-Private-Network: true` answered by
   `Access-Control-Allow-Private-Network: true`) was put on hold, and Chrome 142
   ships the replacement: **Local Network Access**, a user permission prompt for
   any request from a public origin to a private or loopback address, available
   only in secure contexts. So: HTTPS is mandatory, the user sees a prompt saying
   the site wants to reach their local network, and the target must answer CORS
   correctly. Two practical consequences: prefer the topology where the page is
   served by the machine that holds the camera and the model (no cross-origin,
   no gate), and never plan on a self-signed certificate — the gate requires a
   real context. Verify against a real Chrome build during Phase 4; the shipped
   behaviour and the flag state differ by version.
3. **Mixed content is the same trap from the other side.** An HTTPS page
   fetching `http://127.0.0.1:11434` is a secure-page-to-insecure-request
   combination that must be proven to work, not assumed. Routing the machine's
   endpoint through a tunnel (`https://<host>`) makes the question disappear,
   which is why Phase 4 prefers a tunnel over hand-rolled TLS.
4. **Core cannot run in a browser or on an edge runtime today, and M5's
   "zero-touch" does not mean otherwise.** `packages/core/src` imports
   `node:child_process`, `node:fs`, `node:path`, `node:zlib`, `node:stream`,
   `node:timers/promises`, `node:util` and `node:events` (the engine extends
   `EventEmitter`), uses `Buffer` in seven files, and needs `sharp`. A
   serverless/edge deployment of the engine is a rewrite, not a config change;
   the browser may own _capture and speech_, never the engine.
5. **The camera location was the real fork, and it is now decided: the phone
   brings its own camera.** Today the _server_ holds the camera through ffmpeg
   (`avfoundation|dshow|v4l2`), and a phone browser cannot reach that device.
   Since D28 deleted the network-camera sources on purpose, the plan took the
   other branch: `getUserMedia` in the browser feeding a host-side
   `FrameSource`, with the native app (`todo/scratch.md` `[P2]`) as the later, better version
   of the same contract. The "phone as remote control for the laptop's camera"
   option is closed — it would have needed either a reintroduced network camera
   source or a second streaming path.
6. **The cost argument against cloud inference, made concrete.** 0.5 fps of
   JPEGs is ~0.2 GB/hour of upload per user and ~1,800 vision calls per hour,
   each with an image in the prompt. Even at self-hosted GPU prices that is a
   per-user-per-month number a free accessibility tool should not have, while
   the user's M-series laptop does it for free in ~0.3 s per frame
   (`docs/VERIFICATION.md` timed guide runs).
7. **Why the BYOK secret must NOT follow AnalyzicAI's storage model here.**
   There, the secret is a cloud API key and the server is the caller, so an
   encrypted column is exactly right. Here the "credential" is a URL plus a
   token that unlocks the user's home network. Putting it in Postgres means a
   third party's database holds a key to their house, and the server could not
   use it anyway — it cannot reach the laptop. Rule: entered connection details
   live in the browser, sit in the engine's memory for the session, and are never
   written to disk, a database, or a log.
8. **What to copy from AnalyzicAI when accounts arrive (Phase C).** A
   `user_profiles` table keyed to `auth.users`, holding `status`,
   `subscription_tier`, `daily_rate_limit` and `is_admin` alongside the
   encrypted provider key columns, with RLS on the user's own row and no
   self-escalation; a `SECURITY DEFINER` create-profile trigger with a fixed
   `search_path`; plus `012_auto_approve_byok`,
   `013_token_based_rate_limiting` and `014_freemium_model`, and
   `ENCRYPTION_KEY` as a 32-byte hex (`crypto.randomBytes(32)`). Adopt that shape
   for settings sync, tiers and admin. Do not add a column for the vision
   endpoint or token (§7).
9. **How this squares with D29.** D29 keeps Supabase and Vercel out because the
   shipped path must work offline; it does not forbid a deployed front end. The
   reconciliation is local-first, not local-only: static UI, marketing site and an
   optional account layer may live in the org cloud; no network hop may sit inside
   camera → model → speech.
10. **Access routes, ranked.** Tailscale `serve` (tailnet-only HTTPS from the
    machine, best for the user's own phone, no public surface) → Tailscale
    `funnel` (public URL with identity-gated requests, good for one named helper)
    → Cloudflare Tunnel + Access (public HTTPS, IdP auth, zero open ports, best
    for sharing) → ngrok with a static domain (fine for a demo, weak for an
    assistive daily driver) → raw port forwarding + Let's Encrypt (rejected:
    NAT loopback often makes the LAN address unreachable from the same Wi-Fi, and
    it invites exposing Ollama).
11. **Do not solve the accessibility problem with a web app that a blind person
    cannot drive.** Whatever is deployed must keep ARIA labels, keyboard-only
    operation and spoken first-run guidance; the current HUD is unauthenticated
    and simple, which is a feature to preserve, not to complicate with a login
    wall that has no audio path. The per-machine token is the one unavoidable
    gate, so it must be enterable by ear and by keyboard, and it must never be
    re-typed on reload.
12. **Two browser rules decide the deployment shape, and both are secure-context
    rules.** `getUserMedia` is available only in secure contexts, so the phone
    needs HTTPS even on the LAN; and Chrome's Local Network Access gates
    public-page-to-private-address requests behind a permission prompt (§2).
    Serving the page from the machine that owns the camera and the model, over one
    HTTPS origin, satisfies both with one mechanism. That is why the plan spends
    its reachability budget on a LAN-tailored HTTPS origin first and on a public
    URL later.

### Open questions

The Phase 0 decisions are recorded above. What is still open, and when it must be
answered:

- **SSE credential transport** — fetch-based reader (more code, real retry
  control, header auth) vs short-lived query-string token (tiny, leaks into
  history if logged). Decide in Phase 3, before any auth code is written.
- **Where the per-machine token is generated and shown** — CLI `--doctor` output,
  a startup line, or a file the user opens. It must be reachable by the person who
  set the machine up, and it is the only credential in the system.
- **iOS `speechSynthesis` behaviour in a home-screen PWA** — voice availability,
  and whether first-speech still needs a user gesture there. D4 only vouches for
  it inside a normal browser tab. Verify on a real iPhone during Phase 6, since
  the phone is now the primary mobile target.
- **iOS Safari and the camera in standalone mode** — `getUserMedia` needs the
  secure context _and_ the permission prompt to behave the same outside the
  browser chrome as inside it. Same verification pass.
- **What a wiped browser profile means for the user** — no accounts means a
  cleared profile loses the connection and the token. Whether that is acceptable
  for an assistive daily driver is a product call to revisit before Phase 4, not
  after.

---

## Outcome

## Notes
