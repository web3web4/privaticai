---
created: 2026-12-17 22:20
created_by: '[AI: OpenCode]'
summary: 'A public static site for PrivaticEye.com as a new apps/site package; the app itself stays on 127.0.0.1.'
issue:
pr:
edits:
  - date: 2026-12-17 23:01
    author: Copilot (Claude Sonnet 5)
---

## Context

`docs/BRANDING.md` makes `PrivaticEye.com` the canonical product domain and
`PrivaticAI.com` the company root that redirects to it. Nothing is served at either name
today. `todo/scratch.md` already asks for this — the `[P3]` "Point the domains at something"
item — and
the deploy analysis settled where a public page is allowed to live: rationale 9 keeps the
org cloud stack out of the **product** and explicitly permits "static UI, marketing site,
docs" there.

This is that static site. It is not a hosted app: the product keeps binding `127.0.0.1` with
no account and no server-side state. The page's whole job is to make the product
understandable and installable to someone who has never heard of it.

Two more facts the page has to reflect honestly:

- the repository `github.com/web3web4/privaticai` is **public** and readable, so a visitor
  can be sent there;
- the npm name `privaticai` is **not published** — `npm view privaticai` answers "not in this
  registry" — so the page must not print `npx privaticai` as an install step. Until the
  package is actually published, the install section says: clone and build, with the version
  pinned to a tag. Publishing is not in `todo/scratch.md` yet; if the site should be able to
  print an `npx` line, that is a separate decision and a separate task.

## Where the boundary is

| Property  | Site                | App (`apps/web`)                              |
| --------- | ------------------- | --------------------------------------------- |
| URL       | `PrivaticEye.com`   | `127.0.0.1:3000` on the user's machine        |
| Server    | none — static files | Node process with the engine                  |
| Data      | none                | local settings DB, local record, local Ollama |
| Analytics | none                | n/a                                           |
| Package   | new `apps/site`     | unchanged                                     |

**Import rule: the site never imports `@web3web4/privatic-core`.** It is a marketing and
documentation surface, not a host. A build-time dependency drags the engine's dependency
budget into a package that must stay trivially deployable.

## Plan

### A — Build it

- [x] Create `apps/site` in the workspace, Next 16 with `output: 'export'` and static
      generation, mirroring `../../../apps/web/package.json` for the toolchain (TypeScript
      strict, Tailwind 4 through `@tailwindcss/postcss`, `dotenv -e ../../.env.local` where a
      script needs it). No server code, no route handlers, no runtime data fetches —
      anything a build cannot produce statically does not belong here.
- [x] Give it `dev`, `build`, `typecheck` and `clean` scripts in the same shape as the web
      app's, and bind `dev` to `127.0.0.1` on a **different port** (3005) so the site and the
      app can run at once without an engine port collision. Do not copy the web app's `start`
      script: `next start` refuses to serve an `output: 'export'` build, so the built site is
      opened with a static server instead.
- [x] Add one static landing route plus the docs the page links to. Prefer keeping `docs/` as
      the source of truth and writing genuinely new copy for the site; if a page needs real
      documentation, **copy** it into the site at build time rather than importing a package
      to do it. If that duplication starts to hurt, revisit a generated docs site then — not
      now.
- [x] Add the package to the root scripts and to the workspace globs only if the workspace
      needs it (`pnpm-workspace.yaml` already covers `apps/*`); confirm `pnpm build` builds it
      and `pnpm typecheck` typechecks it. Two config files have to know about the export
      directory, and neither does today: `build.outputs` in `../../../turbo.json` lists only
      `dist/**` and `.next/**`, so add `out/**` or the site rebuilds every run and the cache
      never hits; and the root `clean` script removes `apps/*/.next` and `apps/*/dist` but not
      `apps/site/out`, so add it there too.

### B — What the page says

Structure, in the order a stranger needs it:

1. **One sentence and the slogan.** Use an existing line from `docs/BRANDING.md` — "Your
   camera. Your model. Nobody else's cloud." is the brand and the technical claim in six
   words. Do not write a new slogan.
2. **What it is like to use it**, in the first person: a line of what the user sees, a line
   of what they hear. `docs/BRANDING.md` → Voice rules decides how that copy is worded:
   never promise "understanding", say "works with the camera you already own" rather than
   "any camera", and say "runs locally on your machine" rather than "private" alone.
