---
created: 2026-12-09 20:56
created_by: '[AI: Claude]'
issue:
pr:
edits:
---

## Context

The web HUD visibly jumps: once per analysed frame the picture disappears, the
caption bar under it slides up about 330 px, and everything below it moves with
it, then snaps back when the next picture arrives. With the engine running at the
default 5 s interval that is a jolt every few seconds — the user's report is
"the web app keeps flickering".

This is not the dev-server reload loop of
`../analysis/2026-12-07-2318-web-dev-warnings-and-flicker.md`. That one
was a full document reload several times a second. Measured here, in dev, with
one tab attached and the engine running: 0 idle compiles in 15 s, 1 document for
the whole measurement, no reloads. The page never reloads — the layout moves.

## Plan

- [x] **Measure the flicker and name the moving element.** Record the recurring
      `layout-shift` sources with their displacement on `/`, `/history` and
      `/settings` while frames are being analysed.
- [x] **Fix `apps/web/src/components/frame-view.tsx`.** Keep one `<img>` alive
      for the life of the page and let its `src` change, and give the picture box
      a height that does not depend on the picture being loaded, so an incoming
      frame cannot move anything.
- [x] **Keep the picture uncropped** at any capture aspect ratio (the webcam
      display copy here is 960x540, the demo source is 4:3).
- [x] **Re-measure** the same way after the change: no recurring shift source, no
      `<img>` remounts, one document.
- [x] **Check both hosts**: dev (`pnpm web`) and the production path
      (`pnpm --filter @web3web4/privatic-web build && start`).
- [x] **Quality gates**: `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm lint`,
      `pnpm format`, `pnpm lint:md`, `pnpm run once -- --demo --plain --mute`.
- [x] **Docs**: put the observed numbers and the measurement recipe in
      `docs/VERIFICATION.md`.
- [x] **Comment hygiene / type safety**: no escape hatches, one comment for the
      non-obvious WHY (why the box reserves its height, why there is no `key`).

## Rationale

_If needed — for reviewers_

### Where it comes from

`FrameView` renders the live snapshot as:

```tsx
{seq ? <img key={seq} className="block h-auto w-full" src={`/api/frame.jpg?seq=${seq}`} … /> : <div …/>}
```

Two independent defects in one line:

- `key={seq}` makes every new frame a **different React element**, so the old
  `<img>` is unmounted and a new one mounted. The bitmap is destroyed, and the
  `<figcaption>` moves up while the new request is in flight.
- `h-auto` makes the picture box's height **the image's own height**, so nothing
  reserves that space before the bytes arrive.

`/api/frame.jpg?seq=N` is a new URL every time, so the request is never a cache
hit, and `cache-control` is `max-age=FRAME_CACHE_S` — short by design. The gap is
therefore guaranteed on every frame, and it is a gap of the full image height.

### What was measured (before)

Dev server, one tab, engine running on the webcam at `intervalSec: 5`, 30 s
window, `PerformanceObserver` on `layout-shift` with `hadRecentInput` entries
dropped:

| Surface     | Shifts in 30 s | Cumulative CLS | Recurring source           | Max displacement |
| ----------- | -------------- | -------------- | -------------------------- | ---------------- |
| `/` (HUD)   | 23             | 0.58           | `figcaption` of the figure | 532 px           |
| `/history`  | 1              | 0.006          | page nav (at load)         | 55 px            |
| `/settings` | 1              | 0.002          | at load                    | 39 px            |

`/` is the only moving page. A grouped second pass over 30 s named exactly one
element: the figure's `figcaption`, 12 shifts, max move 532 px — two shifts per
analysed frame (collapse, then restore). A `MutationObserver` counted 9 new `<img>`
nodes in the same 30 s, so the element really is recreated, not updated.

Good is under 0.1 CLS for a whole page load; this page accumulates 0.58 every
30 seconds and keeps going.

### Options considered

- **Drop `key` only.** One element, and Chrome/Safari/Firefox keep painting the
  previous picture while a new `src` loads. Fixes the jolt in practice but relies
  on that behaviour, and the first frame still jumps: the placeholder branch is
  `min-h-[240px]`, the 16:9 picture at this width is 330 px.
- **Fixed `aspect-[16/9]` + `object-contain`.** Deterministic, no state, but a 4:3
  capture (the demo source, many webcams) is pillarboxed inside a 16:9 box.
- **Reserve the picture's own ratio, known from the first decode, default 16:9.**
  Chosen: the height never depends on the load state, nothing is cropped, and the
  ratio is exact for the source in use. At most one adjustment, when a source with
  a different ratio produces its first frame.
- **Carry the frame's dimensions in the `frame` event** (`packages/core` `Frame`
  has none today, and the display copy is encoded in `apps/web/src/server/session.ts`).
  Zero adjustment, and the ratio is known before the browser asks for the bytes —
  but it means a new field on the SSE protocol, in `FrameJpeg`, and in
  `shared/protocol.ts` for a cosmetic gain over the chosen option. Left as a
  follow-up in `../../todo/scratch.md` if the single adjustment ever matters.

`object-cover` was rejected: it fills the box by cutting the sides off the
picture, and the picture is what the model just described.

### Not this task

