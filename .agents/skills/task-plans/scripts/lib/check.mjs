// The rules for the whole tree. `check` prints what this returns; CI runs it in every consumer.
import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileProblems, placeholderProblems } from "./markdown.mjs";
import { readState, statePath } from "./state.mjs";
import { OPEN, collect, entries, rel } from "./tree.mjs";

// <status>/<category>/<artifact file name>, as cited in any Markdown file, absolute or relative.
const REFERENCE = /(?<![\w-])(?:todo|doing|review|done)\/[a-z0-9]+(?:-[a-z0-9]+)*\/(\d{4}-\d{2}-\d{2}-\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md)/g;
const SKIPPED_FOLDERS = new Set(["node_modules"]);

function markdownFiles(dir, found = []) {
  for (const entry of entries(dir).sort((a, b) => a.name.localeCompare(b.name))) {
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
    readFileSync(path, "utf8")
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

  const state = readState(root);
  const where = statePath(root);
  for (const p of state.problems) {
    const about = p.card && byFile.get(p.card)?.[0]?.path;
    problems.push({ path: where, about, line: `${rel(root, where)}${p.card ? `: ${p.card}` : ""}: ${p.message}` });
  }
  for (const [file, entry] of state.entries) {
    const about = byFile.get(file)?.[0]?.path;
    if (!about) {
      problems.push({ path: where, line: `${rel(root, where)}: ${file} is not an artifact; remove its entry or restore the file` });
      continue;
    }
    for (const dep of Array.isArray(entry.depends) ? entry.depends : []) {
      if (!byFile.has(dep)) problems.push({ path: where, about, line: `${rel(root, where)}: ${file} depends on ${dep}, which is not an artifact` });
      if (dep === file) problems.push({ path: where, about, line: `${rel(root, where)}: ${file} depends on itself` });
    }
  }

  for (const s of stalePaths(root, artifacts)) problems.push({ path: s.path, about: s.target, line: staleLine(root, s) });
  return { problems, artifacts, strays };
}
