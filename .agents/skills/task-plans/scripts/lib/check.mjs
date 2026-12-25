// The rules for the whole tree. `check` prints what this returns; CI runs it in every consumer.
import { readFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { fileProblems, placeholderProblems } from "./markdown.mjs";
import { cardDataFiles, readCardData } from "./card-data.mjs";
import { OPEN, collect, entries, rel } from "./tree.mjs";

// <status>/<category>/<artifact file name>, as cited in any Markdown file, absolute or relative.
const REFERENCE = /(?<![\w-])(?:todo|doing|review|done)\/[a-z0-9]+(?:-[a-z0-9]+)*\/(\d{4}-\d{2}-\d{2}-\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md)/g;
const SKIPPED_FOLDERS = new Set(["node_modules"]);

// A folder or file that cannot be read (a database's data directory) or vanishes during the scan
// (build output) is left out: the scan must not fail a move that has already happened.
function readable(read, missing) {
  try {
    return read();
  } catch (error) {
    if (["EACCES", "EPERM", "ENOENT"].includes(error.code)) return missing;
    throw error;
  }
}

function markdownFiles(dir, found = []) {
  for (const entry of readable(() => entries(dir), []).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) markdownFiles(path, found);
    else if (entry.isFile() && entry.name.endsWith(".md")) found.push(path);
  }
  return found;
}

// A move changes the folder, so every path that names the old folder is wrong. A file name that
// is not an artifact here (another repository's) is skipped.
export function stalePaths(root, artifacts) {
  const byFile = new Map();
  for (const a of artifacts) byFile.set(a.file, [...(byFile.get(a.file) ?? []), a]);
  const stale = [];
  for (const path of markdownFiles(dirname(root))) {
    readable(() => readFileSync(path, "utf8"), "")
      .split(/\r?\n/)
      .forEach((text, index) => {
        for (const match of text.matchAll(REFERENCE)) {
          const targets = byFile.get(match[1]) ?? [];
          const current = targets.map((a) => relative(root, a.path).split(sep).join("/"));
          if (!targets.length || current.includes(match[0])) continue;
          stale.push({ path, line: index + 1, cited: match[0], target: targets[0].path });
        }
      });
  }
  return stale;
}

export function staleLine(root, s) {
  return `${rel(root, s.path)}:${s.line}: names ${s.cited}; the artifact is now ${rel(root, s.target)}`;
}

/** Every problem in the tree: `{ path, about?, line }`, where `about` is the artifact a problem concerns. */
export function checkTree(root) {
  const { artifacts, strays } = collect(root);
  const problems = [];
  const report = (path, message, about) => problems.push({ path, about, line: `${rel(root, path)}: ${message}` });

  for (const stray of strays) report(stray.path, stray.message);
  const byFile = new Map();
  const openBySlug = new Map();
  for (const a of artifacts) {
    const text = readFileSync(a.path, "utf8");
    if (!/^\d{4}-\d{2}-\d{2}-\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(a.file)) {
      report(a.path, "file name is not YYYY-MM-DD-HHmm-<lowercase-slug>.md");
    }
    for (const message of [...fileProblems(text, a.status), ...placeholderProblems(text, a.status)]) report(a.path, message);
    byFile.set(a.file, [...(byFile.get(a.file) ?? []), a]);
    if (OPEN.has(a.status)) openBySlug.set(a.slug, [...(openBySlug.get(a.slug) ?? []), a]);
  }
  for (const group of byFile.values()) {
    if (group.length > 1) for (const a of group) report(a.path, `the same file is in ${group.length} folders; move it, never copy it`);
  }
  for (const [slug, group] of openBySlug) {
    if (group.length > 1) for (const a of group) report(a.path, `"${slug}" is open ${group.length} times; one task, one artifact`);
  }

  const data = readCardData(root);
  for (const p of data.problems) report(p.path, p.message, p.card && byFile.get(p.card)?.[0]?.path);
  for (const path of cardDataFiles(root)) {
    const file = `${basename(path, ".json")}.md`;
    const about = byFile.get(file)?.[0]?.path;
    if (!about) {
      report(path, `${file} is not an artifact; delete this file or restore the artifact`);
      continue;
    }
    const depends = data.entries.get(file)?.depends;
    for (const dep of Array.isArray(depends) ? depends : []) {
      if (!byFile.has(dep)) report(path, `depends on ${dep}, which is not an artifact`, about);
      if (dep === file) report(path, "depends on itself", about);
    }
  }

  for (const s of stalePaths(root, artifacts)) problems.push({ path: s.path, about: s.target, line: staleLine(root, s) });
  return { problems, artifacts, strays };
}
