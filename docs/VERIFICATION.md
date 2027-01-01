# VERIFICATION

Everything below was **actually run** and the output is real (trimmed only where
marked). Last full pass: **2026-11-27** on the M4 Pro MacBook of the
[verified environment](#verified-environment), after the org-standards adoption
(D29); the sections below that
block carry the 2026-11-26 monorepo-split captures. Section 11 is the recipe to
re-run the whole matrix. The per-pass delta sections near the top are partial
passes: each re-ran only what its change touched and reports the totals it saw
that day, so their test counts differ from each other and from section 1.
The unit tests are `pnpm test`. This document covers what unit tests cannot:
real ffmpeg, a real camera, a real model, real HTTP, a real browser, and the
process table. If you change behaviour, re-run the sections that cover it.

## Verified environment

The machine and tool versions the POC is known to run on. This is the current
supported configuration.

|                 |                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| Verified        | 2026-12-12                                                                                                 |
| OS / arch       | macOS (darwin) arm64, MacBook Pro M4 Pro                                                                   |
| Node            | v22.22.0 (`engines` allow >= 20.9)                                                                         |
| pnpm / turbo    | 10.32.1 (`packageManager`) / turbo 2.11.13                                                                 |
| Next.js / React | 16.4.6 / 19.3.1                                                                                            |
| Ollama          | 0.40.21 at `http://127.0.0.1:11434`                                                                        |
| Default model   | `qwen3-vl:2b-instruct` (non-thinking, ~1.9 GB)                                                             |
| ffmpeg          | 9.0.2 at `/opt/homebrew/bin/ffmpeg` — **not on PATH**; auto-found via Homebrew paths, or set `FFMPEG_PATH` |
| Tests           | vitest suite per package, vitest 4.1.12                                                                    |

## Log stamps are the machine's clock, not UTC (2026-12-18)

A log line is compared with a wall clock, so both hosts now stamp local time. `logTimestamp()` in
`packages/core/src/logger.ts` is the one clock: `consoleSink` uses it, and the CLI's coloured
`render()` in `packages/cli/src/logger.ts` uses the same export, so the two cannot drift. The record
is untouched — `analysis` rows keep real epoch timestamps.

Machine `date` reported `16:01:11 CET+0100`. `LOG_LEVEL=debug node packages/cli/dist/main.js --demo
--once --plain --mute` then printed:

```text
16:01:19.907 [hud] starting demo source…
16:01:19.908 [demo-src] rendering 5 synthetic scenes every 4s
16:01:20.011 [engine] [person] 87ms -> لا شيء
16:01:20.022 [hud] nothing to report (person)  [person 0.1s]
```

and `date` beside it read `16:01:20`. The same run with the coloured HUD (no `--plain`) stamps
`16:01:29.559`, `16:01:29.560`, `16:01:29.673` against a wall clock of `16:01:29`.

`packages/core/test/logger.test.ts` locks the format (`HH:MM:SS.mmm`, zero-padded) and sets `TZ` to
`UTC`, `Asia/Riyadh` and `America-Los_Angeles` to prove the stamp follows the machine's zone.

Not re-run for this change: the camera and browser sections. Only the two log sinks moved, and no
`--once`, capture, transport or speech path was touched.

## The picker stacks the ring's groups: front, gear, top surface (2026-12-12)

Requested by the user: the ring's groups on screen in the order **Front, Gear, Top surface**, one
under the other. `RING_GROUPS` in `apps/web/src/components/ring-layout.ts` is that array and the
pad lays the groups out in a column, so both pages moved with one change; the positions _inside_
a group are the ring's and are untouched, and `docs/RING-MAP.md` keeps the device's own order,
gear first. `apps/web/test/ring-layout.test.ts` locks the order (web: 401 tests passed).

Production build (`next start`), in-app browser at 1104 × 831, no console error on either page:

| Page     | Measured                                                                                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/Live`  | Front (140 × 211), then Gear (440 × 305), then Top surface (290 × 211), all three at x 340; every cell 140 × 84; the gear's cells at local x 150, then 0 and 300, then 150 — the diamond |
| `/modes` | the same three groups at x 366 (224 × 358, 650 × 500, 430 × 358), each with its note; every cell 210 × 132, the gear's at local x 220, then 0 and 440, then 220                          |

One x for all three is the point: the front's single column and the gear's diamond no longer sit at
different heights, so the roomy page and the compact page read the same way, top to bottom.

The cost is height, and it is worth knowing: the picker is now 766 px tall on `/Live` and 1318 px on
`/modes`, so at this viewport the top surface is below the fold on both. Nothing is cut off, the page
scrolls, and on a narrow window this was already the shape.

Pressed a cell afterwards: `Hazards` moved `mode` in `/api/state` and its own `aria-pressed`, and
`Read people` put it back.

## Turbopack dev reload loop (2026-12-12)

Requested by the user: "Still flikering" — the report that followed the rail fix below,
which turned out not to cause it. The page reloaded itself dozens of times a second on
the dev server. Full record:
`task-plans/done/fixes/2026-12-11-1225-web-flicker-recurrence.md` → "Correction".

`pnpm dev` was restarted while browser tabs were open, and from then on every tab on
the origin reloaded itself continuously. A 125 000-line capture of one such server
holds 33 151 `✓ Compiled in 1ms` lines and one repeating cycle:

```text
GET /api/events 200        the document's SSE hook opens
GET / 200                  the same tab asks for the document again
✓ Compiled in 1ms          the server answers
```

- **~22 reloads a second per tab, and 0 with no tab attached.** A loop only runs while
  something is subscribed, so measuring it means attaching exactly one tab and counting
  `GET / 200` lines. The capture is from 2026-12-11, the day the loop was reported; the
  diagnosis and the config change are 2026-12-12.
- **The reload comes over the HMR socket, not from the page.** A script that records
  what the dev WebSocket pushes, in the first milliseconds of a fresh document:

  ```json
  {
    "type": "turbopack-message",
    "data": [
      {
        "resource": { "path": "static/chunks/apps_web_1anvha4rlo79g._.js" },
        "type": "restart"
      }
    ]
  }
  ```

  `restart` is the message whose client handler calls `window.location.reload()`, and the
  `hmrVersion` it carried was the same on every reload and older than the running server —
  a restored value, replayed to each fresh session. The first HMR event of one client is
  broadcast to every client, so a fresh session is reloaded before its first render
  settles and asks again: the loop feeds itself.

- **Proof that this is the source**: suppressing `window.location.reload` in the same
  probe stops the storm completely, and while it runs the console holds **0 errors** —
  no React warning, no failed request, nothing from the app. `updatedModules: []` in
  `.next/trace`, so no module actually changed: the restart reports a difference
  between the chunk list the restored dev cache answers with and the one the running
  server would serve.
- **It is sticky**: it survived deleting every `.next/dev/types` file, replacing
  `tsconfig.json`, `next.config.ts` and `.env.local`, and booting over the same warm
  cache. Clearing `apps/web/.next` stops it, which is the manual version of the fix.
- **The fix**: `experimental.turbopackFileSystemCacheForDev: false` in
  `apps/web/next.config.ts` — the workaround upstream reports in
  [vercel/next.js#100251](https://github.com/vercel/next.js/issues/100251) and
  [#100267](https://github.com/vercel/next.js/issues/100267), both open against 16.4.x.
  The reported payload is the same message with the same chunk-list id, in their case for
  an app at the repository root:

  ```json
  {
    "type": "turbopack-message",
    "data": [
      {
        "resource": { "path": "static/chunks/_1anvha4rlo79g._.js" },
        "type": "restart",
        "issues": [],
        "diagnostics": []
      }
    ],
    "hmrVersion": "N"
  }
  ```

  Ours is `apps_web_1anvha4rlo79g._.js`: the same `1anvha4rlo79g` chunk list, named for
  its directory. The flag turns off only the persisted **dev** cache; `pnpm build` still
  uses its own. After it: `apps/web/.next/dev/cache` holds no chunk data (0 `.sst`
  files), all eight routes answer 200, and three dev-server restarts with a route handler
  hit first each served **1** document with **0** `Compiled` lines.

- **And an attached tab stays put.** One tab that clicked through `/modes`, `/voice` and
  `/talk` with the SSE stream open kept the same document for 24 s — no further `GET /`
  lines on the server, and no `Compiled` lines.

- **Reproduction is probabilistic, upstream and here.** Upstream's controls say the loop
  needs client-side navigations in the tab before the restart **and** a route handler
  compiled by the restarted server before the tab reconnects, and it lands on about the
  third or fourth attempt. Five restart attempts here with the cache enabled and a tab
  that had clicked through `/modes`, `/voice` and `/record` produced 0 loops, as did two
  dev servers on one project and six boots over a warm cache. So the config change is the
  documented mitigation for a known upstream defect, not a fix proven by a local
  before/after: what is measured locally is that turning the cache off costs nothing
  (below) and the app is unaffected.
- **Upstream's own control**: with `experimental.turbopackFileSystemCacheForDev: false`
  the loop did not start in 8 attempts, and their larger app's chunk files were
  byte-identical across the restart — so the `restart` is the restored cache's version
  number not matching the running server's, not a real content change.
- **Turning the cache off costs nothing on this project.** `✓ Ready` prints in ~170 ms
  either way, and the first `GET /` after it measured 0.8–1.0 s with the flag `false` and
  1.0–1.2 s with it `true` (two cold and two warm boots each, 2026-12-12) — the persisted
  cache buys no measurable start-up time here.

## Rail hydration pass deltas (2026-12-11)

Requested by the user: "after some changes, it is flickering again" — the whole page,
on the dev server. Plan: `task-plans/done/fixes/2026-12-11-1225-web-flicker-recurrence.md`.

- **Not the picture box again.** The 2026-12-09 fix is still in force: built host,
  frames every 1 s, all eight pages, 30 s each — 0 shifts after the first 500 ms,
  0 new `<img>` nodes, one document for the whole window.
- **The rail was removing a row that the served HTML contained.** `app-shell.tsx` built
  it with `navSections({ talk })`, which drops the section whose feature this server
  closed. Every web page is prerendered — `.next/prerender-manifest.json` lists all
  eight — so with `PRIVATIC_TALK=0` the document arrives with eight rows and the
  browser's first render has seven. React answers that disagreement by throwing the
  document away and drawing the page again: a full redraw on every load, plus the console
  error below. The fix is `railSections({ talk })`: all eight rows always, the closed one
  muted and carrying its reason in `title`.

| Rail                            | Host         | DOM rows (HTML has 8) | Rows kept after hydration | Dev console     |
| ------------------------------- | ------------ | --------------------- | ------------------------- | --------------- |
| dropped the closed row (before) | `next dev`   | 7, `/talk` gone       | 7 — tree regenerated      | error #418 line |
| lists it, muted (after)         | `next dev`   | 8                     | 8                         | none            |
| dropped the closed row (before) | `next start` | 7, `/talk` gone       | 7                         | silent          |
| lists it, muted (after)         | `next start` | 8                     | 8                         | none            |

The reload counts taken during that pass (**+263 documents in 12 s** for the before
state) were measured while the loop in the section above was running, and are not a
reading of the rail: the after-state run happened to have no SSE subscriber, and a loop
needs one. The rows column and the console line are the rail's own measurements. A reload
loop is only measurable with a tab attached — the same server with zero tabs serves 0
documents in 12 s — and restoring a fix in a running dev server does not stop a loop that
is already running, so an after-measurement needs a fresh server and a fresh tab.

- **The dev console line, verbatim**: `Hydration failed because the server rendered
text didn't match the client. As a result this tree will be regenerated on the
client`. The production build keeps no message for the same mismatch — the only
  trace there is the row that is not in the DOM.
- **After, both hosts, all eight routes, `PRIVATIC_TALK=0`**: 8 rows on every route;
  `/talk` carries `data-closed`, `aria-disabled="true"` and
  `This server was started without a conversation. PRIVATIC_TALK=0 closes it.`, at
  the computed `opacity: 0.45` a disabled control gets. Standing on `/talk` it is
  still marked as the current section — the CSS mutes `a[data-closed]` only when it
  is not `aria-current="page"` (`apps/web/src/app/globals.css`). With the
  conversation open no row carries `data-closed`, `aria-disabled` or `title` and
  every row is at `opacity: 1`, so an open server renders the rail it rendered
  before this change.
- **What is still there, and is not this bug**: one shift per page load at ~35 ms,
  0.31–0.34 CLS, 0.56 on `/diagnostics`. Its sources are the status line and what
  hangs below it — the served header contains two chips (`Engine`, `Link`), the
  hydrated one nine, so the header grows from one row to four and `div.app-body`
  drops 43 px. This is the "one-time load jump" the 2026-12-09 section left
  untouched. Reserving the status line's height is its own change; the finding is in
  `task-plans/todo/notes.md`.
- **Quality gates, all green:** `pnpm typecheck` 10/10, `pnpm build` 6/6,
  `pnpm test` 1155 passed, `pnpm lint`, `pnpm format:check`, `pnpm lint:md` 0
  issues, `pnpm run once -- --demo --plain --mute` exit 0.

### Re-running this section

```sh
# dev, conversation closed on the server
(cd apps/web && PRIVATIC_TALK=0 npx dotenv -e ../../.env.local -- \
  next dev -H 127.0.0.1 -p 3001) > /tmp/dev-rail.log 2>&1 &
# attach ONE tab to http://127.0.0.1:3001/ , then:
grep -c 'GET / 200' /tmp/dev-rail.log      # twice, 12 s apart: must not grow
grep -c 'Hydration' /tmp/dev-rail.log      # 0
```

In the page, the rail is `document.querySelectorAll('.app-rail a')` — eight
`href`s, `/talk` with `data-closed` and `aria-disabled="true"`. Compare with the
document the server sent: `curl -s localhost:3001/ | grep -c 'href="/talk"'` must
agree with the DOM, because a difference there is this bug.

## Two-language conversation pass deltas (2026-12-11)

Someone presses a button and speaks; the same sentence comes back in the other language.
**/talk** holds the whole exchange, the last one also shows on **/Live**, and the front
button (`O` `G`) opens the microphone. Plan:
`task-plans/done/features/2026-12-11-0047-two-language-conversation.md`.

### Every gate, on the current tree

```text
pnpm typecheck     10/10 tasks
pnpm build         6/6 tasks
pnpm lint          clean
pnpm format        clean
pnpm lint:md       0 issues
pnpm test          1155 passed — core 419 · cli 173 · web 401 · remote 112 ·
                   history 36 · settings 14
pnpm run once -- --demo --plain --mute     exit 0
```

### A spoken turn, end to end

Production build, `qwen3-vl:4b-instruct` for the camera and `gemma4:e4b` for both halves
of an exchange, the pair `en ↔ ar`. A 22 050 Hz WAV of one spoken sentence stands in for
the browser microphone; everything else is the same request a page makes.

```text
{"type":"record","on":true}                 -> 200 {"ok":true}
{"type":"talk","on":true}                   -> 200 {"ok":true}
{"type":"talkPair","my":"en","their":"ar"}  -> 200 {"ok":true}
stats.runtime.talk = {"allowed":true,"on":true,"my":"en","their":"ar",
                      "speechModel":"gemma4:e4b","textModel":"gemma4:e4b","speakTheirs":true}
state.lastTurn = null          # before the first turn, so Live shows nothing invented
```

One spoken turn: `POST /api/talk`, `multipart/form-data`, one `audio` file. The response
is the turn's **state**; the two sentences arrive as a `turn` event on the stream, so a
second tab hears the same exchange exactly once.

```text
turn #6: heard=en answer=ar via=voice outcome=ok speak=true in 660ms
  said:     Where is the nearest pharmacy?
  answered: أَيْنَ أَقْرَبُ صَيْدَلِيَّةٍ؟
  models:   gemma4:e4b / gemma4:e4b
audio      : 200 in 702ms {"state":"turn"}
```

The vowel marks on the Arabic line come from the tashkeel pass the captions already use.

What the first press of a session costs was measured with no model loaded
(`ollama ps` empty before the first request):

```text
first spoken turn after a cold model : 200 in 6490ms {"state":"turn"}
second turn, model resident          : 200 in  878ms {"state":"turn"}
third turn, model resident           : 200 in  667ms {"state":"turn"}
```

Ollama keeps a loaded model for a few minutes, so the ~9× gap is paid once per session, not
per press. Nothing warms the speech model when the page is armed: a slow first press is
explained by the page naming the model that hears, not hidden.

A typed turn takes the same route with a `text` field instead of a file:

```text
turn #7 via=text en->ar outcome=ok in 565ms
  said: Where is the nearest pharmacy?   answered: أَيْنَ أَقْرَبُ صَيْدَلِيَّةٍ؟
turn #8 via=text ar->en outcome=ok in 110ms
  said: أين أقرب صيدلية؟                  answered: Where is the nearest pharmacy?
```

The direction is decided per turn, not per setting: #8 arrived in Arabic script, so it
was read as the other person's sentence and answered in English.

### Guards on the route

| Request                                                                            | HTTP | Response                                                                                        |
| ---------------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------- |
| an `audio` file within the cap                                                     | 200  | `{"state":"turn"}`                                                                              |
| a body that is neither an `audio` file nor a non-empty `text` field, JSON included | 400  | `Send an "audio" file, or a non-empty "text" field, as multipart/form-data.`                    |
| a typed sentence over 2000 characters                                              | 200  | cut, then answered as itself: `outcome=language-mismatch`, `translation:null`, `speak:false`    |
| a 3 MB `audio` file                                                                | 413  | `{"error":"The recording is too long."}`                                                        |
| bytes that are not audio                                                           | 409  | `{"state":"refused","error":"that recording could not be read (Could not read the recording)"}` |
| `Origin: https://example.com`                                                      | 403  | `{"error":"This request did not come from this page."}`                                         |
| the page switch off                                                                | 409  | `{"state":"refused","error":"the conversation is switched off on this page"}`                   |
| started with `PRIVATIC_TALK=0`                                                     | 409  | `{"state":"refused","error":"the conversation is switched off on this server"}`                 |

`PRIVATIC_TALK=0` also reports `allowed:false` in `stats.runtime.talk`, makes
`{"type":"talk","on":true}` fail with `the conversation is switched off on this server
(PRIVATIC_TALK=0)` (a refusal the host answers 500, the same way every other refused command
is), and marks Talk in the rail. `railSections({talk})` (`app-shell.tsx`) reads live runtime,
and every section stays listed whatever the server closed: the closed row keeps its place, is
muted to the same opacity as a disabled control, and carries the reason in its `title`. A row
that vanished with a runtime answer made the browser throw the prerendered document away and
draw the page again — see the rail pass below. `apps/web/test/shell.test.ts` locks that the
eight rows are always listed and that only the closed one is marked, and locks that every board
renders the shell, which is where `/talk` gets its rail, its status line and its one live
region. The route stays mounted and answers 200, so an old bookmark is not a 404; the sentence
that explains why (`This server was started without a conversation…`, `components/boards/talk.tsx`)
is board copy behind that client component, so a `curl` of `/talk` returns 200 with no such
line in the HTML. The rail `title` says the same thing in fewer words
(`This server was started without a conversation. PRIVATIC_TALK=0 closes it.`,
`components/nav.ts`), and it is in the browser's DOM only, not in that HTML. Reading either
needs a browser.

A pair of one language cannot be stored, so it never reaches a model:

```text
{"type":"talkPair","my":"tr","their":"tr"}
  -> 400 {"error":"\"my\" and \"their\" must be two different languages from: en, de, ar, tr."}
```

### The record of turns

Its page size, and the fact that its erase button touches only turns: `/api/history`
still had every entry after `clearTurns`, and the Record page's own button is
`clearRecord`.

```text
/api/turns?limit=5          -> 5 of 5: #10/language-mismatch/text #9/ok/text #8/ok/text
                                       #7/ok/text #6/ok/voice
/api/turns?limit=1&offset=1 -> 1 of 5: #9/ok/text
/api/turns?outcome=ok       -> 4 of 4
/api/turns?outcome=none     -> 0 of 0
/api/turns?limit=0|abc|9999 -> 400 {"error":"\"limit\" must be 1-500, \"offset\" and \"since\" whole numbers, …"}
{"type":"clearTurns"}       -> 200 {"ok":true}; the turns page is empty, the record is not
```

### The model that hears is named, not only the one that sees

`/api/health?refresh=1`:

```text
health ok=true problems=0
health ok [conversation] speech model gemma4:e4b can take audio
health ok [conversation] models on this server that can take audio: gemma4:e4b
```

### Not covered by this pass

The browser side of a turn — `getUserMedia`, the level meter, the ring's `O` `G` button
starting a recording, and `speechSynthesis` reading both lines — needs a real tab, a real
microphone and a real voice, and it has no automated test either: `apps/web`'s Vitest runs in
a node environment with no DOM, so `use-talk.ts` and `speech.ts` are outside its reach. What
is covered is the server's half — the route, the guards and the session's turn state machine
(`apps/web/test/talk-routes.test.ts`, `talk-session.test.ts`), and the ring's `listen`/`send`
split in `packages/remote/test`. The leaf an `O` `G` press
resolves to is decided in the tab (`webRemoteCapabilities(canListen)` in `use-remote.ts`),
so nothing about the microphone crosses the wire until a recording does.

## Ring-shaped mode picker pass deltas (2026-12-10)

The web host's mode picker is drawn where the ring's buttons are: the gear's four
directions, the four buttons of its two-by-two top surface, and the two on the front —
all ten, seven of them modes — on both **/Live** and **/modes**. Plan:
`task-plans/done/features/2026-12-10-2309-ring-layout-mode-picker.md`.

### Every gate, on the current tree

```text
pnpm typecheck     10/10 tasks
pnpm build         6/6 tasks
pnpm lint          clean
pnpm format        clean
pnpm lint:md       0 issues
pnpm test          1010 passed — core 339 · cli 173 · web 352 · remote 110 ·
                   history 22 · settings 14
pnpm run once -- --demo --plain --mute     exit 0
```

### The picker, measured in a real browser

A production build (`next build`, `next start`) opened in Chrome at 1104 × 832. Boxes are
read from the page rather than looked at: `apps/web` tests run in Node, so a browser is the
only place a drawn layout can be checked at all.

The bar under the picture: ten cells of 140 × 84, no prose, nothing but the labels. The
gear's group is 440 px wide and its cells sit at x 150, then 0 and 300, then 150 — a
diamond, one column narrower at the top and the bottom than in the middle. The top
surface's group starts under it at x 0, a two-by-two block at x 0 and 150, 290 px wide.
The front's group is one column 140 px wide at x 310, beside the top surface rather than
under it, and its two cells are one above the other.

**/modes** draws the same ten positions 210 × 132 with a line of prose under each group,
so the page that explains the modes also says how each group feels under a finger. Every
cell measured the same size as every other cell on the page. The two front cells needed a
height floor to get there: a grid row grows only to the tallest cell of its own group, so
before it they rendered 140 × 55 beside a top surface whose cells were 140 × 84, and the
front of the ring looked like a smaller button than the rest of it.

A cell shows its label. The letters and the keyboard key are in the accessible name and in
the tooltip, read here out of the DOM with the shipped `r1-keys` map in force:

| Cell              | Name                                            | Tooltip                                                    |
| ----------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| Find door         | `Find door, ring W then E, key f`               | `Ring W then E · key f`                                    |
| Find person       | `Find person, ring A then Q, key p`             | `Ring A then Q · key p`                                    |
| Read people       | `Read people, ring D then C, key s`             | `Ring D then C · key s`                                    |
| Describe scene    | `Describe scene, ring X then Y, key g`          | `Ring X then Y · key g`                                    |
| Read text         | `Read text, ring U then F, key r`               | `Ring U then F · key r`                                    |
| Hazards           | `Hazards, ring H then R, key h`                 | `Ring H then R · key h`                                    |
| Answer a question | `Answer a question, ring Z then T, key a`       | `Ring Z then T · key a`                                    |
| Start / Stop      | `Start the app, or pause it, ring J then N`     | `Ring J then N · Start the app, or pause it`               |
| Reserved          | `Reserved for a spoken question, ring O then G` | `Ring O then G · Nothing can record a spoken question yet` |
| Voice on / off    | `This tab's voice on or off, ring L then V`     | `Ring L then V · This tab's voice on or off · …`           |

### What a click does

- A mode cell moves `aria-pressed` and `GET /api/state` answers `mode: hazard`. The `now`
  badge follows it on `/modes`.
- The `J` `N` cell flips `stats.running` and its own label: `Stop` → `Start` → `Stop`.
- The `L` `V` cell flips this tab's stored `speak`, and its label follows: `Voice off` →
  `Voice on`.
- `O` `G` is `disabled` and takes no focus, so a press there cannot fall through to a
  page shortcut.

### The letters follow the map in force; the positions do not

With this browser's `privatic.remote` set to a custom map that pairs `Q` `B` and binds `Q
mode find`, the Find door tooltip reads `Ring Q then B · key f`, and a mode that map leaves
unbound reads `key p` with no letters at all — the page invents nothing. Set the profile
back to `r1-keys` and the shipped pairs come back in the same positions.

**0 console errors** on either page.

## Two letters per press pass deltas (2026-12-10)

Reading the Magicsee R1 as the device it is: one press of a button sends **two** letters,
so a control is a pair of letters and not a key. Verified here are the shipped `r1-keys`
map (`docs/RING-MAP.md`), the pair rules in `packages/remote`, and the composite commands
that let one button follow the voice. Plans:
`task-plans/done/features/2026-12-10-1430-ring-keyboard-mapping.md` and the reason the
media-key profile is not part of the product,
`task-plans/done/analysis/2026-12-10-1313-s22-is-a-consumer-remote.md`.

No ring was in hand for the presses below. To a host a typed letter and a ring letter are
the same event — the codes themselves were read off the ring with the key logger, which is
what makes `r1-keys` **confirmed** rather than assumed.

### Every gate, on the current tree

```text
pnpm typecheck     10 tasks, exit 0
pnpm build         6 tasks, exit 0
pnpm test          997 passed — core 339 · cli 173 · web 339 · remote 110 ·
                   history 22 · settings 14
pnpm lint          exit 0
pnpm format:check  All matched files use Prettier code style
pnpm lint:md       46 files, 0 issues
pnpm run once -- --demo --plain --mute   one sentence, exit 0
```

### The ten buttons, in a browser

Production build (`next start`), `/ring`, profile **Ring R1 — keyboard mode**. The status
line reads `Ring R1-KEYS` and _Wearing it now_ reads `listening`. The page's own registry
drew every pair, unbound `O` `G` left out:

```text
W + E — mode find
A + Q — mode person
D + C — mode social
X + Y — mode guide
U + F — mode read
H + R — mode hazard
Z + T — mode ask
L + V — hold the voice, or describe now, held: stop the voice, or say the last one again
J + N — start the camera, or pause it
```

One button is two `keydown`s a few tens of milliseconds apart. Each press answered in the
ring log with its **second** letter — the one that closes the pair — and named the action
the first letter's line is written against:

| Pressed | The page said               |
| ------- | --------------------------- |
| `W` `E` | `E → mode find`             |
| `A` `Q` | `Q → mode person`           |
| `D` `C` | `C → mode social`           |
| `X` `Y` | `Y → mode guide`            |
| `U` `F` | `F → mode read`             |
| `H` `R` | `R → mode hazard`           |
| `Z` `T` | `T → mode ask`              |
| `O` `G` | `O ignored: nothing bound…` |
|         | `G ignored: nothing bound…` |

The standing mode followed: after `U` `F` the status line read _Read text_, and after
`Z` `T` it read _Answer a question_, and that is what `/api/state` reported — so the mode
event reached the page and the server agreed with it.

### One button follows the voice

`L` `V` is one control with three answers, and the state decides which one fires. The
browser's voice was replaced with a counter that also reports `speaking` and `paused`, so
the calls behind the words are counted:

| Voice state | Press          | The page said                     | The voice received   |
| ----------- | -------------- | --------------------------------- | -------------------- |
| speaking    | `L` `V`        | `V → hold the voice where it is`  | `pause()` once       |
| paused      | `L` `V`        | `V → continue the held voice`     | `resume()` once      |
| speaking    | `L`—900 ms—`V` | `V → stop the voice`              | `cancel()` once      |
| idle        | `L` `V`        | `V → describe now`                | nothing, one request |
| idle        | `L`—900 ms—`V` | `V → say the last sentence again` | nothing              |

`J` `N` is the same shape on the camera: `N → pause` with the _Engine_ chip going
`running` → `paused`, `N → start` bringing it back to `running`. The engine really
stopped: mode presses kept working while it was paused and no new frame was analysed.

### The letters the ring takes

A pair claims **both** of its letters, because the partner of one button is another
button's page shortcut (`a`, `h`, `r`, `g`, `f`, `q`). Measured on `/`, profile
`r1-keys`:

| Situation                                 | Observed                              |
| ----------------------------------------- | ------------------------------------- |
| Letters typed into the **Ask** box        | the box read `hazard`, mode unchanged |
| `h` with nothing focused                  | ignored — no mode change, no page key |
| `s` (`KeyS`, in no pair)                  | `Read people` — page keys still work  |
| profile switched to **No ring**, same tab | `h` → `Hazards` again                 |

Switching to **No ring** was done in the same tab without a reload, and the page gave its
keys back immediately: the choice and the claim are written together.

### The terminal, with the pairs piped in

The ring is bytes on stdin, so the same device was reproduced by a shell script writing
each button's two letters ~20 ms apart, one button per second, into a raw-mode run:

```sh
PRIVATIC_SETTINGS=0 sh feed.sh | script -q /dev/null \
  node packages/cli/dist/main.js --demo --plain --mute --interval 4 \
  --duration 13 --remote r1-keys --remote-log press
```

```text
  remote  Ring R1 — keyboard mode — The ten buttons with the stick switched off (M+D).
          A press is one letter, its release another.
  the ring takes Q, G, R, F, H, A — this terminal no longer answers them (Ctrl+C ends the run)
  cues    afplay (Tink · Basso · Pop)
  keys    logging (press) — press a button to read its code

[hud] remote  W ignored: half a press: its other half never came, so nothing was meant
[hud] remote  E → mode find
[engine] mode -> find (Find door)
[hud] remote  V → say the last sentence again
[hud] remote  N → pause
[hud] remote  N → start
[hud] remote  O ignored: nothing bound to this key
[hud] remote  G ignored: nothing bound to this key
[hud] remote  Y → mode guide
[hud] remote  F → mode read
[hud] remote  R → mode hazard
[hud] remote  C → mode social
[hud] remote  M (KeyM) press raw m
```

A pair that stays open through an auto-repeat still answers once. With the logger on
everything, the repeats are visible before the command:

```text
[hud] remote  W (KeyW) press raw w
[hud] remote  W (KeyW) press raw w
[hud] remote  W ignored: an auto-repeat of a press already taken
[hud] remote  W (KeyW) press raw w
[hud] remote  W ignored: an auto-repeat of a press already taken
[hud] remote  E (KeyE) press raw e
[hud] remote  E → mode find
[engine] mode -> find (Find door)
```

Both halves of a pair arrived whether the device put them in one stdin chunk (`we`) or in
two (`a`, 20 ms, `q`): the burst window is the chunk boundary, not a letter gap. A held
`L`—900 ms—`V` was read as the held intent in the terminal too, which is the point of the
pair rule: the hold is measured between the two letters, so it needs no key-up event that a
terminal never sees. That 900 ms was written by the script, not measured on the ring: whether
the device really holds its second letter until the finger comes up is the one timing still
open (`docs/RING-MAP.md` → **How long a press may take**). A letter the ring does not own is
the app's, not the wearer's mistake:
`M` is in no pair of the map, so that keystroke fell through to the terminal's own key for
the letter, and its mute answered — the status chip moved on that very press:

```text
[hud] remote  M (KeyM) press raw m
⏺ read ar demo:synthetic 1f 0d -- muted rec off qwen3-vl:4b-instruct
⏺ read ar demo:synthetic 1f 0d -- voice  rec off qwen3-vl:4b-instruct
```

Which key sent that `M` was not identified during the run. It was not the ring's mode
button: that button is a mode modifier and sends no character at all, so no press of it can
reach a host (`docs/RING-MAP.md`, **Set the ring to keyboard mode**).

`--plain` stamps each line with `toISOString()`, so in a `+01:00` shell a 21:17 run prints
`20:17`. The run time is the machine's; the stamp is UTC.

### What the unit tests could not see

**A half press was named by the wrong letter.** Pressing `W` alone — half of `W` `E` —
logged `E ignored: half a press`. The pending press is opened by the first code and closed
by its partner, and the message read the partner. Fixed by naming the press after the code
that _opened_ it (`pressedCode()` in `packages/remote/src/controller.ts`); the same fix
names an abandoned pair. Locked by `packages/remote/test/shipped-map.test.ts` (a lone
`KeyW` reports `KeyW`) and `packages/remote/test/controller.test.ts`.

The web tests run in `environment: 'node'`, so the browser bridge — the claim on the page's
keys, the state read from `speechSynthesis`, the logger list, the registry — is only
provable the way it is above.

The two sections below this one name `s22`, which those runs chose: it is not one of the
profiles this app ships (`r1-keys` · `r1-stick` · `custom`), and a saved choice naming a
profile the app does not have starts on **No ring**.

## Guided ring setup pass deltas (2026-12-10)

Naming a ring button by pressing it, on the page, after the ring rules were made to agree
between the two hosts. Plans: `task-plans/done/features/2026-12-08-2136-bluetooth-ring-remote.md`
(the rules) and `task-plans/done/features/2026-12-09-1347-guided-ring-setup.md` (the setup).

### Every gate, on the current tree

```text
pnpm typecheck     10 tasks, exit 0
pnpm build         6 tasks, exit 0
pnpm test          937 passed — core 334 · cli 166 · web 333 · remote 68 ·
                   history 22 · settings 14
pnpm lint          exit 0
pnpm format:check  All matched files use Prettier code style
pnpm lint:md       0 issues
pnpm run once -- --demo --plain --mute   one sentence, exit 0
```

### Naming a button in a real browser

Production build (`next start`), Chrome at `1104 × 832`, `/ring`. No ring is needed for
this evidence: to the page a press on a keyboard and a press on a ring are the same event.

| Step                      | What the page said                                           |
| ------------------------- | ------------------------------------------------------------ |
| `T`, with no session open | the log: `T (KeyT) press raw t — the page's key`             |
| **Name a button**         | status line: `the setup is asking`; a note beside the log    |
|                           | `Press the button you want to name. Press Escape to stop.`   |
| `M`                       | `You pressed M. What should it do?`                          |
| **voice on or off**       | `Short press or held?`                                       |
| **A short press**         | `Done — M now voice on or off. Name another button, or say`  |
|                           | `you are finished.`                                          |
| the map afterwards        | profile `custom`, `KeyM mute` as the 13th line, the 12 lines |
|                           | before it unchanged, the box under Advanced openable         |

`Escape` during a capture returns the page to rest — the status line back to `listening`,
the map untouched, the page's own keys working again. A modifier is refused in words
(`That is a modifier key — Shift, Control, Alt or Command. … Press another button, or
Escape to stop.`) and the session stays open for the next press.

### The media button, claimed once and routed

A page receives play, pause and stop only after it claims `navigator.mediaSession`, and
only one owner can hold that claim, so the wizard does not take it — the page keeps it and
says who a press belongs to. Measured by recording what the page registers and calling
that handler the way the browser would:

```text
ring = s22, no question waiting    registered: play, pause, stop
media button while the setup asks  "You pressed Play/pause. What should it do?"
                                   and no command was run
the same button, no question       the log: Play/pause → stop the voice
switch the ring to r1              the claim is given back
switch back to s22                 play, pause, stop are claimed again
```

The button is named **Play/pause** — the same words the parser uses for that code — so the
button answers to the press that named it.

That measures the page's side only. No real media key was pressed: the handler was called the
way a browser calls it. Whether a browser hands the button to this tab is the browser's
decision — media buttons go to the one active media session, normally a tab that is playing
something, and this page plays only short cues. A volume or mute button is neither a key nor a
media-session action, so it reaches neither host, on any browser.
`task-plans/done/analysis/2026-12-10-1313-s22-is-a-consumer-remote.md` reads a real
consumer-control ring off the machine and records what follows from that.

### What the unit tests could not see

`onRemoteSettingsChanged` followed the stored ring only through the `storage` event, which
by design never reaches the tab that wrote it. `/ring` is exactly that tab: choosing a
ring, turning the logger on, or naming a button left the page driving with the choice it
loaded at mount, until a reload. Writing the choice now also tells the tab that wrote it.
In the same tab, without a reload: with **No ring**, `V` logs `V (KeyV) press raw v — the
page's key`; switching back to `s22`, `V` logs `V → voice on or off` and the voice flips.

## App-shell UI review pass deltas (2026-12-10)

Re-check of the pass above, in a real browser and in the paths the web unit tests do
not cover: what a cold page looks like before the engine starts, what the keyboard
does on every route, and what the mixed-script "Not spoken" card looks like in the
live DOM for each outcome. Plan and verdict:
`task-plans/done/features/2026-12-09-2210-web-app-shell-ui.md` and
`task-plans/done/analysis/2026-12-10-1124-app-shell-ui-review.md`.

### Every gate, on the current tree

```text
pnpm typecheck     10 tasks, exit 0
pnpm build         6 tasks (next build lists /, /modes, /record, /ring, /setup,
                   /voice, /diagnostics + the 9 api routes), exit 0
pnpm test          880 passed — core 334 · cli 166 · web 291 · remote 53 ·
                   history 22 · settings 14
pnpm lint          exit 0
pnpm format:check  All matched files use Prettier code style
pnpm lint:md       0 issues (42 files)
pnpm run once -- --demo --plain --mute
                   10:27:43 [hud] أَمَامَكَ جَدَارٌ أَزْرَقُ فَارَغٌ، وَتَحْتَهُ
                   سَطْحٌ بَنِيٌّ…  [guide 5.5s]
                   stopped — 1 analyses, 1 descriptions                    exit 0
                   (the stored setup answers in Arabic; the CLI smoke is the
                   same one sentence either way)
```

### A cold page, before anything runs

`next build` from scratch, no browser storage, the host started with
`PRIVATIC_SETTINGS=0 PRIVATIC_SOURCE=demo`, recording and speech off, and **no
command sent** — the engine is still paused and no frame has been analysed. Chrome,
`1440 × 900`, measuring elements rather than the scrollbar (axe reports 0 violations,
0 inapplicable and 37 passes per page).

| Route          | sections | h1 px | min text px | buttons | inputs | status region | rail | scroll |
| -------------- | -------: | ----: | ----------: | ------: | -----: | ------------- | ---: | ------ |
| `/`            |       21 |  26.0 |        16.0 |   46–55 |     54 | `status`      |  280 | none   |
| `/modes`       |       23 |  26.0 |        14.3 |   46–55 |     54 | `status`      |  280 | none   |
| `/voice`       |       25 |  26.0 |        16.0 |   46–55 |     54 | `status`      |  280 | none   |
| `/record`      |       14 |  26.0 |        16.0 |   46–55 |     54 | `status`      |  280 | none   |
| `/ring`        |       24 |  26.0 |        14.0 |   46–55 |     54 | `status`      |  280 | none   |
| `/setup`       |       25 |  26.0 |        16.0 |   46–55 |     54 | `status`      |  280 | none   |
| `/diagnostics` |       15 |  26.0 |        14.0 |   46–55 |     54 | `status`      |  280 | none   |

- **One `h1`, one announced region each.** The `<output class="app-status">` is the
  only `role="status"` on the page; the page-level `aria-live="polite"` wrapper is
  suppressed while it is present, so a caption is not announced twice.
- **Smallest type is 14 px.** The three routes that reach 14.0 or 14.3 px do it with
  `text-[0.875rem]` and `text-[0.88rem]`, not with a scaled-down `<kbd>` — the key
  hint now has a floor: `max(0.75em, 14px)`, because a key name in 12 px small print
  is unreadable even for a sighted guide.
- **Hit areas.** Buttons 46–55 px tall, fields 54 px. Below 44 px only three things
  remain, all accounted for: the visually-hidden "Skip to this section" link (1 px
  until it takes focus), the checkbox and radio inputs themselves (27 px inside a
  46–55 px label that is the real target), and the inline "Record" link in one Live
  sentence (20 px, an inline link inside running text with a 55 px block-level
  duplicate to the same page).
- **The shell costs 233 px** of a 900 px viewport: the bar plus the header block ends
  at y=191 and the page content starts at y=233. That is the price of the always-on
  status line, and it leaves the caption and the frame above the fold.
- `/settings` and `/history` answer **404**, so nothing is reachable under two names.

### The keyboard, on the page

Each probe sends the real key to the real browser and reads what happened. `tab_on_*`
means "focus moved", the others mean "the engine acted".

| Focus          | Tab   | Space  | `g`    | Arrow   |
| -------------- | ----- | ------ | ------ | ------- |
| page           | moves | acts   | acts   | ignored |
| a text control | moves | silent | silent | silent  |
| a button       | moves | acts   | silent | silent  |

- **Tab is never swallowed**: the handler has no `Tab` branch, so focus keeps moving
  through the page in DOM order — caption → Ask → mode bar, and up the rail.
- `Space` and `Enter` are left to a focused button, so a button does not fire twice.
- A shortcut typed in a text box is ignored: the page has 7 text controls (Ask, setup
  fields, ring pairing) and typing `g` in one must not switch mode.
- **Focus is visible**: `outline: 3px solid rgb(77, 163, 255)`, `outline-offset: 2px`,
  on buttons, links, inputs and the mode bar. `:focus-visible` only answers real key
  input, so a scripted `.focus()` shows no ring by design.
- Focus lands on the heading of the page you navigated to, so a screen reader starts
  the new page at its name instead of at the top of the document.

### The mixed-script card, in the live DOM

Reproduced with a stand-in Ollama (`/api/generate` returns fixed Arabic whose mixed
clause is `沙发上`), `PRIVATIC_MODE=guide PRIVATIC_LANGUAGE=ar PRIVATIC_TASHKEEL=0`,
the engine running on the demo source. The card is read from the DOM, verbatim.

```text
pruned    header  NOT SPOKEN — The clause with the foreign letters was dropped.
          refused <p lang="ar" dir="rtl" aria-hidden="true" class="… line-through">
                  الْكُرْسِيُّ沙发上 أَمَامَكَ، وَالْبَابُخَشَبٌ مَفْتُوحٌ…</p>
          kept    <p lang="ar" dir="rtl">وَالْبَابُخَشَبٌ مَفْتُوحٌ.</p>
          footer  Describe scene · frame #1 · repair 4 ms
          status  Looked · said 1 · 1        caption  وَالْبَابُخَشَبٌ مَفْتُوحٌ.

rejected  header  NOT SPOKEN — Nothing was spoken for this frame.
          refused <p lang="ar" dir="rtl" aria-hidden="true" class="… line-through">
                  الْكُرْسِيُّ沙发上 أَمَامَكَ.</p>
          footer  Describe scene · frame #11 · repair 1 ms
          status  Looked · said 15 · 3       caption  (none yet)

retried   header  NOT SPOKEN — A second look at the same frame answered it.
          refused the same struck, aria-hidden paragraph
          fixed   <p lang="ar" dir="rtl">الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ،
                  وَعَلَى يَمِينِهِ مَكْتَبٌ خَشَبِيٌّ.</p>
          footer  Describe scene · frame #22 · repair 1 ms
          status  Looked · said 22 · 5       caption  الْبَابُ مَفْتُوحٌ…
```

- **The refused text is the only thing `aria-hidden`.** The card's own words — which
  outcome happened, which mode and frame, the repair time — stay announced, so a
  screen-reader user learns that the frame was refused without being asked to read
  Latin letters through an Arabic voice.
- **The same sentence is never both.** A caption and a refusal always come from
  different frames: while the `retried` card above was open, the caption beside it
  already carried the next frame's sentence. The card closes when a **later** frame is
  spoken: with the box open and the counter at `Looked · said 22 · 5`, the next clean
  answer left the page with `boxStillOpen: false` and `Looked · said 7 · 2` (the host
  had been restarted in between), and a silent frame or a mode change leaves the card
  where it is.
- **The counters move with the record off**, which is what makes "nothing was spoken"
  verifiable at all: with `PRIVATIC_RECORD=0` the counters climbed `1 → 5 → 15 → 22`
  while the engine ran. Each analysed frame pushes the stats whether or not it became
  a sentence, and it pushes them whether or not a record store is open.

### What a page change actually changes

- `/modes` → timing: save `interval=2`, `hazard=10` → `/api/state` reports
  `stats.runtime.intervalSec: 2`, `stats.runtime.hazardCheckEvery: 10`, and the status
  line's `Every 2 s` + the `Every 10th look` pace chip follow it.
- `/` → Start, Stop, Describe now, and the mode bar all change the run in the process:
  the status line goes `Engine paused → Engine running`, `Looked · said` climbs, and
  the mode name in the status line and the mode bar agree.

## Web app-shell UI pass deltas (2026-12-09)

Requested by the user: make the web host present as an app, with every setting next to
the feature it controls. Plan:
`task-plans/done/features/2026-12-09-2210-web-app-shell-ui.md`.

**Seven pages, one shell.** Each route is a server `page.tsx` with `metadata` (title
template `'%s · PrivaticEye'`) that renders a client board, and every board wraps its
content in `<AppShell>`: the wordmark and tagline, the always-on status line, a nav rail
that marks the current page, and one notices live region.

| Route          | Name        | Settings that live here                                                         |
| -------------- | ----------- | ------------------------------------------------------------------------------- |
| `/`            | Live        | picture + caption + what was discarded, the mode bar, the ask box               |
| `/modes`       | Modes       | one card per entry in `MODES`, the ask question, the interval, the dedup switch |
| `/voice`       | Voice       | language, voice, rate / pitch / volume, caption, "Arabic pronunciation"         |
| `/record`      | Record      | "Keep a record", and the browser of past analyses                               |
| `/ring`        | Ring        | which remote this browser wears, its key map, its log, the ring caption         |
| `/setup`       | Setup       | "Picture source", "Model", "Remembered settings" and where each value came from |
| `/diagnostics` | Diagnostics | the environment check, the counters, the running configuration                  |

`/settings` and `/history` are gone — replaced, not aliased:

```console
$ for p in / /modes /voice /record /ring /setup /diagnostics /settings /history; do \
    printf '%s ' $p; curl -s -o /dev/null -w '%{http_code}\n' localhost:3101$p; done
/ 200
/modes 200
/voice 200
/record 200
/ring 200
/setup 200
/diagnostics 200
/settings 404
/history 404
```

`pnpm --filter @web3web4/privatic-web exec next build`:

```console
Route (app)
┌ ○ /
├ ○ /_not-found
├ ƒ /api/command
├ ƒ /api/events
├ ƒ /api/frame.jpg
├ ƒ /api/health
├ ƒ /api/history
├ ƒ /api/history/[id]
├ ƒ /api/history/[id]/image
├ ƒ /api/sources
├ ƒ /api/state
├ ○ /diagnostics
├ ○ /icon.svg
├ ○ /modes
├ ○ /record
├ ○ /ring
├ ○ /setup
└ ○ /voice
```

**The shell measured, not assumed.** On a production bundle (`next start` on
`127.0.0.1:3101`, engine on `demo`), read through a browser with `getComputedStyle` and
`getBoundingClientRect` at a 1104 × 832 window:

| Page           | `h1` | smallest text on the page | status lines | contrast failures | overflow-x | console errors |
| -------------- | ---- | ------------------------- | ------------ | ----------------- | ---------- | -------------- |
| `/`            | 26   | 14.4 (status-pill label)  | 2            | 0                 | 0          | 0              |
| `/modes`       | 26   | 14.3 (`<kbd>` hint)       | 2            | 0                 | 0          | 0              |
| `/voice`       | 26   | 14.4 (status-pill label)  | 2            | 0                 | 0          | 0              |
| `/record`      | 26   | 14.4 (status-pill label)  | 2            | 0                 | 0          | 0              |
| `/ring`        | 26   | 14.4 (status-pill label)  | 2            | 0                 | 0          | 0              |
| `/setup`       | 26   | 14.4 (status-pill label)  | 2            | 0                 | 0          | 0              |
| `/diagnostics` | 26   | 14.4 (status-pill label)  | 2            | 0                 | 0          | 0              |

- Root type is 18 px, 20 px from 900 px up, so body copy is 18–20 px, the caption is
  23 px, a status value is 20 px and its label 16 px. The smallest text inside a page is
  15.6 px (`<th>`, `<dt>`, a mode one-liner); the two things below that are the
  status-pill labels at 16 px — they sit above a 20 px value — and `<kbd>` hints at
  14.3 px inside a button whose own label is full size.
- Contrast is checked against a real stack: the probe walks every ancestor
  `background-color` and alpha-composites it. A naive read of the tinted mode cards
  (`rgba(102, 182, 255, 0.14)`) reports WCAG failures that a browser does not render.
- Every `a`, `button`, `input` and `select` is at least 44 px tall, or is the
  visually-hidden skip link (1 px until it takes focus). A switch is a 27 px `input`
  inside a 44 px `<label>`. Rail links are 44 px on all seven pages and exactly one
  carries `aria-current="page"`.
- One live region per page: the caption on `/` and `/ring`, the record status on
  `/record`. The status line is deliberately not a live region — it would talk over the
  sentence. The caption carries `lang` and `dir` from the chosen language (`en` / `ltr`
  measured).
- The shell costs the page 233 px at the top: a 191 px sticky header (brand line plus
  two lines of the eleven live values) and the rail below it.

**One walkthrough, clicking with page JavaScript:**

| Page        | Action                                  | Observed                                                               |
| ----------- | --------------------------------------- | ---------------------------------------------------------------------- |
| Live        | Start, Describe now                     | the bar reads `Engine running`, one caption, the counters climb        |
| Modes       | save 2 s / hazard 10                    | `stats.runtime.intervalSec: 2`, `stats.runtime.hazardCheckEvery: 10`   |
| Modes       | pick `ask`, ask "is the door open"      | `mode: ask` and the question; the standing mode is unchanged           |
| Voice       | 181-voice list, language, three sliders | the selection sticks and the table follows                             |
| Record      | `Newer` / `Older`, open a row           | the row loads that row's exact system and user prompt                  |
| Ring        | profile `r1`                            | `privatic.remote = {"profile":"r1",…}`, the map and the chip read `R1` |
| Setup       | Use model, Reset to server defaults     | both disabled, with the reason, under `PRIVATIC_SETTINGS=0`            |
| Diagnostics | Re-check                                | 9 rows re-checked, the timestamp moves, no console errors              |

**Two deviations from the plan.** The plan listed a `Reconnect` button on
`/diagnostics`: `useHud` has no reconnect and `EventSource` retries by itself, so the
existing `Re-check` was exercised instead. Phone-width behaviour is read from the CSS,
not measured — this browser tool has no viewport emulation: below 900 px the shell is one
column, the rail becomes a horizontal strip, and the status values keep sharing the
header width with `flex-wrap`.

**What the tests do not cover:** `apps/web` has no DOM environment, so the shell and the
boards are covered by pure derivations (`nav.ts`, `status.ts`) and source-text checks
(`apps/web/test/shell.test.ts`). The numbers above are the DOM check that stands in for
component tests.

**Quality gates, all green:** `pnpm typecheck` 10/10, `pnpm build` 6/6, `pnpm test` 871
passed (core 334 · cli 166 · web 282 · remote 53 · history 22 · settings 14), `pnpm lint`,
`pnpm format:check`, `pnpm lint:md` 0 issues in 42 files, `pnpm run once -- --demo
--plain --mute` exit 0, `--demo --duration 12 --interval 1` 4 analyses.

### Re-running this section

Start a server that cannot touch the stored setup or the camera:

```sh
PRIVATIC_SETTINGS=0 PRIVATIC_SOURCE=demo PRIVATIC_MODEL=qwen3-vl:2b-instruct \
PRIVATIC_LANGUAGE=en PRIVATIC_SPEAK=0 PRIVATIC_RECORD=1 PRIVATIC_INTERVAL=3 \
PRIVATIC_HISTORY_DB=/tmp/privatic-verify.db \
  pnpm --filter @web3web4/privatic-web exec next start -H 127.0.0.1 -p 3101
```

Then read the page: font sizes from `getComputedStyle`, target heights from
`getBoundingClientRect`, colour ratio against composited backgrounds, `aria-current` and
`aria-live` from the attributes. `apps/web/src/app/globals.css` holds the sizes and the
900 px breakpoint; `apps/web/src/components/status.ts` decides what the status line says.

## Web HUD frame flicker pass deltas (2026-12-09)

Requested by the user: "the web app keeps flickering". Plan:
`task-plans/done/fixes/2026-12-09-2056-hud-frame-flicker.md`. It is not the
dev-server reload loop of the 2026-12-07 analysis: `grep -c 'Compiled in'
apps/web/.next/dev/logs/next-development.log` stayed at 1 across 15 idle seconds
and the tab kept one document for every measurement below. The page moves, it
does not reload.

- **The picture box had no height of its own.** `FrameView` keyed its `<img>` by
  the frame sequence, so every analysed frame unmounted the old element and
  mounted a new one, and the box height was the image's own height
  (`h-auto`). `/api/frame.jpg?seq=N` is a new URL each time, so nothing hid the
  gap: the picture vanished, the caption bar rose by the full height of the frame
  and everything below it followed, then fell back. In `apps/web/src/components/frame-view.tsx`
  the box now reserves its height with `aspect-ratio` (the ratio of the decoded
  picture, 16:9 until one decodes) and the single `<img>` only changes `src`,
  with `object-contain` so nothing of the picture is cut.

- **Before**, dev, one tab, engine on the webcam at `intervalSec: 5`, 30 s,
  `layout-shift` with `hadRecentInput` dropped: 23 shifts, 0.58 cumulative CLS.
  Grouped, exactly one recurring element — the figure's `figcaption`, 12 records,
  max displacement **532 px**, always a collapse-and-restore pair (0.0064 then
  0.0089) — plus the stats `dl` moving with it (0.017). A `MutationObserver`
  counted **9 new `<img>` nodes** in the same 30 s. Good is under 0.1 CLS per
  page load; this accumulated 0.58 every 30 seconds.

- **After**, same probe, same tab: **0 shifts and 0 new `<img>` nodes** over 28 s
  and 17 analyses, box steady at 330 px with computed `aspect-ratio: 960 / 540`.
  Production build and `next start`: 0 recurring shifts over 32 s and 7 analyses.
  Splitting the buffered records at 500 ms separates the recurring jolt from the
  one-time load jump, which this change did not touch:

| Variant              | Shifts after 500 ms (28 s) | CLS after 500 ms | Shifts in the first 40 ms |
| -------------------- | -------------------------- | ---------------- | ------------------------- |
| `key={seq}` (before) | 14                         | 0.121, growing   | 2, CLS 0.319              |
| reserved box (after) | **0**                      | **0.000**        | 2, CLS 0.395              |

- **A different capture ratio costs one adjustment, not a flicker.** Switching
  the live source from the webcam to `demo` in the same tab: box 330 → 439 px,
  `aspect-ratio: 640 / 480`, **2 shifts totalling 0.0131, once**; back to
  `webcam:0`: 0 further shifts, 0 `<img>` mounts. `/history` (1 shift, 0.0063)
  and `/settings` (1 shift, 0.0015) were already calm and stayed as they were.

- **Quality gates, all green:** `pnpm typecheck` 10/10, `pnpm build` 6/6, `pnpm
exec turbo run test --force` 847 passed with 0 cached, `pnpm lint`, `pnpm
format:check`, `pnpm lint:md` 0 issues, `pnpm run once -- --demo --plain --mute`
  exit 0.

### Re-running this section

Open the HUD, attach one browser tab to `http://127.0.0.1:3000/`, start the
engine (`POST /api/command {"type":"run","run":true}`), and read what moves:

```js
const seen = [];
new PerformanceObserver((l) => {
  for (const e of l.getEntries()) {
    if (e.hadRecentInput) continue;
    seen.push({
      t: Math.round(e.startTime),
      v: e.value,
      n: (e.sources ?? []).map((s) => s.node?.nodeName).join(','),
    });
  }
}).observe({ type: 'layout-shift', buffered: true });
// after ~30 s: seen.filter((e) => e.t > 500) must be empty while analyses climb
```

`buffered: true` is what makes the two groups comparable: without it the
page-load jumps are missing and the recurring ones look like the whole story.
Count element mounts the same way with a `MutationObserver` on `document.body`
(`{ childList: true, subtree: true }`, count added `IMG` nodes) — one per
analysed frame is the bug. Stop the engine and the server afterwards and check
`ps -eo pid,etime,command | grep -E "next-server|ffmpeg|/usr/bin/say"`.

## Ring remote pass deltas (2026-12-09)

Requested by the user: the ring remote "does not work — some commands are not
supported, media keys". Plan:
`task-plans/done/features/2026-12-08-2136-bluetooth-ring-remote.md`. Decision:
D39. The package, the terminal layer and the browser layer existed; the browser
never received a press. What was run on 2026-12-09:

- **The root cause was the mount, not the rules.** The server log held
  `Module not found: Can't resolve '@web3web4/privatic-remote'` for
  `apps/web/src/components/use-remote.ts`. `apps/web/package.json` did not declare
  the workspace package, so the bundler found nothing while typecheck and the
  tests passed anyway — pnpm's symlink farm resolves a dependency the manifest
  never claims. It is declared now.

- **Quality gates, all green:** `pnpm typecheck` 10/10, `pnpm build` 6/6, `pnpm
test` (847 tests: core 334 · cli 163 · web 261 · remote 53 · history 22 ·
  settings 14), `pnpm lint`, `pnpm format:check`, `pnpm lint:md` 0 issues, `pnpm
run once -- --demo --plain --mute` exit 0.

- **Browser, the shipped `r1` map, `PRIVATIC_REMOTE=r1`, voice off.** The page's
  own key log, one line per press, no release lines:

```text
Up → next mode
V → voice on or off
Play/pause → describe now
Q ignored: this app cannot do that action here
```

`Up` moved the mode chip (person → social) and `V` moved the voice chip (voice
off → voice on). With voice on, `V` became
`V ignored: this app cannot do that action here`, because the page's mute is a
toggle and one key cannot set one state. /settings named both dead buttons in
words: `KeyQ: this app cannot be closed from a ring here, so this button does
  nothing.` `Play/pause` reaching the page is `navigator.mediaSession`: the browser
gives the system media button to one tab at a time. The only console error is
Chrome's expected `Blocked call to navigator.vibrate because user hasn't tapped
  on the frame`.

- **Terminal, a real pty** with `ESC [ A` written to stdin, `--remote r1
--remote-log all`:

```text
remote  Ring R1 (joystick ring) — Four stick steps and the stick press. The assumed codes are arrows plus Enter.
this map has not been read off the device: press every button with --remote-log press and check the codes
10:45:30.002 [hud] remote  Up (ArrowUp) press raw ESC[A
10:45:30.124 [hud] remote  Up → next mode
10:45:30.125 [engine] mode -> social (Read people)
```

One line for the press, one for the outcome — a terminal cannot see a release,
and an unusable release is not reported as a dropped press.

- **A bad setup fails at startup, exit 2, and says which line.** An unknown
  profile: `Unknown --remote "bogus". Choose: r1, s22, custom, off.` A map with
  one bad line, with the lines that parse kept:

```text
--remote-map: …/remote.map has 1 bad line:
  line 3: unknown action "fly". Choose: stop-or-describe, describe, stop, repeat-last, mute, run, pause, mode-next, mode-previous, quit, mode <name>
```

- **Process table clean** after every run above: no leftover `dist/main`,
  `next-server`, `ffmpeg`, `/usr/bin/say` or `afplay`.

**Not verified:** no ring hardware was present, so both shipped maps are
`status: 'assumed'` and the key logger is the way to turn one into a fact; the web
ring was driven with real keyboard events, not Bluetooth. Windows and Linux were
not run.

## Mixed-script repair pass deltas (2026-12-09)

Requested by the user: Arabic answers that mixed another script into one sentence,
and the useful half thrown away with the broken half. Plan:
`task-plans/done/fixes/2026-12-08-2147-repair-mixed-script-answers.md`. Decision:
D38. What was run on 2026-12-09:

- **Quality gates, all green:** `pnpm typecheck` 10/10, `pnpm build` 6/6, `pnpm
test` (847 tests: core 334 · cli 163 · web 261 · remote 53 · history 22 · settings
  14), `pnpm lint`, `pnpm format:check`, `pnpm lint:md` 0 issues, `pnpm run once --
--demo --plain --mute` exit 0. `--demo --mode guide --language ar --plain --mute`
  printed a fully voweled sentence.

- **The ladder, rung by rung, in a real terminal run.** The leak does not reproduce
  on demand, so a stand-in Ollama on a second port was asked for the exact sentence
  that leaked in the field, one run per outcome:

  ```sh
  node packages/cli/dist/main.js --source file --device tools/prompt-lab/data \
    --ollama http://127.0.0.1:11455 --language ar --mode guide --once --plain --mute
  ```

  Second answer came back clean, so the whole sentence is kept:

  ```text
  [hud] mixed-script answer (guide) — a second answer replaced it
  [hud] الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ، وَعَلَى يَمِينِهِ مَكْتَبٌ خَشَبِيٌّ.  [guide 0.0s]
  ```

  Second answer mixed as well, one clause clean, so that clause is what is said:

  ```text
  [hud] mixed-script answer (guide) — the mixed clause was dropped
  [hud] الْكُرْسِيُّ الْأَحْمَرُ أَمَامَكَ.  [guide 0.0s]
  ```

  Every clause mixed, so nothing is said and the record keeps the raw text:

  ```text
  [hud] mixed-script answer (guide) — nothing was spoken
  [hud] no usable answer (guide)  [guide 0.0s]
    stopped — 1 analyses, 0 descriptions, 1 empty
  ```

  `hazard` given the same answer took **one** request, not two: the high-priority
  channel never waits for a retry, and `mixed-script answer (hazard) — nothing was
spoken` is the whole user-visible effect.

- **The refused sentence reaches the log, not the transcript.** At the default level
  the transcript holds only the summary lines above, which is what a screen reader
  reads back. `LOG_LEVEL=debug` adds the pair:

  ```text
  [hud] not spoken: الْكُرْسِيُّ沙发上 أَمَامَكَ، وَالْبَابُخَشَبٌ مَفْتُوحٌ.
  [hud] spoken:    وَالْبَابُخَشَبٌ مَفْتُوحٌ.
  ```

- **Latin letters are not contamination in Arabic.** An answer with `red` in its
  second clause kept that clause: `ANSWER_SCRIPTS.ar` allows Latin, because a brand
  name or an English sign has to survive. A leak has to be a third script, which is
  why the fixtures above use Chinese.

- **Exit codes unchanged.** `--once` on a discarded frame exits 1 with
  `0 descriptions, 1 empty`, the same as any frame with no usable answer; a
  legitimate `لا شيء` still prints `nothing to report (guide)` and exits 0.

- **The leak rate is measurable** — `MODEL=<name> node tools/prompt-lab/run.mjs
<label> 1` reports a mixed-script percentage per language from core's own
  detector — and the first pass, 112 answers including Arabic on
  `qwen3-vl:2b-instruct`, measured 0%. No real model produced a leak during this
  pass, so the page's **Not spoken** card was wired but not yet observed; the
  2026-12-10 review pass drove one from a stand-in Ollama and records what the
  card shows.

## Local Arabic voweller pass deltas (2026-12-08)

Requested by the user: add a dedicated Tashkeel tool after the text is
generated. Plan:
`task-plans/done/features/2026-12-08-1757-local-tashkeel-engine.md`. Decision:
D37. CATT and Sadeed were examined and rejected; the engine is **Ichkil**
(`ichkil`, an optional peer dependency of core), selectable with
`--tashkeel-engine` / `PRIVATIC_TASHKEEL_ENGINE` / `/settings`, with the guarded
Ollama text pass as the fallback. What was run on 2026-12-08:

- **Quality gates, all green:** `pnpm typecheck` 8/8, `pnpm build` 5/5, `pnpm
test` 8/8 (669 tests), `pnpm lint`, `pnpm format:check`, `pnpm lint:md` 0
  issues, `pnpm run once -- --demo --plain --mute` exit 0.

- **The engine is reported, and never loaded by a status read.** `--doctor`
  prints `✓ local Arabic voweller installed, loaded on the first Arabic run`
  after loading nothing. Through the production surface, before any warm-up:

```text
status before warm: {"installed":true,"ready":false,"failed":false,"loading":false,"detail":""}
warm -> true in 48 ms;  status: {"installed":true,"ready":true,"failed":false,"loading":false,"detail":""}
```

- **Accuracy and latency, through `addTashkeel()`.** A vision client whose text
  pass always fails, so only the local engine can answer. Marks are per 100
  letters; the caption is the sentence the user reported:

| Engine | Caption                                                  | Time   | Marks     |
| ------ | -------------------------------------------------------- | ------ | --------- |
| ichkil | `الرجل في المنتصف، ينظر إلى الأسفل، على يساره كرسي أحمر` | 8 ms   | 86%       |
| ichkil | `شخص واحد، يظهر رأسه من أسفل الإطار`                     | 2 ms   | 89%       |
| ichkil | `على المكتب كوب أحمر وخلفه نافذة`                        | 3 ms   | 85%       |
| ichkil | `أمامك جدار فارغ، وتحته مستطيل أسود في الزاوية اليسرى`   | 3 ms   | 79%       |
| llm    | the same four captions                                   | 2–3 ms | identical |

The `llm` rows are the **fallback** working: the chosen engine failed, the other
one answered, and the output is identical because the local engine produced it.
The first row is the user's bug: `كَرْسِيّ` from the text model comes back
`كُرْسِيّ` — the correct damma on the kâf. Ichkil changed the letters of none of
the 62 words it was given, where the unchecked text model had corrupted four of
eight (D35).

- **End to end, default engine, recorded.** `--demo --mode guide --language ar
--duration 20 --interval 4 --plain --mute --record`, exit 0:

```text
[tashkeel:ichkil] local voweller ready
[hud] أَمَامَكَ جِدَارٌ رَمَادِيٌّ، وَتَحْتَهُ سَطْحُ بُنِّيٌّ مَعَ مُسْتَطِيلٍ أَسْوَدَ فِي الزَّاوِيَةِ الْيُسْرَى.  [guide 0.6s]
[hud] بَابُ بَنَيَّ يُوَاجِهُكَ مُبَاشَرَةً، يَمْتَدُّ مِنَ الْأَرْضِ حَتَّى السَّقْفِ.  [guide 2.6s]
[hud] مُرَبَّعٌ أَحْمَرُ بَسِيطٌ فِي أَسْفَلِ الْيَمِينِ، خَلْفَهُ جِدَارٌ رَمَادِيٌّ.  [guide 2.7s]
```

0.6 s on the first frame is the point: the caption arrived while the session
was still being built, was spoken unvoweled, and nothing waited. The record
holds the voweled text, which is what the voice spoke.

- **Both failure paths stay quiet and keep the caption.** With a model that does
  not exist and no local session, `--tashkeel-engine llm --tashkeel-model
does-not-exist:1` speaks the vision model's text verbatim, exit 0, and logs
  nothing at `info`. A bad engine is a flag error: `--tashkeel-engine catt`
  prints `Unknown --tashkeel-engine "catt". Choose: ichkil, llm.` and exits 2.

- **The web host, in a real browser.** `/api/state` reports
  `tashkeelEngine` and the `tashkeelLocal` block. `{"type":"tashkeelEngine",
"engine":"catt"}` and a payload with no `engine` are both rejected with
  `"engine" must be one of: ichkil, llm.` Choosing the local engine in
  **Settings → Arabic pronunciation** and pressing **Vowel with this** flips the
  model field's label to "Fallback vowelling model", `/api/state` reports
  `ichkil`, and the file stores the row:

```text
settings.db: tashkeelEngine=ichkil
```

Selecting العربية afterwards made `tashkeelLocal.ready` true in about 2 s
without a restart, and the Arabic captions in the record came back voweled.

## Stored-settings pass deltas (2026-12-08)

Requested directly by the user: "Let everything be set from the UI and preserved
in the local sqlite." Plan:
`task-plans/done/features/2026-12-08-1105-persist-settings-in-sqlite.md`.
Decision: D36. Every setting is now changeable from `/settings`, is written to
`~/.privatic/settings.db` through the new `packages/settings`, and is honoured by
the CLI too, under one precedence rule: **typed flag > stored value > env var >
built-in default**.

```sh
pnpm typecheck && pnpm build && pnpm lint && pnpm format:check && pnpm lint:md && pnpm test && pnpm run once -- --demo --plain --mute
```

| #   | Gate                                                             | Result                                                              |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 8/8. core 310, cli 88, history 22, settings 14, web 235 — 669 total |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 8/8, 5/5, clean, clean, 0 issues in 33 files                        |
| 3   | `pnpm run once -- --demo --plain --mute`                         | exit 0, one sentence                                                |
| 4   | CLI precedence, five cases against a seeded store                | see below                                                           |
| 5   | CLI: one bad stored value cannot stop a run                      | three notes, exit 0                                                 |
| 6   | web: commands write rows, a restart reads them back              | see below                                                           |
| 7   | web: `resetSettings` empties the file, not the record            | `rows after reset: 0`, live values back on defaults                 |
| 8   | `ps` sweep after every run                                       | no leftover `dist/main`, `ffmpeg` or `/usr/bin/say`                 |

**CLI precedence.** A store seeded with two rows (`visionModel`,
`language=ar`), `PRIVATIC_SETTINGS_DB` pointing at it:

```text
$ node packages/cli/dist/main.js --demo --once --plain --mute
  note  model qwen3-vl:4b-instruct
  note  language ar
  model   qwen3-vl:4b-instruct @ 127.0.0.1:11434
  speech  Arabic (ar)

$ node packages/cli/dist/main.js --demo --once --plain --mute --model llava:7b
  note  language ar
  model   llava:7b @ 127.0.0.1:11434        # the typed flag won; no model note

$ OLLAMA_MODEL=llava:7b node packages/cli/dist/main.js --demo --once --plain --mute
  note  model qwen3-vl:4b-instruct          # the stored row beat the env

$ PRIVATIC_SETTINGS=0 OLLAMA_MODEL=llava:7b node packages/cli/dist/main.js --demo --once --plain --mute
  model   llava:7b @ 127.0.0.1:11434        # file skipped: env wins, no notes
  speech  English (en)

$ node packages/cli/dist/main.js --settings-clear
  Deleted 2 stored settings from /tmp/pe-ver.db.
```

`PRIVATIC_SETTINGS_DB=off` skips the file the same way and produces zero notes.

**A broken row never stops a start.** Rows `intervalSec=99999`, `mode=nosuchmode`,
`visionModel=""` — the CLI keeps working and explains each one:

```text
  note  the stored intervalSec is not a value this CLI accepts, so it was ignored
  note  the stored visionModel is not a value this CLI accepts, so it was ignored
  note  the stored mode cannot be used here, so it was left alone
```

Exit code 0. The web host is the same contract: rows that fail the store's own
range check are dropped with a `warn` `log` event per key (`settings: the stored
historyLimit is not a valid value, so it was ignored`) and the remaining rows
still apply — observed with `historyLimit=-5` next to good rows that were kept.

**web: commands write, a restart reads.** Against a host started with
`PRIVATIC_SETTINGS_DB=/tmp/pe-verweb.db PRIVATIC_PORT=3179`:

```text
POST /api/command {"type":"interval","intervalSec":7}    -> {"ok":true}
POST /api/command {"type":"model","model":"qwen3-vl:4b-instruct"} -> {"ok":true}
POST /api/command {"type":"language","language":"ar"}    -> {"ok":true}
POST /api/command {"type":"historyLimit","rows":500}     -> {"ok":true}
POST /api/command {"type":"tashkeelModel","model":"command-r7b-arabic"} -> {"ok":true}
POST /api/command {"type":"tashkeel","on":false}         -> {"ok":true}

settings.db: historyLimit=500 intervalSec=7 language=ar tashkeel=0
             tashkeelModel=command-r7b-arabic visionModel=qwen3-vl:4b-instruct
```

After `kill <next-server pid>` and a restart on the same file, `stats.runtime`
came back with the stored values while `state.settings` (the env snapshot the
page is not allowed to read for a live value) stayed at the env defaults:

```text
runtime {"intervalSec":7, "model":"qwen3-vl:4b-instruct",
         "tashkeelModel":"command-r7b-arabic", "tashkeel":false,
         "historyLimit":500, "settingsFile":"/tmp/pe-verweb.db"}
state.settings {"model":"qwen3-vl:2b-instruct", "intervalSec":5, "language":"en"}
```

Every live value the page reads came from the file; `state.settings` stays the
env snapshot, and no component reads it for a runtime value.

**Bad input is still refused at the boundary.** `{"type":"interval","sec":7}` →
`"intervalSec" must be a number between 0.2 and 3600.`;
`{"type":"historyLimit","limit":500}` → `"rows" must be a whole number between 1
and 100000.` (D34 field names: `intervalSec`, `rows`).

**What is never stored**, checked by reading the file after every step above: the
`Authorization` token and the record path (`PRIVATIC_HISTORY_DB`). `--history-clear`
/ the _Clear record_ button delete analysis rows; _Reset settings_ /
`{"type":"resetSettings"}` delete setting rows and nothing else:

```text
POST /api/command {"type":"resetSettings"} -> {"ok":true}
rows after reset: 0
runtime {"intervalSec":5, "model":"qwen3-vl:2b-instruct", "tashkeel":true,
         "tashkeelModel":"qwen3-vl:4b-instruct", "settingsFile":"/tmp/pe-verweb.db"}
```

### Re-running this section

```sh
DB=/tmp/pe-ver.db
node -e 'const {openSettings}=require("./packages/settings/dist/index.js");(async()=>{const o=await openSettings({path:"/tmp/pe-ver.db"});if("failure" in o)throw o.failure;await o.store.set("visionModel","qwen3-vl:4b-instruct");await o.store.set("language","ar");await o.store.close();})()'
PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute
PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute --model llava:7b
OLLAMA_MODEL=llava:7b PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute
PRIVATIC_SETTINGS=0 OLLAMA_MODEL=llava:7b PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --demo --once --plain --mute
PRIVATIC_SETTINGS_DB=$DB node packages/cli/dist/main.js --settings-clear
# the web half: build, start with PRIVATIC_SETTINGS_DB set, POST commands, kill, restart, compare stats.runtime
```

## Web live-settings pass deltas (2026-12-07)

Plan: `task-plans/done/features/2026-12-07-1706-web-camera-switch-feature-parity.md`.
Decision: D34. The web host can switch its own frame source — including to the
real camera — and change mode settings while it runs, from `/settings`.

```sh
pnpm typecheck && pnpm build && pnpm lint && pnpm format:check && pnpm lint:md && pnpm test && pnpm run once -- --demo --plain --mute
```

|     | Gate                                                             | Result                                                     |
| --- | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 6/6. core 248, cli 65, history 22, web 198 — **533 total** |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 6/6, 4/4, clean, clean, 0 issues in 31 files               |
| 3   | `pnpm run once -- --demo --plain --mute`                         | exit 0, one sentence                                       |
| 4   | live host: source switch, model switch, every new command        | see below; three pages 0 console errors                    |
| 5   | `ps` sweep after the run                                         | no leftover `next-server` or `ffmpeg`                      |

- **The new endpoints and pages ship.** `pnpm build` lists `ƒ /api/sources`,
  `○ /settings` and `○ /history`. `GET /api/sources` returns the picker data:

  ```text
  {"sourceKind":"demo","device":"","intervalSec":1,"hazardCheckEvery":0,
   "dedup":true,"recording":true,
   "devices":[{"index":0,"name":"MacBook Pro Camera"},
              {"index":1,"name":"MacBook Pro Desk View Camera"}],
   "devicesError":null,
   "models":["moondream:latest","qwen3-vl:2b-instruct","qwen3-vl:4b-instruct",
             "qwen3-vl:4b","gemma3:1b","deepseek-r1:8b","gpt-oss:20b"],
   "modelsError":null,"recordPath":"/Users/funcy/.privatic/history.db"}
  ```

  `devicesError` and `modelsError` are `null` on success and carry the reason
  when the list is empty, so the page can say why instead of showing nothing.

- **The camera switch works over the wire, and the captions are real.**
  `POST {"type":"source","kind":"webcam","device":"0"}` → `{"ok":true}`;
  `stats.runtime.sourceKind` became `webcam` and `stats.source` `avfoundation:0`,
  and the analysis count kept climbing on the live camera:
  `analyses=165 descriptions=45 stored=476 source=avfoundation:0`. One forced
  `describe` over the real camera returned
  _"A black office chair is in the center of the room, with a red chair to the
  right and a plant to the left, near a window with blinds."_

- **A source that cannot be opened is reported, not swallowed.** Two different
  failures, two different answers:

  ```text
  {"type":"source","kind":"file","device":"/tmp/does-not-exist-xyz"}
    -> 500 {"error":"No such directory: /tmp/does-not-exist-xyz  (--source file
            wants a folder of jpg/png/webp images, e.g. --device ./photos)"}
       and the run stays on the source it was on

  {"type":"source","kind":"webcam","device":"9"}     # index with no device
    -> 200 {"ok":true}, run unchanged (still avfoundation:0), nothing restarted
  ```

  ffmpeg exits 0 on a bad avfoundation index, so the engine proves the source by
  reading a frame before it commits; a folder that does not exist is a file
  source error and goes back as 500.

- **Every live command is validated at the boundary.** `{"type":"interval",`
  `"intervalSec":0}` → `400 {"error":"\"intervalSec\" must be a number between
0.2 and 3600."}`. `hazard {every:3}`, `dedup {on:false}`, `record {on:false}` /
  `{on:true}` and `clearRecord` all returned `{"ok":true}` and moved
  `stats.runtime` (`dedup:false`, `hazardCheckEvery:3`) and `stats.stored`
  (`40` → `null` when recording is switched off, back to `40` when switched on).

- **A model switch un-parks a run that had nothing to say.** This was a real
  bug found by driving the pages: a text-only model parks the engine, and
  switching to a working model left the run silent forever. Same host, live:

  ```text
  model=gemma3:1b, interval=1s   +14s  analyses=186 descriptions=48
                                 +28s  analyses=186 descriptions=48   frozen
  POST {"type":"model","model":"qwen3-vl:2b-instruct"}
                                 +8s   analyses=190 descriptions=49   running
                                 +16s  analyses=194 descriptions=49
  ```

  `gemma3:1b` is not a vision model on this box (`/api/show` reports no
  projector), so the park was correct; the failover was one-way.
  `engine.updateVision()` now clears the park.

- **The Record page shows real times.** It used to print `01:00:00` for every
  row that was never spoken, because `spoken_at` is `0` for a deduped or failed
  frame and the list rendered that as a time of day. `components/labels.ts` now
  owns the rule — `entryTime()` falls back to the capture time, `spokenTime()`
  says `Not spoken` — and the API keeps returning both raw timestamps. Live
  rows read `20:45:09 · 20:45:06 · 20:45:02`, and a row detail shows
  `Spoken  Not spoken`. The stored row behind it is honest:
  `{"id":492,"outcome":"deduped","spokenAt":0,"latencyMs":1744,"hasImage":true}`.

- **Three pages, zero console errors.** `/`, `/settings` and `/history` were
  driven in Chromium: the camera switch was made through the Settings form
  itself (source kind → _Camera_, _Start using it_), the Record page paged and
  filtered, the Details panel still opens. The nav is present on all three, and
  the HUD reads `webcam 0` and the live caption from the camera.

## Arabic speech-correctness pass deltas (2026-12-07)

Requested directly by the user on 2026-12-07: Arabic output should carry the
short vowels and the correct letter shapes so a voice can pronounce it. Plan:
`task-plans/done/fixes/2026-12-07-1429-arabic-speech-correctness.md`.
Design record: D33. Two defects were fixed: an ASCII-only de-dup key that made
every Arabic sentence look identical, and an output layer that folded the vowel
marks away before speech could use them.

| #   | Gate                                                             | Result                                                                                |
| --- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 6/6. core 234 (was 227), cli 65, history 22, web 177 — 498 total                      |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 6/6, 4/4, clean, clean, 0 issues in 30 files                                          |
| 3   | De-dup key, three different Arabic sentences                     | `[false, false, false]` — all three are spoken. Before the fix: `[false, true, true]` |
| 4   | Repeats still suppressed, both languages                         | `rep [false, true, true]` (ar), `[false, true, false]` (en)                           |
| 5   | `--demo --language ar --duration 75 --interval 10 --mute`        | exit 0, 7 analyses, 5 of them different sentences; the HUD showed the tashkeel        |
| 6   | `pnpm run once -- --demo --plain --mute` (English, unchanged)    | `A blue square frame sits on a light background.` exit 0                              |
| 7   | `--doctor --language ar`                                         | `✓ Arabic voice: Majed`                                                               |

**What a record row holds now:** the recent Arabic description rows in
`~/.privatic/history.db` carry their vowel marks — `marks=3/82` on
`الشكل المربع الأزرق في المنتصف، يُظهر شكلًا مربعًا أبيض…` — no tatweel, and the
Arabic comma is kept. The stored sentence is what the voice was given, so
`--history-list --json` is still the verbatim record.

**What the model actually does with the rule:** `qwen3-vl:2b-instruct` vowels
almost nothing — 0–2% of letters on a still scene, in every mode, and the same
at any temperature. Wording is not the lever either: Arabic versus English
instructions and voweled few-shot examples inside the vision prompt all stay at
0–2%, and asking harder ("add a short vowel to every letter") produced a
320-character repetition loop once. `qwen3-vl:4b-instruct` as a vision model
does no better. Asked to vowel a _finished sentence_ as a text request, the same
4b model reaches 74% marks — and that is what the pipeline now does: a second,
guarded text pass voweles the caption word by word and keeps only the words it
did not change (D35). The output layer still only removes what is certainly
wrong: tatweel, and marks with no letter before them.

**Hearing check (the human gate):** macOS voice `Majed`, one sentence three
ways — unvoweled, fully voweled, as the model wrote it. Verdict: the voweled
readings are clearly better; keep the rule. `docs/SPEECH-LANGUAGES.md` section 8
has the two-command version.

### Re-running this section

```sh
node -e 'const {Deduper}=require("./packages/core/dist/pipeline/dedup.js");const d=new Deduper(20000,0);console.log(d.check("هُنَاكَ بَابٌ مَفْتُوحٌ عَلَى يَسَارِكَ",false), d.check("شَخْصٌ يَجْلِسُ أَمَامَ حَاسُوبٍ",false), d.check("لاَ يُوْجَدُ شَيْءٌ",false))'
node -e 'const {normalize}=require("./packages/core/dist/vision/prompts.js");console.log(normalize(" هُـنَاكَ بَابٌ  خَطَأْ ","ar"))'
node packages/cli/dist/main.js --demo --language ar --duration 75 --interval 10 --mute
```

The first prints `false false false`. The second prints `هُنَاكَ بَابٌ خَطَأْ`: the
tatweel is gone, every short vowel that follows a letter is kept, and the
trailing sukun after the final `ء` is kept because a letter precedes it.

## Arabic tashkeel second-pass deltas (2026-12-07)

Design record: D35. The user reported the Arabic still arriving without short
vowels while keeping `qwen3-vl:2b-instruct` as the vision model. Nothing on the
prompt side moves that model, so a second text request adds the vowels and a
fidelity gate keeps it honest. `packages/core/src/vision/tashkeel.ts`,
`OllamaVision.textPass()`, `Engine.markArabic()`, plus the two hosts' switches.

```sh
pnpm typecheck && pnpm build && pnpm lint && pnpm format:check && pnpm lint:md && pnpm test && pnpm run once -- --demo --plain --mute
```

| #   | Gate                                                             | Result                                                     |
| --- | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| 1   | `pnpm test`                                                      | 6/6. core 287, cli 70, history 22, web 221 — **600 total** |
| 2   | `pnpm typecheck` / `build` / `lint` / `format:check` / `lint:md` | 6/6, 4/4, clean, clean, 0 issues                           |
| 3   | `pnpm run once -- --demo --plain --mute` (English, unchanged)    | exit 0, one sentence                                       |
| 4   | Arabic end to end through the built CLI                          | see below: 83% marks, off returns 0 marks                  |
| 5   | `PRIVATIC_TASHKEEL=0` on the same input                          | the vision model's unvoweled text, verbatim                |
| 6   | `ps` sweep after the run                                         | no leftover `dist/main`, `ffmpeg` or `/usr/bin/say`        |
| 7   | Arabic end to end through the built web host, browser DOM        | see below: 8 of 9 captions voweled, 106% marks on average  |

- **The sentence the pipeline emits is voweled.** A composed still scene (a
  warm floor, a grey block — the demo frame has nothing to describe) through
  `--source file --language ar --once --plain --mute`. Pass on:

  ```text
  الكرسيُّ فِي الْمَقْدِمَةِ، إِلَى يَسَارِهِ كُرْسِيٌّ أَحْمَرُ، وَخَلْفَهُ بَابٌ خَشَبِيٌّ.
  ```

  Pass off, same frames:

  ```text
  الكرسي بجانب المكتب، والطاولة في المقدمة، والجدران في الخلفية.
  ```

  Measured over the two runs: 35 marks on 42 letters (83%) against 0 marks on 47
  letters, zero tatweel, the Arabic comma kept, `ة` intact. The vision model is
  not deterministic across runs, so the words differ; the marks do not.

- **A cold voweller still voweles, and the table is reproducible.** Ollama
  unloads a model after its keep-alive, and the request that reloads it is
  slower than the ones after it. On the sentence the CLI writes with
  `--no-tashkeel` (`الكرسي بجانب المكتب، والطاولة في المقدمة، والجدران في الخلفية.`),
  through the production `addTashkeel()`:

  | Pass                           | Time  | Marks   |
  | ------------------------------ | ----- | ------- |
  | off (`--no-tashkeel`)          | —     | 0 / 51  |
  | on, model forced out of memory | 3.1 s | 38 / 51 |
  | on, model warm                 | 3.9 s | 38 / 51 |

  Under the 3 s ceiling the first version used, the cold call was aborted and
  the caption was spoken with 0 marks — the first caption of a session was
  always unvoweled. `packages/core/test/tashkeel.test.ts` locks the budget the
  pass asks for, because a shorter one fails silently.

- **What the model does, measured.** Vision path, marks per letter at
  temperature 0: 0–2% for `qwen3-vl:2b-instruct` in every mode, 0–2% for
  `qwen3-vl:4b-instruct` too, at any temperature, with Arabic or English
  wording, with or without voweled few-shot examples. Text path: the same 4b
  model voweles a finished sentence to 74% marks. The guarded pass lands at
  around 75% average marks in about 0.8 s, and improves all 7 test sentences it
  is given. It asks about a caption word by word, so a caption that already
  carries marks in some words is completed instead of skipped — the reported
  `المَقْدِمَة` caption went from 50% to 67% marks in 1.7 s. What it cannot do is
  supply a doubling the model does not know: the same caption still misses the
  shadda on the `د`.

- **The gate rejects real rewrites.** Unguarded, the 4b model turned `3` into
  `٣٠` and `1.5` into `١٠٥`, wrote `الْمَنْتَعْفِ` for `المنتصف`, replaced `مكتب`
  with `مُوَكَّبٌ`, and sometimes said nothing. Each of those is a word the
  aligned word-by-word comparison drops: the caption's own word is kept, with
  the caption's own punctuation. A missing vowelling model is a 404, caught and
  logged at debug — the analysis still speaks.

### Re-running this section

```sh
mkdir -p /tmp/arprobe && /opt/homebrew/bin/ffmpeg -y -loglevel error -f lavfi -i color=c=0x8a6f4a:size=960x540:duration=1 -vf "drawbox=x=120:y=140:w=260:h=200:color=0x5a2b12:t=fill,drawbox=x=620:y=250:w=110:h=110:color=0xc8c8c8:t=fill" -frames:v 1 /tmp/arprobe/f001.jpg
node packages/cli/dist/main.js --source file --device /tmp/arprobe --language ar --once --plain --mute
PRIVATIC_TASHKEEL=0 node packages/cli/dist/main.js --source file --device /tmp/arprobe --language ar --once --plain --mute
```

The first prints a voweled sentence; the second prints the vision model's text
without marks. The scene matters: a plain `testsrc` pattern has nothing to
describe, so `guide` answers `لا شيء` and no vowelling is attempted. The
vision model is not deterministic, so expect the words to differ between runs;
the sentence must still describe the scene.

### The same proof through the web host

The web host needs the same two conditions the CLI does: a rebuilt bundle, and
the language set to العربية — the pass is a no-op in every other language. With
`pnpm build` run before `pnpm --filter @web3web4/privatic-web start`, one
subscribed tab, and the source switched to the probe folder through
`POST /api/command`, nine Arabic captions arrived over 40 s:

| #   | ms   | marks | caption (first words)                                    |
| --- | ---- | ----- | -------------------------------------------------------- |
| 1   | 635  | 0     | English — the language switch landed after this analysis |
| 2   | 3432 | 118%  | الكُرَةَ فِي                                                 |
| 3   | 1738 | 111%  | الدائرةُ السوداءُ                                          |
| 4   | 1224 | 108%  | الكُرَةُ فِي                                                 |
| 5   | 1751 | 104%  | الدائرةُ السوداءُ                                          |
| 6   | 2153 | 106%  | الدائرةُ السوداءُ                                          |
| 7   | 1359 | 107%  | الكرسيُ فِي                                                |
| 8   | 264  | 0%    | الدائرة السوداء (gate rejected the pass)                 |
| 9   | 1246 | 108%  | الكرسيُ فِي                                                |

Eight of nine are fully voweled; the average is 106 marks per 100 letters
(above 100% because a shadda carries a short vowel on the same letter), with no
tatweel and no hamza or taa marbuta substitution anywhere. Caption 8 is the
gate working: 264 ms, no second pass, the vision model's text kept. The browser
renders the marks — the caption paragraph contains them, so nothing between the
event and the DOM strips them.

## Analysis-record pass deltas (2026-12-07)

The record (`packages/history`, `--record`, `PRIVATIC_RECORD=1`, the HUD
**Recorded** panel and `/history`) stores every analysed frame — the image, the
exact prompt that was sent, the text that came back — in a local SQLite file, so
early outputs can be inspected later. What was re-run for it on 2026-12-07; the
sections below keep their earlier captures.

- **Quality gates, all green:**

  ```text
  pnpm typecheck     # 6 successful, 6 total
  pnpm build         # 4 successful, 4 total
  pnpm lint          # no output, exit 0
  pnpm format:check  # "All matched files use Prettier code style!"
  pnpm lint:md       # "30 files, 0 issues"
  pnpm test          # 498 tests: core 234 · cli 65 · history 22 · web 177
  ```

- **Tests: 400 → 498.** The SQLite store (22), the CLI wiring (10 — the CLI
  total goes 46 → 65 with the new `history.test.ts`), the web store bridge,
  routes and URL builder (30), and the engine's `analysis` event (7).

- **Nothing changes when recording stays off.** `--demo --once --plain --mute`
  still exits 0 with the same sentence, `stats.stored` is `null`, and the three
  `/api/history*` routes answer 404 (checked below). `packages/history` is
  loaded lazily, so a machine that never sets `--record` never opens `node:sqlite`.

### 1. The CLI: record, list, clear

```text
$ node packages/cli/dist/main.js --demo --duration 12 --interval 1 \
    --plain --mute --record --history-db /tmp/cli-rec.db
11:49:34.658 [hud] A person is standing upright, with a circular head and a
         rectangular body, positioned in the center of the frame on a flat
         surface.  [guide 1.7s]
11:49:37.608 [hud] --duration 12s reached

  stopped — 4 analyses, 3 descriptions, 2 nothing-to-report, 5 stored   # exit 0

$ node packages/cli/dist/main.js --history-list 5 --history-db /tmp/cli-rec.db
Stored analyses — 5 in /tmp/cli-rec.db
      5  12/7/2026, 12:49:35  hazard    1.5s nothing to report  None
      4  12/7/2026, 12:49:32  guide     1.7s  A person is standing upright, with a circular head …
      3  12/7/2026, 12:49:28  guide     1.6s  A red rectangular object is on the floor, positioned …
      2  12/7/2026, 12:49:28  hazard    1.5s nothing to report  None
      1  12/7/2026, 12:49:25  guide     2.9s  A dark rectangular object is on the floor to the left …

$ node packages/cli/dist/main.js --history-clear --history-db /tmp/cli-rec.db
Deleted 5 stored records from /tmp/cli-rec.db.

$ node packages/cli/dist/main.js --history-list 5 --history-db /tmp/cli-rec.db
History /tmp/cli-rec.db is empty.
```

The exit code is 0 in every case, including the empty and cleared cases:
listing is a read, not a request. `--history-db <path>` also turns recording on,
so `--history-db /tmp/x.db` alone is enough to start a run that records there.

**The cap is enforced by the store, not by the caller.** `--history-limit 2`
trims inside the same run that overflows it — 4 analyses, 5 rows written, 2 left:

```text
$ node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute \
    --record --history-db /tmp/cap.db --history-limit 2
  stopped — 4 analyses, 3 descriptions, 2 nothing-to-report, 2 stored
$ sqlite3 /tmp/cap.db 'select count(*) from records'
2
$ node packages/cli/dist/main.js --history-list 10 --history-db /tmp/cap.db
Stored analyses — 2 in /tmp/cap.db
      5  12/7/2026, 13:04:56  hazard    1.5s nothing to report  None
      4  12/7/2026, 13:04:54  guide     1.6s  A person is standing upright, with their head and …
```

The surviving ids are 4 and 5, so the newest rows are the ones kept.

**A broken path is a warning, never a failed run** — the assistive loop matters
more than the inspection record:

```text
$ node packages/cli/dist/main.js --history-list --history-db /dev/null/nope.db
History: could not create /dev/null: EEXIST: file already exists, mkdir '/dev/null'
```

### 2. What a row actually holds

Schema, from the live file (`sqlite3 web.db '.schema records'`):

```text
CREATE TABLE records (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  captured_at   INTEGER NOT NULL,
  spoken_at     INTEGER NOT NULL,
  source        TEXT    NOT NULL,
  mode          TEXT    NOT NULL,
  question      TEXT    NOT NULL,
  model         TEXT    NOT NULL,
  language      TEXT    NOT NULL,
  system_prompt TEXT    NOT NULL,
  prompt        TEXT    NOT NULL,
  outcome       TEXT    NOT NULL,
  text          TEXT    NOT NULL,
  error         TEXT    NOT NULL,
  latency_ms    INTEGER NOT NULL,
  image         BLOB,
  display       BLOB
)
```

Two blobs per row on purpose: `image` is the frame the model saw, byte for byte,
and `display` is the same picture re-encoded as WebP at the width the browser
shows. `image` alone would either push the file up or make the picture in the UI
a lie. Sizes from the live database: original 3505 bytes, display copy 1260
(most rows are ~1.3 KB against the source `--width`, so a full 2000-row record is
a few tens of MB, not GB).

### 3. The web API, against a server that records

Started with `PRIVATIC_RECORD=1 PRIVATIC_HISTORY_DB=/tmp/histcheck/web.db
PRIVATIC_SOURCE=demo`, driven by `POST /api/command {"type":"run","run":true}`
(the web engine does not auto-start; section 10).

```text
$ curl -s 'localhost:3100/api/history?limit=1'
{"entries":[{"id":94,"capturedAt":1796644434832,"spokenAt":0,
"source":"demo:synthetic/person-left","mode":"guide",
"question":"What is directly in front of me?","model":"qwen3-vl:2b-instruct",
"language":"ar","outcome":"deduped",
"text":"شخص واحد يقف في المنتصف، امامه سطح رمادي.","error":"","latencyMs":163,
"hasImage":true}],"total":94,"path":"/tmp/histcheck/web.db","next":94}
```

The list DTO never carries the prompts — `system` and `prompt` only appear on the
detail route, which is what the panel fetches when a row is opened:

```text
$ curl -s localhost:3100/api/history/92 | python3 -c "…print every field…"
{'id': 92, 'capturedAt': 1796643624882, 'spokenAt': 0,
 'source': 'demo:synthetic/person-left', 'mode': 'guide',
 'question': 'What is directly in front of me?', 'model': 'qwen3-vl:2b-instruct',
 'language': 'ar', 'outcome': 'deduped',
 'text': 'شخص في المنتصف، يقف علي الارض، ويدل علي موضعه.', 'error': '',
 'latencyMs': 194, 'hasImage': True,
 'system': 'You are a real-time vision assistant for a blind person. You see one c…',
 'prompt': 'صف المشهد في جملة قصيرة: الأشياء الرئيسية وأين توجد حول الشخص.'}
```

That `prompt` is the point of the whole feature: it is the **verbatim Arabic
string** that went to the model, not a mode name a later reader has to re-resolve
through the current prompt table. Change a translation next month and the record
still shows what the model was actually told on this day.

```text
$ curl -sI localhost:3100/api/history/92/image | grep -Ei 'HTTP/|content-type|cache'
HTTP/1.1 200 OK
cache-control: private, max-age=31536000, immutable
content-type: image/webp
$ curl -s localhost:3100/api/history/92/image -o /tmp/img.webp && file /tmp/img.webp
/tmp/img.webp: RIFF (little-endian) data, Web/P image, VP8 encoding, 640x480
```

The picture the browser shows is the picture that was analysed: 640x480 is this
run's `--width`, and `immutable` is safe because an id never changes contents.

Paging is cursor-based on the id, newest first, and `total` counts the whole
filter rather than the page:

```text
$ curl -s 'localhost:3100/api/history?limit=2'
ids [94, 93]  total 94  next 93
$ curl -s 'localhost:3100/api/history?limit=2&before=93'
ids [92, 91]  total 94  next 91
$ curl -s 'localhost:3100/api/history?mode=guide&outcome=description&limit=3'
[(93,'guide','description'), (91,'guide','description'), (87,'guide','description')]  total 89
```

The demo scene only ever uses `guide`, and never errors, which is why
`?mode=hazard` and `?outcome=error` return empty pages with `total: 0` here —
correct behaviour, and the filter logic is covered by `history-routes.test.ts`
against a seeded store.

Bad input is rejected at the boundary with an explanation, not a stack trace:

```text
/api/history/99999     404 {"error":"No stored analysis with id 99999."}
/api/history/abc       400 {"error":"\"id\" must be a positive number."}
?limit=9000            400 {"error":"\"limit\" must be 1-500, \"before\" a positive
                               id, \"mode\" one of the assist modes, \"outcome\" one of:
                               description, no-result, empty, deduped, error."}
```

### 4. Recording off is the default, and provably inert

Second server on :3101, same build, without `PRIVATIC_RECORD`:

```text
$ curl -s -o /dev/null -w '%{http_code}' localhost:3101/api/history
404
$ curl -s localhost:3101/api/history
{"error":"Nothing is being recorded. Start the server with PRIVATIC_RECORD=1 to
 keep a record at /Users/funcy/.privatic/history.db."}
$ curl -s -o /dev/null -w '%{http_code}' localhost:3101/api/history/1/image
204
$ curl -s localhost:3101/api/state | jq .stats.stored
null
$ curl -s -o /dev/null -w '%{http_code}' localhost:3101/history
200
```

The 404 body names the variable to set and the path it would use, so the
explanation is the feature documentation. `/history` still renders (with an
empty-state message) instead of failing: the page is static, and it learns the
truth from the API. `stats.stored` being `null` is what hides the HUD panel — a
user who never turned recording on never sees the word "record".

### 5. The UI

Checked in Chromium against the recording server. The HUD **Recorded** panel
(live last frame plus the newest rows, inside `<details>`) refreshes when
`stats.stored` moves, and clicking a row shows its stored prompts, source, model,
language, outcome and timings. `/history` renders the full browser with the
mode/outcome filters and "Older" paging; the page title is `Record -
PrivaticEye`. 0 console errors on both pages.

### 6. Privacy, restated where it is enforced

The record contains camera images of whatever is in front of the user. That is
the whole point of it and the whole risk of it, so:

- it is **off until asked for** — `--record` / `PRIVATIC_RECORD=1` /
  `--history-db`;
- the file lives in the user's home (`~/.privatic/history.db`), outside any
  repository, and is never uploaded anywhere — the record has no network path;
- it is **capped** (default 2000 rows) so it cannot grow without bound;
- `--history-clear` deletes every row and keeps the file.

### 7. Re-running this section

```bash
pnpm build
# CLI: record, then read it back
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute \
  --record --history-db /tmp/cli-rec.db
node packages/cli/dist/main.js --history-list 20 --history-db /tmp/cli-rec.db
node packages/cli/dist/main.js --history-clear --history-db /tmp/cli-rec.db

# Web: one server with the record on, one without
PRIVATIC_RECORD=1 PRIVATIC_HISTORY_DB=/tmp/histcheck/web.db PRIVATIC_SOURCE=demo \
  PRIVATIC_SPEAK=0 PORT=3100 pnpm --filter @web3web4/privatic-web start &
PRIVATIC_SOURCE=demo PRIVATIC_SPEAK=0 PORT=3101 \
  pnpm --filter @web3web4/privatic-web start &
curl -X POST localhost:3100/api/command -H 'content-type: application/json' \
  -d '{"type":"run","run":true}'          # then wait ~15 s for rows
curl -s 'localhost:3100/api/history?limit=5'
curl -s localhost:3100/api/history/<id>
curl -sI localhost:3100/api/history/<id>/image
curl -s localhost:3101/api/history       # 404 + the explanation
```

`node:sqlite` prints `ExperimentalWarning: SQLite is an experimental feature`
once per process on Node 22. It is expected and is not routed to the HUD or the
speech queue; `sqlite3 <file> 'select count(*) from records'` is the out-of-band
cross-check.

## Spoken-language pass deltas (2026-12-06)

The spoken-language feature (`--language`, `PRIVATIC_LANGUAGE`, the web
**Spoken language** select) changed prompts, speech and both hosts. What was
re-run for it on 2026-12-06; older sections keep their 2026-11-26/27 captures.

- **Quality gates, all green:**

  ```text
  pnpm typecheck     # 4 successful, 4 total
  pnpm build         # 3 successful, 3 total
  pnpm lint          # no output, exit 0
  pnpm format:check  # "All matched files use Prettier code style!"
  pnpm lint:md       # "27 files, 0 issues"
  pnpm test          # 400 tests: core 223 · cli 46 · web 131
  ```

- **Tests: 294 → 400.** The translated prompt table, `audio/languages.ts`, the
  engine's `setLanguage()`, the CLI flag, and the web picker each brought their
  own cases.

- **English output is unchanged.** `--demo --once --plain --mute` still exits 0
  with the same English sentence shape as section 4; the `en` prompt text is
  byte-identical to the pre-feature table (`packages/core/test/prompts.test.ts`).

- **The language actually reaches the model** (same demo scene, `--plain --mute`,
  one run per language):

  ```text
  de: Ein dunkler rechteckiger Gegenstand auf einer braunen Oberfläche, die oben auf einem hellgrauen Hintergrund liegt.
  ar: الشاشه تظهر علي اليمين، والشكل في المنتصف، والشكل في الاعلي.
  tr: Beyaz zeminde gri bir çizgi ve altta koyu renkli bir dikdörtgen var.
  ```

- **Voice discovery is real.** `--language list` on this machine lists the four
  languages with the macOS voices chosen for them (`Albert`, `Anna`, `Majed`,
  `Yelda`) and marks `en` `default here`; `--doctor --language ar` prints
  `✓ Arabic voice: Majed`. A banner line `voice   none` means speech is off
  (`--mute` / `--speak off`), not a missing voice — with speech on the same run
  prints `voice   macOS say · Yelda`.

- **Web runtime contract.** `GET /api/state` returns `language:"en"` plus the
  four options; `POST /api/command {"type":"language","language":"de"}` returns
  `{"ok":true}`, pushes `data: {"type":"language","language":"de"}` on
  `/api/events`, and flips `language` to `"de"` while `settings.language` stays
  `"en"` (it is the startup value). A bad code is rejected at the boundary:
  `400 {"error":"\"language\" must be one of: en, de, ar, tr."}`. Process table
  verified clean after the run.

- **Not re-run in this pass** (unchanged by the feature, still the 2026-11-26/27
  captures): live webcam (§5), the error-path table (§7), archive/replay (§9) and
  the full matrix recipe (§11). `docs/SPEECH-LANGUAGES.md` documents what to
  install per OS; its Windows and Linux steps have not been run on hardware.

## Standards-pass deltas (2026-11-27)

The org engineering standards were adopted in full (D29). What differs from the
2026-11-26 baselines:

- **New quality gates, all green** (observed 2026-11-27):

  ```text
  pnpm lint          # root eslint flat config -> no output, exit 0
  pnpm format:check  # prettier --check .      -> "All matched files use Prettier code style!"
  pnpm lint:md       # markdownlint-cli2 .     -> "18 files, 0 issues"
  actionlint         # .github/workflows/ci.yml, standards.yml -> exit 0
  ```

- **Tests: 292 → 294.** The CLI grew two Zod cases (`config.test.ts` 38 → 40:
  env values parsed through the Zod schema, `.catch()` fallbacks keep bad env
  from killing startup). Core and web counts are unchanged.

- **`pnpm test` is still "4 successful, 4 total"** — turbo now also runs the
  root-level tasks; nothing was removed.
- The whole repo was reformatted with Prettier and the web app moved to
  Tailwind utilities. Both are style-only: no behaviour test changed, which is
  why every older section still applies verbatim.

## Monorepo-pass deltas (2026-11-26)

The engine moved to `packages/core` unchanged in behaviour. Everything that
differs from the pre-split baselines is intentional:

- **Commands are `pnpm`, not `npm`,** and the CLI entry point is
  `packages/cli/dist/main.js` (was `dist/index.js`). Every `npm run ...` /
  `node dist/index.js ...` in the older sections was re-run and replaced.

- **`--help` is byte-identical to the pre-split capture except for the word
  `pnpm`** in the USAGE block — the `FLAGS` table that generates it was not
  touched.

- **`--doctor` prints `Run: pnpm start`** instead of `Run: npm start`, and it is
  now rendered by the CLI from `checkEnvironment()`, which _returns_ a
  `HealthReport` instead of printing (D20). The web HUD renders the same report
  (section 10).

- **`pnpm run <script> -- --flags` used to fail with exit 2.** pnpm injects a
  literal `--`, which the parser reported as `Unknown option "--"`. Fixed at the
  parser root; covered by the `argv separator` tests in
  `packages/cli/test/config.test.ts` and by section 3.

Eleven bugs were found across the review passes, all with regression tests. Six
came out of the monorepo pass: `normalize()` stripped quotes before trimming,
`nearKey()` dropped 1-2 character number words, `loadSpeechSettings()` accepted a
JSON array, `describe` silently ignored an invalid one-shot `mode`, pnpm's `--`
separator, and a one-shot web `describe` changing the _standing_ mode (D26). The
four suspects that pass left open are now fixed too — a dead vision model was
re-pinged on every tick, a failed `describeNow()` opened a backoff window that
swallowed the next scheduled description, a timeout could be reported before the
request had expired, and the per-request deadline could be overrun by a whole
extra timeout — and fixing the second of those exposed a defect in the fix
itself (the "this model cannot see" park was never cleared by a later success).
`DESIGN-DECISIONS.md` D27 has the details.

The same pass removed the network-camera sources: `--source` is now
`webcam | file | demo` only, which deleted `rtspSource.ts`, `snapshotSource.ts`
and `credentials.ts` (and their 12 tests). Anything this document used to say
about V720 cameras, RTSP, HTTP snapshot URLs or camera credentials no longer
applies.

## 1. Build, typecheck, tests

```text
pnpm typecheck      # turbo: 10 tasks -> "10 successful, 10 total", exit 0
pnpm build          # turbo: 6 tasks  -> "6 successful, 6 total", exit 0
pnpm test           # turbo: 10 tasks -> 880 tests, exit 0
pnpm lint           # eslint over the workspace -> clean, exit 0
pnpm format:check   # prettier --check .        -> "All matched files use Prettier code style!"
pnpm lint:md        # markdownlint-cli2         -> "42 files, 0 issues"
```

Observed test roll-up (captured with
`pnpm exec vitest run --reporter=json --outputFile=…` per package, because turbo
hides the per-file lines) — the run of 2026-12-10:

```text
@web3web4/privatic-core:test   engine.test.ts 66  prompts.test.ts 59
                       languages.test.ts 58  ollama.test.ts 44  health.test.ts 34
                       tashkeel.test.ts 25  dedup.test.ts 17
                       tashkeelEngine.test.ts 13  jpegParser.test.ts 9
                       logger.test.ts 5  speech.test.ts 4
                       Test Files 11 passed (11)  Tests 334 passed (334)

privaticai:test                config.test.ts 72  remote.test.ts 29
                       settings.test.ts 15  terminal-keys.test.ts 13
                       history.test.ts 10  keyboard.test.ts 10  hud.test.ts 9
                       cue.test.ts 8
                       Test Files 8 passed (8)    Tests 166 passed (166)

@web3web4/privatic-remote:test controller.test.ts 25  profiles.test.ts 20
                       codes.test.ts 8
                       Test Files 3 passed (3)     Tests 53 passed (53)

@web3web4/privatic-history:test recorder.test.ts 17 forwarder.test.ts 5
                       Test Files 2 passed (2)     Tests 22 passed (22)

@web3web4/privatic-settings:test store.test.ts 14
                       Test Files 1 passed (1)     Tests 14 passed (14)

@web3web4/privatic-web:test    config.test.ts 40  session.test.ts 42
                       http.test.ts 35  speech.test.ts 33  remote.test.ts 28
                       shell.test.ts 25  health.test.ts 19  connection.test.ts 16
                       history-routes.test.ts 14  history-api.test.ts 11
                       labels.test.ts 11  stored-settings.test.ts 11
                       shutdown.test.ts 3  sources-route.test.ts 3
                       Test Files 14 passed (14)   Tests 291 passed (291)
```

Roll-up: **880 tests** — core 334 · cli 166 · web 291 · remote 53 · history 22 ·
settings 14.

These files cover the behaviour the unit tests cannot be replaced by: the
network-camera removal deleted `credentials.test.ts` and three source-credential
cases from the CLI and web config suites, and the engine/vision fixes added
regression tests to `engine.test.ts` and `ollama.test.ts`:

```text
engine.test.ts   "stops polling a model that cannot see images, and still
                  answers a key-press"            (bug: ping storm every tick)
                 "does not double-fail on a schedule, but a key-press still
                  gets answered"                  (bug: backoff swallowed a tick)
                 + the recovery case that clears the park after a successful
                   key-press                       (bug in the first fix)
ollama.test.ts   "aborts on the deadline and reports the time it really waited"
                 "stops retrying instead of overrunning the deadline"
                 ping() now needs a 2xx            (a 500 is not "ok")
```

`ollama.test.ts` deliberately uses real timers, so it costs ~3.2 s of wall clock;
that is the price of testing an actual deadline. It is not a hang:

```text
Test Files  1 passed (1)
     Tests  42 passed (42)
  Duration  3.19s (transform 29ms, setup 0ms, import 46ms, tests 3.09s)
```

`pnpm build` prints the web route table, which is the cheapest proof that the app
router and the server-only modules are wired:

```text
Route (app)
┌ ○ /
├ ○ /_not-found
├ ƒ /api/command
├ ƒ /api/events
├ ƒ /api/frame.jpg
├ ƒ /api/health
├ ƒ /api/history
├ ƒ /api/history/[id]
├ ƒ /api/history/[id]/image
├ ƒ /api/sources
├ ƒ /api/state
├ ○ /diagnostics
├ ○ /icon.svg
├ ○ /modes
├ ○ /record
├ ○ /ring
├ ○ /setup
└ ○ /voice
```

The build prints no warnings. `apps/web/src/instrumentation.ts` loads
`./server/shutdown` with a dynamic `import()` after its Node-runtime guard, and
`apps/web/next.config.ts` lists `@web3web4/privatic-core`,
`@web3web4/privatic-history`, `sharp`, `ichkil` and `onnxruntime-node` in
`serverExternalPackages`, so the Edge compile of the hook never reaches the
engine and the optional Arabic voweller is required from disk instead of
bundled. The graceful shutdown hook itself is shown in section 10g.

`pnpm web` (the dev server) is held to the same standard. After a clean `.next`,
with a tab open and nothing edited:

```sh
L=apps/web/.next/dev/logs/next-development.log
a=$(grep -c 'Compiled in' "$L"); sleep 15; b=$(grep -c 'Compiled in' "$L")
echo $((b - a))   # 0
grep -c 'Edge Runtime' <the terminal output of pnpm web>   # 0
```

A dev server that loops prints `Compiled in` several times a second and the page
reloads on each one; `grep -c 'Download the React DevTools' "$L"` counts those
document loads.

## 2. `--doctor` (environment self-check)

```text
node packages/cli/dist/main.js --doctor
```

```text
  ✓ ffmpeg 9.0.2 (/opt/homebrew/bin/ffmpeg)
  ✓ capture format for this OS: avfoundation
  ✓ capture devices: [0] MacBook Pro Camera, [1] MacBook Pro Desk View Camera
  ✓ Ollama reachable at http://127.0.0.1:11434
  ✓ model qwen3-vl:2b-instruct is present and supports images
  ✓ text-to-speech: say (184 voices; default "Albert")

  All checks passed.  Run: pnpm start
```

Exit code 0. With a dead Ollama the same command reports
`✗ Ollama not reachable at http://127.0.0.1:14999: connect ECONNREFUSED ... (ECONNREFUSED)`
plus `1 problem(s). See hints above.` and exits **1**. (The unwrapped
`ECONNREFUSED` comes from `packages/core/src/errors.ts` `explainError()`;
undici's raw message is just `fetch failed`.)

`--list-devices` (alias `--devices`) prints exactly
`[0] MacBook Pro Camera` / `[1] MacBook Pro Desk View Camera`, exit 0.

## 3. CLI invocation styles

All three must work; the second one is a regression test for the pnpm separator
bug:

```text
node packages/cli/dist/main.js --demo --once --plain --mute    # exit 0
pnpm run once -- --plain --mute                                # exit 0
pnpm once --plain --mute                                       # exit 0
```

Observed (demo source for the first, real webcam for the second, because the
`once` script has no `--demo`):

```text
  PrivaticEye  private assistive vision
  source  demo:synthetic
  model   qwen3-vl:2b-instruct @ http://127.0.0.1:11434
  voice   none
  mode    guide — keys: g r f p s h a switch · tab next · m mute · space analyse now · q quit

12:10:16.166 [demo-src] rendering 5 synthetic scenes every 4s
12:10:20.578 [hud] A dark rectangular object is on the brown floor, and a gray bar is above it, both to the left of the person.  [guide 4.4s]

  stopped — 1 analyses, 1 descriptions
```

```text
packages/cli once:   source  avfoundation:0
packages/cli once: 12:10:24.769 [hud] A black pull-up bar mounted on a white wall, with a wooden door frame visible to the right.  [guide 1.8s]
packages/cli once:   stopped — 1 analyses, 1 descriptions
```

`pnpm exec privatic ...` does **not** work from the repo root (the bin is not
linked there) — use the compiled path or a package script.

## 4. Assist modes (`--demo --once --plain --mute --mode <m>`)

Re-run 2026-11-26, one process per mode; all seven exit **0** (D7: a legitimate
silence is a success):

| Mode                  | Result                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| guide                 | `A dark rectangular object is on the brown floor, and a gray bar is above it, both in front of the person.  [guide 0.3s]` |
| read                  | `nothing to report (read)  [read 0.1s]` — first demo scene has no text; correct silence, counted as `1 nothing-to-report` |
| find                  | `...of you, at 7 o'clock  [find 0.1s]`                                                                                    |
| person                | `nothing to report (person)  [person 0.1s]` — correct silence                                                             |
| social                | `nothing to report (social)  [social 0.1s]` — demo scene has no people; correct silence                                   |
| hazard                | `nothing to report (hazard)  [hazard 0.2s]` — correct silence                                                             |
| ask (no `--question`) | `A dark square is on the brown surface, below the grey bar.  [ask 0.2s]` — falls back to a general description            |

`guide` is the only mode that always speaks. Wording shifts run to run (the model
is not deterministic); the exit code and the speaks/silent decision are what is
checked. `ask` with a real question answers it:

```text
--mode ask --question "What colour is the box?"
  Brown  [ask 0.1s]
```

`social`/`ask` on a person cannot be shown by the demo scenes; they were verified
against a saved frame of a person seated in a chair (`--source file --device
DIR`) during the earlier pass, and those prompts have not changed since:
`One person is sitting in a chair, looking to the right with a thoughtful
expression.  [social 1.9s]` / `The person is sitting in a chair and looking to
the right.  [ask 1.8s]`. A question the synthetic image cannot answer produces
`nothing to report (ask)` — the model refused to guess and the app stayed silent
(D16).

## 5. Live internal webcam

```text
node packages/cli/dist/main.js --source webcam --duration 22 --interval 4 --plain --mute
```

```text
  source  avfoundation:0
  model   qwen3-vl:2b-instruct @ http://127.0.0.1:11434
  voice   none
  mode    guide — keys: g r f p s h a switch · tab next · m mute · space analyse now · q quit

15:05:05.020 [hud] opening camera…
15:05:08.053 [hud] A pink garment hangs on a black rack against a white wall, positioned at the right side of the room.  [guide 1.8s]
15:05:13.625 [hud] A pink garment hangs on a black rack against a white wall, with the ceiling visible above.  [guide 1.7s]
15:05:21.640 [hud] The person is standing in a room with a white wall, a black rack with a pink garment, and a light source on the ceiling.  [guide 1.8s]
15:05:28.284 [hud] --duration 22s reached

  stopped — 6 analyses, 3 descriptions, 3 nothing-to-report
```

Exit 0; process table verified clean afterwards (no orphaned ffmpeg holding the
camera). This run also shows fuzzy dedup in the wild (D6): near repeats were
suppressed while a description adding new information passed. Capture used the
probed mode (`-framerate 30 -pixel_format uyvy422 -i 0:none`, D9); `-video_size`
is sent only because the probe proved the camera supports it.

## 6. De-duplication and silence accounting

```text
node packages/cli/dist/main.js --demo --duration 8 --interval 1 --plain --mute
```

```text
12:10:24.883 [demo-src] rendering 5 synthetic scenes every 1s
12:10:25.182 [hud] A dark rectangular object is on the brown floor, and a gray bar is above it, both in front of the person.  [guide 0.3s]
12:10:29.254 [hud] A tall brown rectangle is centered in front of you, on a gray floor, with a light gray background.  [guide 1.7s]
12:10:32.913 [hud] --duration 8s reached

  stopped — 5 analyses, 2 descriptions, 2 nothing-to-report
```

The 5 demo scenes cycle; a longer run produced 6 analyses and 4 distinct
descriptions (brown floor + gray bar, red rectangle, tall brown rectangle, blue
rectangle with white bars). Repeating identical output across cycles would mean
dedup is broken; distinct scenes collapsing into one another would mean it is too
aggressive. Analysis counts vary run to run because how many frames arrive
depends on model latency; what is stable is that every description that appears
names a _different_ scene. Unit-tested separately: `A door.` suppresses
`A door, on the left, open.` (fuzzy) but `at 2 o'clock` does not suppress
`at 3 o'clock` (digits preserved).

## 7. Error paths (each one self-explains)

| Scenario                                         | Observed                                                                                                                                                                                                                                                | Exit |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| dead Ollama (valid URL, refused)                 | `frame 1: Ollama not reachable at http://127.0.0.1:14999: connect ECONNREFUSED 127.0.0.1:14999 (ECONNREFUSED)`                                                                                                                                          | 1    |
| `--source webcam --device nope-xyz`              | `ffmpeg exited early (code 251): Error opening input files: Input/output error` after ~0.3 s (ffmpeg's own `Video device not found` is logged above it, redacted) — proves the bounded first-frame wait in `spawnOnce()` does not swallow real failures | 1    |
| `--interval 0`                                   | `--interval must be a number between 0.2 and 3600 (got "0").`                                                                                                                                                                                           | 2    |
| `--question --demo` (flag where a value belongs) | `--question needs a value (found option "--demo" instead).`                                                                                                                                                                                             | 2    |
| unknown flag `--nope`                            | `Unknown option "--nope". Run: pnpm start -- --help` followed by the generated help                                                                                                                                                                     | 2    |
| model not pulled                                 | `frame 1: Ollama 404: {"error":"model 'does-not-exist:1b' not found"}` (reported once, then 30 s back-off)                                                                                                                                              | 1    |
| text-only model (`gemma3:1b`)                    | `Model "gemma3:1b" cannot read images.` + `Fix: ollama pull qwen3-vl:2b-instruct`                                                                                                                                                                       | 1    |
| `--source file` with no `--device`               | `--source file needs a folder of images: --device ./photos   (see --help)`                                                                                                                                                                              | 2    |
| `--source file --device` missing dir             | `No such directory: /tmp/nope  (--source file wants a folder of jpg/png/webp images, e.g. --device ./photos)`                                                                                                                                           | 1    |
| `--source file --device FOLDER` of 3 jpgs        | replays the folder, analyses                                                                                                                                                                                                                            | 0    |
| `--help`                                         | documents every implemented flag (verified as a set difference against `config.ts`)                                                                                                                                                                     | 0    |

Every row except the model rows was re-run literally on 2026-11-26 with the exit
codes recorded, including the two `--source file` rows (the folder replay is also
section 9). The two model rows were established in the earlier pass and are
covered by `packages/core/test/ollama.test.ts` and `test/engine.test.ts`.

## 8. Speech behaviour (CLI)

- `--mute` / `m`: analyses run, nothing is spoken.
- Hazard (`priority: high`) clears the queue and interrupts the in-flight
  `/usr/bin/say` child via SIGTERM, escalating to SIGKILL after 150 ms (D10).
  Never `killall` — that would silence VoiceOver too.
- Queue length >= 2 drops new normal-priority sentences rather than speaking the
  past (D1).
- Verified manually during a live run: two queued sentences, then a hazard
  cut-through; only the hazard was audible.

## 9. Archive and replay (the two "camera-less" sources)

`--save-frames` and `--source file` are the only ways to test the pipeline with
stored pictures, so they are verified end to end rather than only in unit tests.

```text
$ mkdir -p /tmp/savefr && node packages/cli/dist/main.js --demo --duration 3 \
    --interval 1 --save-frames /tmp/savefr --plain --mute
14:48:24.021 [hud] A dark rectangular object is on the brown floor, and a grey bar is above it, both to the left of the person.  [guide 0.3s]
14:48:26.762 [hud] --duration 3s reached

  stopped — 2 analyses, 1 descriptions, 1 nothing-to-report      # exit 0

$ ls /tmp/savefr
frame-00001-2026-11-26T14-48-23-749Z.jpg
frame-00002-2026-11-26T14-48-24-815Z.jpg
$ file /tmp/savefr/*
frame-00001-2026-11-26T14-48-23-749Z.jpg: PNG image data, 640 x 480, 8-bit/color RGB, non-interlaced
frame-00002-2026-11-26T14-48-24-815Z.jpg: PNG image data, 640 x 480, 8-bit/color RGB, non-interlaced
```

The `.jpg` name with PNG contents is not a bug: the archiver writes the frame's
bytes verbatim, and the synthetic `demo` source draws PNGs. A webcam frame
landing in the same folder is a real JPEG — `FileFrameSource` accepts jpg, png
and webp by magic number, not by extension.

Replaying a folder proves the read side. This folder holds three flat-colour PNGs
(640×480 `#444444`, `#7a5c3e`, `#2f6b2f`, built with `sharp`):

```text
$ node packages/cli/dist/main.js --source file --device /tmp/photos --duration 9 --interval 3 --plain --mute
14:48:35.859 [file-src] replaying 3 image(s) every 3s
14:48:37.649 [hud] nothing to report (guide)  [guide 1.7s]
14:48:42.138 [hud] nothing to report (guide)  [guide 1.6s]
14:48:44.976 [hud] --duration 9s reached

  stopped — 2 analyses, 0 descriptions, 3 nothing-to-report      # exit 0

$ node packages/cli/dist/main.js --source file --device /tmp/photos --once --plain --mute
14:48:51.980 [file-src] replaying 3 image(s) every 4s
14:48:52.227 [hud] nothing to report (guide)  [guide 0.1s]

  stopped — 1 analyses, 0 descriptions, 1 nothing-to-report      # exit 0
```

`nothing to report` is the model's correct answer for three flat colour fields;
the point of the run is that each picture was read from disk, encoded, analysed
and accounted for, and that the source loops the folder on a schedule.
`--source file --device /tmp/nope` fails with `Error: No such directory: /tmp/nope
(--source file wants a folder of jpg/png/webp images, e.g. --device ./photos)`,
exit `1`, after the HUD banner.

Delete `/tmp/savefr` and `/tmp/photos` afterwards.

## 10. Web application

Built and served the way production would — `rm -rf .next && next build`, then
`next start` — on `127.0.0.1:3151`, quiet and on the demo source:

```text
cd apps/web && PRIVATIC_SOURCE=demo PRIVATIC_INTERVAL=2 PRIVATIC_SPEAK=0 \
  pnpm exec next start -H 127.0.0.1 -p 3151
```

Everything below was captured against that freshly built server, before and after
one `run` command, so the "cold" rows really are cold.

### 10a. `GET /api/state` on boot, before any command

```json
{
  "settings": {
    "source": "demo",
    "model": "qwen3-vl:2b-instruct",
    "ollamaUrl": "http://127.0.0.1:11434",
    "intervalSec": 3,
    "question": "What is directly in front of me?",
    "language": "en",
    "tashkeel": true
  },
  "languages": [
    {
      "code": "en",
      "name": "English",
      "nativeName": "English",
      "tag": "en-US",
      "rtl": false,
      "voice": "",
      "supports": true,
      "known": true
    },
    "… 8 languages total"
  ],
  "mode": "guide",
  "question": "What is directly in front of me?",
  "language": "en",
  "speak": false,
  "stats": {
    "running": false,
    "source": "demo starting…",
    "sourceError": null,
    "analyses": 0,
    "descriptions": 0,
    "noResult": 0,
    "empty": 0,
    "lastLatencyMs": null,
    "stored": 0,
    "runtime": {
      "sourceKind": "demo",
      "device": "",
      "intervalSec": 3,
      "model": "qwen3-vl:2b-instruct",
      "tashkeelModel": "qwen3-vl:4b-instruct",
      "tashkeelEngine": "ichkil",
      "tashkeelLocal": {
        "installed": true,
        "ready": false,
        "failed": false,
        "loading": false,
        "detail": ""
      },
      "ollamaUrl": "http://127.0.0.1:11434",
      "hazardCheckEvery": 0,
      "dedup": true,
      "recording": true,
      "tashkeel": true,
      "historyLimit": 2000,
      "speak": false,
      "settingsFile": null
    }
  },
  "caption": null,
  "frameSeq": null,
  "modes": [
    {
      "key": "guide",
      "label": "Describe scene",
      "hint": "describe the whole scene",
      "keyHint": "g"
    },
    "… 8 modes total"
  ]
}
```

Four rules worth re-checking:

- `settings.source` is the _configured kind_ (`demo`) while `stats.source` is the
  _live id_ — before start it is `demo starting…` (`SOURCE_PENDING`), after start
  `demo:synthetic`.
- `running:false` on a freshly started server **and** after a full page load. The
  engine starts on the first _command_, never on boot and not merely because a
  tab opened `/api/events` (ARCHITECTURE §5). `subscribe()` pushes `state` +
  `health` and triggers the health check only — so the camera stays free until
  someone presses Start. Two earlier readings of "the page load started it" were
  stale servers already started by an earlier curl.
- `speak:false` proves `PRIVATIC_SPEAK=0` reaches the browser (it was dead config
  before the pass that found it).
- Every value the pages show at runtime is in `stats.runtime`, pushed with each
  event: the status line, the pitch strip and the seven pages read `stats`, never
  `settings`, because `settings` is what the process started with and `runtime` is
  what it is doing now. `settingsFile:null` here is `PRIVATIC_SETTINGS=0`: no file
  is read, so the setup page says so instead of pretending to edit one.

### 10b. `GET /api/health?refresh=1`

`ok true, problems 0, cached false`, 4 items and 3 notes:

```text
ok ffmpeg   ffmpeg 9.0.2 (/opt/homebrew/bin/ffmpeg)
ok ffmpeg   capture format for this OS: avfoundation
ok ollama   Ollama reachable at http://127.0.0.1:11434
ok ollama   model qwen3-vl:2b-instruct is present and supports images
```

`problems` is a **count**, and each item is `{status,group,text}` — the field is
`text`, not `message`. Notes (browser-specific, replacing core's `speech` group —
D20/D24): speech runs in the browser not the server; the voice starts on and is
remembered per browser (`PRIVATIC_SPEAK=0` for a quiet one); frames come from the
server, choose the source with `PRIVATIC_SOURCE`. There is deliberately **no**
server TTS row — that check is CLI-only. The panel auto-populates on first page
load (`ensureHealth()`); the bug found in the pass that added it was that it said
"Not checked yet" forever.

### 10c. `POST /api/command`

Literal bodies against the running server:

| Body                                                       | HTTP | Response                                                                                         |
| ---------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------ |
| `{"type":"run","run":true}` / `{"type":"run","run":false}` | 200  | `{"ok":true}`                                                                                    |
| `{"type":"describe"}`                                      | 200  | `{"ok":true}`, and a caption appears on the stream                                               |
| `{"type":"describe","mode":"hazard"}`                      | 200  | `{"ok":true}` — and `/api/state` still reports `mode:"guide"`: a one-shot mode is **not** sticky |
| `{"type":"describe","mode":"nope"}`                        | 400  | `{"error":"Unknown mode."}` — a bad one-shot mode is _not_ silently dropped                      |
| `{"type":"nope"}`                                          | 400  | `{"error":"Unknown command \"nope\"."}`                                                          |
| `nonsense` (not JSON)                                      | 400  | `{"error":"Expected a JSON body with a \"type\" field."}`                                        |

### 10d. `GET /api/frame.jpg`

Before the first frame it is `204 No Content` with an empty body, by design:

```text
frame.jpg -> 204, 0 bytes          # on boot, before any command
```

Once a frame exists:

```text
200 image/webp 1142b
/tmp/f5: RIFF (little-endian) data, Web/P image, VP8 encoding, 640x480
```

The route is named `.jpg` but serves `image/webp` (`cache-control: private,
max-age=15`, plus `x-frame-seq` / `x-frame-captured-at`) — the browser tag and
this doc both say so, and `encodeWebp()` in core is the single encoder (D23).

### 10e. `GET /api/events` (SSE)

A tab that opens the stream before any command receives exactly two events:

```text
   1 "type":"state"
   1 "type":"health"
```

The same endpoint for 12 seconds _after_ `{"type":"run","run":true}`:

```text
   3 "type":"caption"
   6 "type":"frame"
   3 "type":"stats"
   1 "type":"health"
   1 "type":"state"
```

The first `state` push (trimmed) carries the whole HUD payload in one message:

```json
data: {"type":"state","state":{"settings":{"source":"demo","model":"qwen3-vl:2b-instruct",
 "ollamaUrl":"http://127.0.0.1:11434","intervalSec":2,"question":"What is directly in front of me?"},
 "mode":"guide","question":"What is directly in front of me?","speak":false,
 "stats":{"running":true,"source":"demo:synthetic","sourceError":null,"analyses":1,
 "descriptions":0,"noResult":0,"empty":0,"lastLatencyMs":null},
 "caption":null,"frameSeq":null,"modes":[...7...]}}
```

The `{type:'frame', seq}` event exists so the browser can show a live thumbnail
without polling; a 15 s heartbeat keeps proxies from closing the stream. Note the
stream is a single channel (`data:` lines only) — grep for `"type":"..."`, not
for `^event:`. Counts float with model latency; what matters is that a page load
yields 0 caption/frame/stats events.

### 10f. Browser pass

`http://127.0.0.1:3142` in a real browser (Playwright), production build:

- Loading the page leaves `/api/state` at `running:false` — no hidden start.
- Clicking **Start** produces: tagline `demo:synthetic → qwen3-vl:2b-instruct →
your voice`, figure `demo:synthetic frame #7`, caption "A dark brown vertical
  rectangle is centered in front of you, on a gray surface.", meta line
  `qwen3-vl:2b-instruct · 252 ms · frame #7 · normal priority`, stats
  Link live / Analyses 7 / Spoken 7 / Nothing new 0 / Failed 0 / Last model call
  252 ms / Every 5 s / Health ready, and the button flips to **Stop**.
- The button reads `Voice off` under `PRIVATIC_SPEAK=0` and toggles + persists in
  `localStorage`.
- Mode bar shows all seven modes with their key hints; the voice dropdown is
  populated from `speechSynthesis.getVoices()`.

- **0 console errors.** Two React hydration errors were fixed on the way
  (`speechSupported()` was called during render) plus a `favicon.ico` 404
  (replaced with `icon.svg`).

### 10g. Graceful shutdown

```text
kill -TERM <the next-server pid>
  → [web] SIGTERM received, releasing the camera…
```

Observed on two separate servers this pass (ports 3142 and 3151), each with the
port released and the process table empty within 3 s: no `next-server`, no
`ffmpeg`, no `/usr/bin/say`. Without `src/instrumentation.ts` the camera's ffmpeg
child survived, which is why the hook exists (D25). Covered by
`apps/web/test/shutdown.test.ts`.

## 11. Re-running the matrix

```bash
pnpm typecheck && pnpm build && pnpm test
pnpm lint && pnpm format:check && pnpm lint:md      # standards gates (D29)

node packages/cli/dist/main.js --doctor                # exit 0
node packages/cli/dist/main.js --list-devices          # exit 0
for m in guide read find person social hazard ask; do
  # ask also deserves a real question:
  #   --question "What colour is the box?"
  node packages/cli/dist/main.js --demo --once --plain --mute --mode $m; echo "exit=$?"
done
node packages/cli/dist/main.js --demo --duration 12 --interval 1 --plain --mute
node packages/cli/dist/main.js --source webcam --duration 20 --interval 2 --plain --mute
node packages/cli/dist/main.js --demo --once --plain --mute --ollama http://127.0.0.1:14999  # exit 1
node packages/cli/dist/main.js --source webcam --device nope-xyz --duration 2 --plain --mute  # exit 1, ~0.3s
node packages/cli/dist/main.js --nope                      # exit 2
node packages/cli/dist/main.js --interval 0 --demo --once  # exit 2 (range-checked)
node packages/cli/dist/main.js --question --demo --once    # exit 2 (flag not eaten as value)
pnpm run once -- --plain --mute                            # exit 0 (pnpm separator)
```

Then the web half (section 10): `pnpm build`, start `next start` with
`PRIVATIC_SOURCE=demo PRIVATIC_SPEAK=0`, curl `/api/state`,
`/api/health?refresh=1` and `/api/frame.jpg`, POST to `/api/command`, capture
`/api/events`, load the page, then `kill -TERM` the server.

Then the mandatory hygiene check (requirement S4):

```bash
ps -eo pid,etime,command | grep -E "dist/main|next-server|tsx src|ffmpeg|/usr/bin/say" | grep -v grep
```

Must print nothing other than unrelated editors. A leftover `ffmpeg` also blocks
the next webcam run by holding the camera.

## 12. Model benchmark (source of the default, D5)

M4 Pro, warm model, best of 3, 768 px frame, `/api/generate`, `think:false`:

| Model                | Latency                       | Thinking tokens   | Verdict                   |
| -------------------- | ----------------------------- | ----------------- | ------------------------- |
| qwen3-vl:2b-instruct | 0.27-0.34 s                   | 0                 | **default**               |
| qwen3-vl:4b-instruct | 0.34 s best, 15-20 s outliers | 0                 | better answers, spiky     |
| moondream            | 0.08-0.21 s                   | 0                 | garbled output            |
| qwen3-vl:4b          | 4-13 s                        | frequent overflow | needs reserve             |
| gemma3:1b            | -                             | -                 | text-only, rejects images |

## 13. Regression probes kept from the earlier pass

Cheap checks that catch the mistakes a "pure refactor" actually makes. Re-run
whenever an entry file, `terminal.ts`, or a source module changes.

1. **`--help` byte-diff** against a pre-change capture; the only allowed delta is
   the `pnpm` usage lines.
2. **CLI error matrix diff.** A ~15-line script spawns the CLI once per case
   (flags, expected exit, first output line) and diffs the whole table, including
   the pre-existing cosmetic quirk that `-x` is reported as `Unknown option "---x"`.
3. **ffmpeg argv equality.** Instantiate `WebcamSource` from `packages/core/dist`,
   set its probed `mode`, print `buildArgs().join(' ')`:

   ```text
   no-mode : -hide_banner -loglevel error -f avfoundation -framerate 15 -pixel_format uyvy422 -i 0:none -an -vf scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   30 fps  : -hide_banner -loglevel error -f avfoundation -framerate 30 -pixel_format uyvy422 -video_size 1280x720 -i 0:none -an -vf fps=15,scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   10 fps  : -hide_banner -loglevel error -f avfoundation -framerate 10 -pixel_format uyvy422 -video_size 1280x720 -i 0:none -an -vf scale='min(1280,iw)':-2 -f mjpeg -q:v 6 pipe:1
   ```

   The `fps=15,` prefix appears only when the device runs faster than `--fps` (D9).

4. **Keyboard via a real pty.** `pty.fork()` + `os.execvp('node', ...)`, write `f`,
   then `\t`, then `q`; strip `ESC[` sequences before asserting. Observed: `find`,
   then `person`, then clean exit 0. No `node-pty` dependency — Python's stdlib
   `pty`. Only works under a pty because `installKeyboard()` no-ops without raw
   mode.
5. **`bin` really execs.** `packages/cli/package.json` maps `privatic` to
   `dist/main.js`, so `./packages/cli/dist/main.js --demo --once --plain --mute`
   must exit 0 (not 126): that needs both the `#!/usr/bin/env node` first line
   that `tsc` copies _and_ the executable bit, which `tsc` does **not** set —
   the CLI `build` script `chmod`s `dist/main.js` to 755 after compiling
   (`ls -l dist/main.js` after `pnpm build`).
6. **No dead exports.** `grep -rn "export \(function\|const\|get\)" packages/core/src packages/cli/src apps/web/src`
   and count references per name. This is how `stripAnsi()`, `RESET`,

## 14. Models per job (the hints on `/models`)

2026-12-28, Apple M1 Max 64 GB, Ollama 0.40.21, `tools/model-bench/`. Speech:
eight sentences a language, synthesized with macOS `say`. Translation: the same
sentences, scored with chrF against the parallel sentence. Tashkeel: 40 lines of
the Fadel test set, through the product's vowel pass. Vision: six demo frames,
timed only. Times are medians with the model in memory. One run each.

| Speech to text | English | German | Arabic | Turkish | Seconds |
| -------------- | ------- | ------ | ------ | ------- | ------- |
| `gemma4:e4b`   | 0%      | 0%     | 0%     | 6%      | 0.35    |
| `gemma4:e2b`   | 0%      | 3%     | 0%     | 13%     | 0.25    |
| `gemma4:12b`   | 0%      | 3%     | 2%     | 140%    | 0.73    |
| `lfm3-omni`    | 0%      | 0%     | 69%    | 75%     | 0.18    |
| `lfm3-audio`   | 0%      | 0%     | 59%    | 83%     | 0.18    |

Word error rate, lower is better. `lfm3-audio` is not offered.

The speech models the app runs (D54), measured the same way, on the same day:

| Speech to text           | English | German | Arabic | Turkish | Seconds |
| ------------------------ | ------- | ------ | ------ | ------- | ------- |
| `cohere-transcribe-2.0`  | 0%      | 0%     | 0%     | 4%      | 0.17    |
| `whisper-large-v3-turbo` | 0%      | 3%     | 0%     | 4%      | 0.52    |
| `sirocco-asr-v1`         | 0%      | 0%     | 0%     | 4%      | 0.50    |

Turkish is read by Whisper in all three rows. Cohere is the 8-bit MLX weights,
Sirocco runs on PyTorch on the GPU. With no language given and a pair of
candidates (`en,ar` and `de,tr`), the language was right for all 32 clips. The
process holds about 5 GB, and 9 GB with Sirocco. Silence, pink noise and a hum
came back empty from all three choices; without the Cohere gate Whisper wrote
"Thank you." and "Altyazı M.K." for them, with a no-speech score of 0.

Not verified: Gulf, Maghrebi, Yemeni or Levantine speech, code-switching and real
microphone audio. `say` has one Modern Standard Arabic voice, so the published
dialect figures are the only evidence for choosing Sirocco.

| Translation          | chrF | Seconds |
| -------------------- | ---- | ------- |
| `translategemma:12b` | 86   | 0.92    |
| `gemma4:26b`         | 85   | 0.38    |
| `translategemma:4b`  | 84   | 0.32    |
| `gemma4:e4b`         | 83   | 0.26    |
| `gemma4:12b`         | 83   | 0.45    |
| `qwen3.5:9b`         | 82   | 0.39    |
| `gemma4:e2b`         | 80   | 0.18    |
| `lfm3-omni`          | 57   | 0.14    |
| `lfm3-audio`         | 30   | 0.35    |

| Tashkeel               | Marks wrong | Seconds |
| ---------------------- | ----------- | ------- |
| Ichkil (local)         | 2.5%        | 0.005   |
| `gemma4:e4b`           | 4.9%        | 0.88    |
| `gemma4:12b`           | 5.3%        | 1.48    |
| `gemma4:26b`           | 5.9%        | 1.01    |
| `qwen3.5:9b`           | 6.8%        | 1.19    |
| `qwen3-vl:4b-instruct` | 19.3%       | 1.09    |
| `gemma4:e2b`           | 75.4%       | 0.57    |

| Vision, a new frame    | Seconds |
| ---------------------- | ------- |
| `lfm3-omni`            | 0.40    |
| `gemma4:e2b`           | 0.57    |
| `gemma4:e4b`           | 0.85    |
| `gemma4:26b`           | 1.40    |
| `qwen3.5:9b`           | 1.51    |
| `qwen3-vl:2b-instruct` | 1.54    |
| `gemma4:12b`           | 1.61    |
| `qwen3-vl:4b-instruct` | 2.40    |
| `moondream`            | 3.49    |

Found on the way:

- This Ollama loads a model with a context of 262,144 tokens.
  `qwen3-vl:2b-instruct` then takes 33 GB, against 2.7 GB at 8,192. The time for
  a later frame is the same; the first one takes about twice as long.
- A vowel pass on a caption that holds `[` or `]` is always rejected, so the
  three such lines of the sample are left out.

## 15. Local vowelling engines

2026-12-30, Apple M1 Max 64 GB. 40 lines of the Fadel test set, through the
product's vowel pass: `node tools/model-bench/run.mjs tashkeel --models
ichkil,catt,kuwain,consensus`. One run. CATT and Ichkil run on the CPU, Kuwain
on the GPU.

| Engine      | Marks wrong | Words left bare | Sentences left plain | Seconds | Load  | Memory  |
| ----------- | ----------- | --------------- | -------------------- | ------- | ----- | ------- |
| `ichkil`    | 2.5%        | 13.5%           | 0                    | 0.005   | 0.2 s | ~100 MB |
| `catt`      | 1.3%        | 13.7%           | 0                    | 0.012   | 0.4 s | 0.17 GB |
| `kuwain`    | 77.7%       | 92.2%           | 37                   | 1.5     | 5 s   | 3.7 GB  |
| `consensus` | 2.1%        | 13.7%           | 0                    | 1.4     | 3 s   | all     |

No engine changed a letter. Loads are with the files already in the operating
system's cache. Memory is what `footprint` reports for each process, and for
Ichkil what it adds to Node. All three together are about 4 GB, beside the
4.5 GB Ollama holds for `qwen3-vl:4b-instruct`.

Agreement on the marks of a letter, over sentences both engines vowelled:
Ichkil and CATT 98.1% (1750 letters), Ichkil and Kuwain 98.5% (134 letters),
CATT and Kuwain 97.8% (134 letters). Agreement is not correctness.

What this shows:

- CATT is the most accurate engine measured, at about the cost of Ichkil. The
  test set is a public one that either model may have been tuned against, and the
  lines are classical Arabic, not captions.
- Kuwain rewords long sentences, and the guards refuse those answers. On three
  short captions it was accepted for two.
- Consensus measures worse than CATT alone: with Kuwain mostly absent it is
  CATT and Ichkil, and each letter they dispute stays bare.

## 16. Captions as the setup agent installs them

2027-01-01, Apple M1 Max 64 GB, macOS 26.7.3, Node 22.22.0, Ollama 0.40.26,
`gemma4:e4b`. The voice is synthetic (`say`, Samantha). No microphone and no real
room.

The setup agent's check, `node tools/conference-eval/check.mjs --model
gemma4:e4b`, eight English sentences into Arabic: no wrong word of 87, eight of
eight sentences translated.

The built web app, started with `PRIVATIC_SETTINGS=0` and with `OLLAMA_MODEL` set
to a model that is not installed, so that no vision model takes part. A script
sent `sessionStart` for an English room with the channels `en`, `ar!` and `de!`,
then two sentences as 16 kHz PCM to `/api/session/audio`:

| Sentence | Captions | Time after the pause |
| -------- | -------- | -------------------- |
| First    | 3 of 3   | 4.0 to 4.8 s         |
| Second   | 3 of 3   | 1.3 to 2.0 s         |

The first sentence includes the load of the model. The engine stayed paused, and
`/conference` showed the session.