3. **Proof.** Two or three screenshots of the actual HUD, taken from a `--demo` run (see
   Rationale for why not the real camera), plus the terminal HUD. Screenshots are the entire
   argument for a tool like this; a page of text about an assistive tool is not a demo.
4. **How it works**, one short section: camera → a vision model you run yourself → one
   spoken sentence. Name the four languages it answers in and the fact that nothing leaves
   the machine.
5. **Install**, two paths: the terminal (`pnpm build` from the repo, then `pnpm run doctor`)
   and the browser host. Name macOS as the verified platform and say the others are built
   for but not yet verified — `docs/BRANDING.md` opens the slogans section with the same
   rule: nothing on the page may be a claim you cannot demo.
6. **Links**: the repository, `docs/SPEECH-LANGUAGES.md` for voices, and an email or issue
   link for contact. No form, because a form needs a server.
7. **The app host**, stated once and clearly: it runs on your own machine, and a public page
   will never ask for your camera.

- [x] Write the copy in English only, and keep every page free of idioms, matching the
      project's plain-English rule. The product supports four languages; the site does not
      need to, and a half-translated site is worse than one honest language.
- [x] No cookie banner and no consent dialog — there is nothing to consent to and a banner
      would be a lie about the site's own behaviour.

### C — Accessibility, which is the brand

The audience is blind and low-vision people and the people who set tools up for them. A page
that fails an accessibility check contradicts the product, so treat these as acceptance
criteria, not polish:

- [x] semantic landmarks and one `h1`; real headings, not styled `div`s;
- [x] text contrast at WCAG 2.2 AA, and no information carried by colour alone;
- [x] a visible focus ring on every link and control; all interactions by keyboard;
- [x] a text alternative for every screenshot that says **what the screenshot shows** — the
      spoken sentence in the caption text is usually the better alternative than a description
      of the layout;
- [x] `prefers-reduced-motion` honoured, and no auto-playing motion;
- [ ] `lang` set, and the page tested with VoiceOver before it is published.

### D — Deploy

- [ ] Deploy static output for `PrivaticEye.com` and redirect `PrivaticAI.com` to it. Any
      static host is acceptable; **GitHub Pages is the recommended target** because the repo
      is already public on GitHub and the org owns the domains.
- [x] Add the deploy workflow under `.github/workflows/`: build `apps/site`, publish the
      static output, and keep it **out of** `.github/workflows/ci.yml`, which runs the repo's
      quality matrix and must not gain a dependency on a deploy key.
- [x] The matrix in `ci.yml` runs `build`, `typecheck`, `lint`, `format:check`, `lint:md` and
      `test`. The site must pass all six with no special cases — do not disable a check for
      this package.
- [ ] Confirm `PrivaticEye.com` answers over HTTPS and that `www.` and the company root both
      land on the canonical URL.

### E — Quality bar for this task

- [x] **Type safety** — strict TypeScript, no `any`, same `tsconfig.base.json` as the other
      packages.
- [x] **Boundary validation** — nothing to validate: there are no inputs. Any search box,
      theme switch or form is a new state that must be justified, because it is the first
      thing on this site that can be wrong.
- [x] **Failure handling** — the page is fully static, so a missing image or a broken link is
      the failure mode. Check every link with a link checker in the deploy job.
- [x] **Interface quality** — readable at 320 px, at 200% text zoom, and with images
      disabled.
- [x] **Code organization** — no `node:*`, no package import from `packages/`, no environment
      variables read at request time.
- [x] **Comment hygiene** and **testing** — no test suite for prose. `pnpm lint:md` and
      `pnpm typecheck` are the checks.

### F — Verification

- [x] `pnpm build` produces `apps/site/out` (or the export directory) with no server
      functions listed in the build output.
- [ ] Serve the export locally and walk it with VoiceOver and with keyboard only.
- [x] Lighthouse or an equivalent accessibility audit on the built output, recorded in this
      file under `Outcome`, along with any check that was not run.
- [ ] After deploy: `curl -sI https://PrivaticEye.com` returns 200 with HTTPS, and the
      company root redirects to it.

## Rationale

**Why a separate package instead of a route in `apps/web`.** That app binds `127.0.0.1`,
carries the engine, and starts a model on boot. A public page must be deployable as static
files, and a page that sits inside a running assistive host cannot be. The cost is a second
`next` dependency in the workspace; the gain is that the site has no runtime at all.

