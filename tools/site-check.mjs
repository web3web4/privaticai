#!/usr/bin/env node
/**
 * Pre-publish checks for the landing page: `apps/site` must have built a real
 * static export, and nothing it references may be missing.
 *
 * External links are reported, not failed on: a 429 or a timeout from a
 * rate-limited host is not a broken page, and the brand domains only answer
 * once the Pages deploy has run.
 *
 *   node tools/site-check.mjs
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SITE = join(ROOT, 'apps/site');
const OUT = join(SITE, 'out');

const errors = [];
const warnings = [];
const notes = [];

const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);
const say = (msg) => notes.push(msg);

/** Every file under a directory, as repo-relative paths. */
async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    out.push(...(entry.isDirectory() ? await walk(p) : [p]));
  }
  return out;
}

async function exists(path) {
  return (await stat(path).catch(() => null)) != null;
}

/** Attribute values of a given name in HTML or TSX markup. */
function attributes(source, name) {
  const re = new RegExp(`${name}="([^"]*)"`, 'g');
  return [...source.matchAll(re)].map((m) => m[1]);
}

function isHttp(url) {
  return /^https?:\/\//i.test(url);
}

/** A same-document or same-site target resolves inside the export. */
function resolvesInternally(href, pageDir) {
  if (href.startsWith('#') || href.startsWith('mailto:')) return true;
  if (isHttp(href)) return false;
  const clean = href.split('#')[0].split('?')[0];
  if (clean.startsWith('/')) {
    const target = join(OUT, clean);
    return checkFile(target).then(
      async (ok) => ok || (await exists(join(target, 'index.html'))),
    );
  }
  const target = join(pageDir, clean);
  return checkFile(target).then(
    async (ok) => ok || (await exists(join(target, 'index.html'))),
  );
}

async function checkFile(path) {
  return exists(path);
}