Nothing in `apps/web/src` calls `location.reload`, and the SSE handler holds one
`EventSource`. If a future session sees the page reloading rather than moving,
that is the dev-server case: `grep -c 'Compiled in'
apps/web/.next/dev/logs/next-development.log` over 15 idle seconds must not grow
(AGENTS.md "Gotchas That Cost Hours").

---

## Outcome

The web HUD no longer moves when a frame is analysed. `apps/web/src/components/frame-view.tsx` now renders one picture box whose height comes from CSS, and one `<img>` inside it that only ever changes its `src`. The box takes the ratio of the picture that decoded (`onLoad` → `naturalWidth`/`naturalHeight`), starting from 16:9, which is what a 16:9 capture never has to correct; `object-contain` keeps the whole picture visible at any ratio.

The `/api/frame.jpg` route, the SSE protocol and the engine are untouched. The server-rendered page already contains the reserved box (`style="aspect-ratio:16 / 9"`), so the space is set aside before the first picture is requested.

### Validation

Same probe, same tab, engine on the webcam at `intervalSec: 5`, `layout-shift` read with `buffered: true` so page-load entries are included, split at 500 ms so the one-time load jump is counted separately from what repeats.

| Measurement                                                      | Before (`key={seq}`) | After                                      |
| ---------------------------------------------------------------- | -------------------- | ------------------------------------------ |
| Shifts after 500 ms, 28 s, dev                                   | 14                   | **0** (17 analyses in the window)          |
| Cumulative CLS after 500 ms, 28 s, dev                           | 0.121, still growing | **0.000**                                  |
| New `<img>` nodes per analysed frame                             | 1                    | **0**                                      |
| Picture box                                                      | collapses to 0       | 330 px, computed `aspect-ratio: 960 / 540` |
| Shifts inside the first 40 ms (one-time, not caused by this fix) | 2, CLS 0.319         | 2, CLS 0.395 — the same jump               |

The per-frame signature before the fix was a pair of `FIGCAPTION` shifts (0.0064 at 2 502 ms, 0.0089 at 2 528 ms) with the stats `DL` moving with them (0.017), repeating on the 5 s interval. The first 30 s pass saw 23 shifts and 0.58 cumulative CLS, named one recurring element (the figure's `figcaption`, 12 records, max displacement 532 px), and counted 9 new `<img>` nodes in the same window.

| Check                                                        | Result                                                                                          |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Production host (`build` + `start`), 32 s, 7 analyses        | 0 recurring shifts, box 330 px at `960 / 540`, first paint only                                 |
| Runtime source switch to `demo` (4:3) and back to `webcam:0` | box 330 → 439 px (`640 / 480`), **2 shifts, 0.0131 total, once**, then 0 more; 0 `<img>` mounts |
| `/history`, `/settings`                                      | 1 shift each (0.0063, 0.0015), at load, unchanged by this fix                                   |
| `pnpm typecheck`                                             | 10/10 tasks, web `tsc --noEmit` re-run uncached                                                 |
| `pnpm build`                                                 | 6/6 tasks, `GET / → 200`                                                                        |
| `pnpm exec turbo run test --force`                           | 847 passed, 0 cached — core 334 · cli 163 · web 261 · remote 53 · history 22 · settings 14      |
| `pnpm lint`, `pnpm format:check`, `pnpm lint:md`             | clean, clean, 0 issues                                                                          |
| `pnpm run once -- --demo --plain --mute`                     | one sentence, exit 0                                                                            |

Numbers and the re-run recipe are recorded in `docs/VERIFICATION.md`, "Web HUD frame flicker pass deltas (2026-12-09)".

### Notes

- **The two defects had to be fixed together.** Removing `key={seq}` alone relies on every browser keeping the previous bitmap painted while a new `src` loads, and the first frame still jumps: the placeholder was `min-h-[240px]` and the 16:9 picture at that width is 330 px. Reserving the height alone would also leave the first frame to jump, from the placeholder height to the picture height.
- **The fix does not depend on a browser's image-swapping behaviour**, because the box height comes from CSS `aspect-ratio`, not from the bitmap. Keeping the same `<img>` element is what avoids a blank frame in the gap; the reserved box is what makes that gap harmless.
- **`object-cover` would have removed the shift** and cropped the sides off the picture. The picture is what the model just described, so `object-contain`.
- **Changing the capture ratio at runtime costs one shift** (measured 0.0131 once, demo 4:3 ↔ webcam 16:9). That is the source picker changing the shape of the picture, once, not a recurring jolt. Carrying the frame's width and height in the `frame` event would remove even that; `packages/core` `Frame` has no dimensions today. Parked in `../../todo/scratch.md`.
- **The page still jumps twice inside the first 40 ms of every load**, ~0.32–0.40 CLS, with `main.grid` moving about 210 px and the stats `dl` and record `details` involved. It is identical before and after this fix, it happens before any frame exists, and the console has no hydration error or warning at any level. It is a separate, unresolved finding, recorded in `../../todo/scratch.md`.
- **Environment restored:** engine stopped, no `next-server` / `ffmpeg` / `/usr/bin/say` left running, browser tabs closed, the `privatic.speech` `localStorage` key written by the probe removed (the page is back to its default, voice on), and the stored setup verified unchanged: `sourceKind=webcam`, `device=0`, `visionModel=qwen3-vl:4b-instruct`, `recording=0`, `language=en`, `mode=guide`.