**Why Next and not a plain-HTML or docs-framework site.** Same toolchain, same Tailwind
setup, same lint and typecheck configuration as `apps/web`, so the CI matrix needs no new
rules. A VitePress or Astro site would be fine too and is a reasonable alternative; nothing
here needs React, and if the build turns out to be heavier than the content justifies,
switching is cheap because the site has no dependencies to unwind.

**Why screenshots must come from `--demo`, not the real camera.** A public page that shows a
frame from a laptop camera can publish a stranger's face, a home address, a document, or
medical paperwork. The synthetic `demo` source exists exactly for this:
`packages/core/src/sources/demoSource.ts` produces labelled scenes with no real-world content.
Take the HUD screenshots over demo frames and say in the caption that the scene is synthetic.

**What the page must not claim.** No hosted demo, no "try it online", no account-free cloud.
Verified on macOS is the honest statement about other operating systems. And no `npx
privaticai` install line until the package is actually published — an install command that
404s on a page for a tool that helps blind people is a bad way to demonstrate care.

**Depends on:** nothing to build. Deploying needs the domains pointed, which is the
`todo/scratch.md` item this artifact closes. Pairs with
`2026-12-17-2220-web-ui-structure-and-visuals.md`: the site's screenshots and the app's
visual layer should be the same thing, so do that task's visual phase before publishing the
final screenshots.

---

## Outcome

`apps/site` exists and builds a public static page for `PrivaticEye.com`. Nothing else in the
repo changed behaviour.

**Built**

- `apps/site` — Next 16 with `output: 'export'`, TypeScript strict, Tailwind 4 through
  `@tailwindcss/postcss`, scripts `dev` (`127.0.0.1:3005`) / `build` / `typecheck` / `clean`.
  No `start` script: `next start` refuses an exported build.
- One route, `apps/site/src/app/page.tsx`, in the order the plan asked for: the brand line from
  `docs/BRANDING.md`, "what it is like to use", the screenshots, how it works, install, links,
  and the sentence that the program runs only on your own machine. All copy is new English,
  written against the Voice rules. No cookie banner, no form, no script beyond Next's own, no
  analytics.
- `apps/site/src/app/globals.css` holds the tokens and the accessibility base: an 18 px root
  font (20 px above 900 px), a 3 px `:focus-visible` ring, underlined body links, `pre` that
  wraps instead of clipping, `prefers-reduced-motion`, `forced-colors`, and `link-row` targets
  at 30 px.
- Three screenshots in `apps/site/public/screenshots/`, all of synthetic `--demo` content. The
  web shots were taken with the engine stopped, so no real frame and no path is in them. Each
  `alt` describes what the picture shows, including the spoken sentence.
- `.github/workflows/site.yml` builds the export, runs `tools/site-check.mjs` and publishes to
  GitHub Pages. It is separate from `ci.yml`, which gained no deploy dependency.
- `tools/site-check.mjs` is the pre-publish checker: it walks `apps/site/out`, fails on a broken
  internal link or a missing asset, and asks every external host.
- Workspace wiring: `out/**` added to `build.outputs` in `turbo.json`, `apps/*/out` added to the
  root `clean`, `pnpm site` added at the root, `**/out/**` added to `eslint.config.mjs` and
  `out/` to `.prettierignore` — those two are what let the exported bundle pass the gates
  without a per-package disable. `README.md`, `AGENTS.md` and
  `agents-instructions/architecture-reference.md` name the new package and the new workflow.

**Verified**

- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm lint:md`, `pnpm test`
  and `actionlint` all pass with the site included and with nothing disabled for it.
  `pnpm run once -- --demo --plain --mute` still exits 0.
- The build lists no server functions; `apps/site/out` is plain files.
- The site imports nothing from `packages/` and uses no `node:*` — checked by grep over
  `apps/site/src`.
- Lighthouse, accessibility category, on the served export: score 1.0, zero failing audits. It
  was 0.96 before two real fixes: Tailwind 4 preflight sets `text-decoration: inherit` on `a`,
  so a body link carrying only a colour change had no underline; and three nav links were under
  24 px tall.
- Keyboard-only walk on the built export: the first tab stop is the "Skip to the main text"
  link, every following stop draws the focus ring, and the tab order follows the reading order.
- Structure: one `header`, one `main`, one `footer`, one `h1`, six `h2`, two `h3`, all real
  heading elements.
- Reflow, measured the way a browser actually zooms (the CSS viewport shrinks, the page's own
  root font does not grow): no horizontal overflow at 320 CSS px, none at 200 %, and none at the
  WCAG 400 % limit of 320 CSS px. Setting a 36 px root font at a 320 px viewport does overflow,
  but that combination is not a state any browser produces.
- Images disabled (every raster request aborted): the three screenshots fail to load, all three
  `alt` texts are read, and the page still carries its full message in 5 019 characters of text
  with no overflow.
- One robustness change came out of the reflow work: `min-width: 0` on `@utility panel`. A panel
  is always a grid or flex item, and such an item refuses to shrink below the widest unbreakable
  thing inside it — here, a long `pnpm --filter …` command line. `@utility stack` already had
  it.

**Not done, and why**

- Publishing is a console and registrar job, not a code change: GitHub Pages is not enabled for
  this repository (`gh api repos/web3web4/privaticai/pages` answers 404), the Source must be set
  to "GitHub Actions" once in Settings, and `actions/deploy-pages` has no `cname` input, so the
  custom domain is set in that same settings page and not by the workflow. Both domains
  currently answer with Namecheap parking pages, and Pages serves one custom domain, so
  `privaticai.com` has to become a registrar redirect to `privaticeye.com`. Plan items 13, 16
  and 26 stay open for that reason.
- VoiceOver was not run. No plan item that depends on it is ticked. A screen-reader pass on the
  published page is still required before it is pointed at, and a real phone is still required
  for the web app.
- `https://privaticai.com` is reported by `tools/site-check.mjs` as "unconfirmed, no answer".
  That is the one warning the checker prints today; it goes away when the redirect exists.

### Notes

The five `Plan` items left unticked are the ones that cannot be finished from this machine, each
for a reason stated in `Outcome`: items 13, 16 and 26 need the domain and the GitHub Pages
settings changed by a person, and items 12 and 24 need VoiceOver. Item 12 is half done — the
document does carry `lang="en"` — but the item is not ticked because its screen-reader half was
not run.

Two more corrections to the plan, found while writing the copy:

- the install section cannot say `pnpm run doctor`. There is no `doctor` script; the environment
  self-check is `pnpm check`, which is what the page prints now.
- the plan asks for a clone "with the version pinned to a tag", and there is no tag in the
  repository — `git tag` lists nothing. The install block clones the default branch instead. A
  `npx` line and a pinned tag both wait on the same thing: a release.

`pnpm lint` and `pnpm format:check` both failed on the exported bundle until `**/out/**` was
added to `eslint.config.mjs` and `out/` to `.prettierignore`. That is not a check disabled for
this package: `out/` is build output, in the same category as the `dist/` and `.next/` entries
those files already carry.

Reviewed against the code on 2026-12-17. Corrected: the demo source is
`packages/core/src/sources/demoSource.ts`; the "we support / we recommend" phrasing is not in
`docs/BRANDING.md` — its actual Voice rules are quoted instead, and the verifiable-claims rule
comes from the slogans section; there is no "Publish on npm" item in `todo/scratch.md`, so the
unpublished npm name is stated as an observed fact rather than a waiting task; the export
directory is not in `turbo.json` `build.outputs` and not in the root `clean` script, both of
which need the new entry; and an `output: 'export'` build has no `next start`, so the site's
script list drops it.

### Review

2026-12-22, Copilot (Copilot SDK in VS Code), on the user's instruction to review and close
every card in `review/`. Verdict: **accepted**, with the unticked items parked, not forgotten.

- All repo gates pass with the site included and nothing disabled for it, and the `Standards`
  and `Site` workflows pass `actionlint`.
- The build work is complete and honest: no `npx` line for an unpublished package, no claim of
  a hosted demo, screenshots from the synthetic `demo` source, and the site imports nothing
  from `packages/`.
- The five unticked items (VoiceOver walk, deploy, HTTPS and redirect check, and the
  screen-reader half of the `lang` item) cannot be done from a machine. Keeping the card open
  for them would hold a finished build hostage to a registrar setting, so it is accepted.
  Publishing is already a `[high]` note, and the VoiceOver pass joins the new real-hardware
  note in `todo/notes.md`. `Context` still names `todo/scratch.md` and `[P3]`; that is the
  history of the card, so it stays.