async function main() {
  // 1. The build ran.
  if (!(await exists(join(OUT, 'index.html')))) {
    fail(
      'apps/site/out/index.html is missing — run `pnpm --filter @web3web4/privatic-site build`.',
    );
    return report();
  }

  const files = await walk(OUT);
  const htmlFiles = files.filter((f) => f.endsWith('.html'));
  const html = await Promise.all(
    htmlFiles.map(async (f) => ({
      path: f,
      source: await readFile(f, 'utf8'),
    })),
  );

  // 2. Headings.
  for (const { path, source } of html) {
    const name = relative(OUT, path);
    for (const attr of ['role', 'itemtype', 'tabindex']) {
      if (new RegExp(`${attr}=`, 'i').test(source)) {
        fail(
          `${name}: has a ${attr} attribute. Rely on native elements instead.`,
        );
      }
    }
    for (const el of ['section', 'article', 'aside', 'nav']) {
      const tags = [...source.matchAll(new RegExp(`<${el}[ >]`, 'gi'))].length;
      const labelled = [
        ...source.matchAll(
          new RegExp(`<${el}\\b[^>]*\\baria-(?:label|labelledby)=`, 'gi'),
        ),
      ].length;
      if (tags > labelled) {
        fail(
          `${name}: ${el} is used ${tags} times but labelled ${labelled} times. ` +
            'A generic region that is not announced is worse than no region.',
        );
      }
    }
    const level1 = [...source.matchAll(/<h1[\s>]/gi)].length;
    if (name === 'index.html' && level1 !== 1) {
      fail(
        `${name}: ${level1} top-level headings; the page must have exactly one.`,
      );
    }
    if (level1 > 1) fail(`${name}: ${level1} top-level headings.`);
  }

  // 3. Images have a size and a real description, and the file is on disk.
  const allHtml = html.map((h) => h.source).join('\n');
  const imgs = [...allHtml.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  if (imgs.length === 0) fail('No image on the page.');
  for (const tag of imgs) {
    const src = /src="([^"]*)"/.exec(tag)?.[1] ?? '';
    const alt = /alt="([^"]*)"/.exec(tag)?.[1];
    const width = Number(/width="(\d+)"/.exec(tag)?.[1] ?? 0);
    const height = Number(/height="(\d+)"/.exec(tag)?.[1] ?? 0);
    if (!src) fail(`Image tag without a source: ${tag.slice(0, 80)}`);
    if (alt === undefined || alt.trim() === '')
      fail(`${src}: no alternative text.`);
    if (alt && alt.length < 40) {
      fail(
        `${src}: alternative text is ${alt.length} characters. Describe what is on screen.`,
      );
    }
    if (width <= 0 || height <= 0)
      fail(`${src}: no explicit width and height.`);
    if (!(await resolvesInternally(src, OUT)))
      fail(`${src}: not present in the export.`);
  }

  // 4. Every internal link resolves inside the export.
  const seenLinks = new Set();
  for (const { path, source } of html) {
    const pageDir = path.slice(0, path.lastIndexOf('/'));
    for (const href of attributes(source, 'href')) {
      if (isHttp(href) || seenLinks.has(href)) continue;
      seenLinks.add(href);
      if (!(await resolvesInternally(href, pageDir))) {
        fail(
          `${relative(OUT, path)}: link ${href} does not resolve in the export.`,
        );
      }
    }
  }

  // 5. Every asset referenced from CSS exists.
  for (const f of files.filter((x) => x.endsWith('.css'))) {
    const css = await readFile(f, 'utf8');
    for (const url of attributes(css, 'src').concat(
      css.match(/url\((?!["']?data:)[^)]*\)/g) ?? [],
    )) {
      const ref = url
        .replace(/^url\(/, '')
        .replace(/\)$/, '')
        .trim()
        .replace(/^["']|["']$/g, '');
      if (isHttp(ref)) continue;
      const clean = ref.split('#')[0];
      if (!clean) continue;
      const target = clean.startsWith('/')
        ? join(OUT, clean)
        : join(OUT, clean);
      if (!(await checkFile(target))) {
        fail(`${relative(OUT, f)}: asset ${ref} is not in the export.`);
      }
    }
  }

  // 6. The source must not invite a copy-paste of an unpublished package.
  const source = await readFile(join(SITE, 'src/app/page.tsx'), 'utf8');
  for (const banned of [
    'npx privaticai',
    'npm i -g privaticai',
    'pnpm add privaticai',
  ]) {
    if (source.includes(banned)) {
      fail(
        `page.tsx tells the reader to run "${banned}"; privaticai is not on the npm registry.`,
      );
    }
  }

  // 7. External links: reported. GitHub rate-limits automated callers. The
  //    inlined server payload repeats the page's URLs with `\n` escapes, so a
  //    candidate containing a backslash is a fragment of that, not a link.
  const external = [
    ...new Set(
      (allHtml.match(/https?:\/\/[^"'()\s<>]+/g) ?? [])
        .map((u) => u.replace(/[\\.,;)]+$/, ''))
        .filter((u) => !u.includes('\\')),
    ),
  ].filter((u) => !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/.test(u));
  const checked = await Promise.all(
    external.map(async (url) => {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'user-agent': 'privatic-site-check (repository link health)',
        },
      }).catch(() => null);
      return { url, status: res?.status ?? 0 };
    }),
  );
  for (const { url, status } of checked.sort((a, b) =>
    a.url.localeCompare(b.url),
  )) {
    if (status >= 200 && status < 400) say(`ok  ${status}  ${url}`);
    else if (status >= 400 && status < 500) fail(`link ${status}  ${url}`);
    else warn(`unconfirmed ${status || 'no answer'}  ${url}`);
  }

  report();
}

function report() {
  for (const line of notes) console.log(line);
  for (const line of warnings) console.warn(`warning  ${line}`);
  for (const line of errors) console.error(`error    ${line}`);
  if (errors.length) {
    console.error(
      `\n${errors.length} problem(s). The site must not be published until they are fixed.`,
    );
    process.exitCode = 1;
  } else {
    console.log(
      `\nSite checks passed: ${warnings.length} warning(s). The export in apps/site/out is publishable.`,
    );
  }
}

main().catch((err) => {
  console.error(String(err?.stack ?? err));
  process.exitCode = 1;
});
