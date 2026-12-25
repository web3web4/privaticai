// The task-plans folders: where the root is, which artifacts exist, and how a reference names one.
// The folder is the status. Nothing here writes.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { UsageError } from "./errors.mjs";

export const STATUSES = ["todo", "doing", "review", "done"];
export const DEFERRED = "deferred";
// Every column a card can be in, in the order work flows through them.
export const COLUMNS = [...STATUSES, DEFERRED];
// One open artifact per slug. A deferred one is parked, so it does not hold its slug.
export const OPEN = new Set(["todo", "doing", "review"]);
// An artifact in these folders claims to be finished, so it must say what was done.
export const NEEDS_OUTCOME = new Set(["review", "done"]);
export const NAME = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const CARD_DATA_DIR = "card-data";
export const NOTES_FILE = "notes.md";

export function isDir(path) {
  return existsSync(path) && statSync(path).isDirectory();
}

export function entries(dir) {
  return readdirSync(dir, { withFileTypes: true }).filter((entry) => !entry.name.startsWith("."));
}

export function findRoot(from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "task-plans");
    if (STATUSES.some((status) => isDir(join(candidate, status)))) return candidate;
    if (dirname(dir) === dir) {
      throw new UsageError("No task-plans/ folder with todo/, doing/, review/ or done/ in this directory or any parent.");
    }
  }
}

/** A path as the scripts print it: relative to the repository, with `/`. */
export function rel(root, path) {
  return relative(dirname(root), path).split(sep).join("/");
}

export function folderOf(root, status, category) {
  return status === DEFERRED ? join(root, "todo", DEFERRED) : join(root, status, category);
}

export function readText(path) {
  const bytes = readFileSync(path);
  const text = bytes.toString("utf8");
  return { text, sha: shaOf(bytes), eol: /\r?\n/.exec(text)?.[0] ?? "\n" };
}

export function shaOf(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function collect(root) {
  const artifacts = [];
  const strays = [];
  const categories = new Set();
  const addFiles = (status, category, dir) => {
    for (const entry of entries(dir)) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) strays.push({ path, message: "folder inside a category folder; artifacts sit directly in it" });
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const match = NAME.exec(entry.name);
      artifacts.push({ status, category, file: entry.name, path, slug: match ? match[6] : entry.name.replace(/\.md$/, "") });
    }
  };
  for (const status of STATUSES) {
    const statusDir = join(root, status);
    if (!isDir(statusDir)) continue;
    for (const entry of entries(statusDir)) {
      const path = join(statusDir, entry.name);
      const projectFile = status === "todo" && entry.name === NOTES_FILE;
      if (entry.isFile() && entry.name.endsWith(".md") && !projectFile) strays.push({ path, message: "not inside a category folder" });
      if (!entry.isDirectory()) continue;
      if (status === "todo" && entry.name === DEFERRED) {
        addFiles(DEFERRED, null, path);
      } else {
        categories.add(entry.name);
        addFiles(status, entry.name, path);
      }
    }
  }
  return { artifacts, strays, categories };
}

// A reference is a path (from the working folder or the repository), a file name, or the slug of
// an artifact not yet done. Paths come first, so a path that happens to look like a slug still works.
export function findArtifact(root, ref, artifacts = collect(root).artifacts) {
  if (typeof ref !== "string" || !ref.trim()) throw new UsageError("Name an artifact: a path, a file name, or an open slug.");
  const wanted = ref.trim();
  // Only a file counts as a path, so a slug that happens to name a folder (`docs`) is still a slug.
  const paths = [resolve(wanted), resolve(dirname(root), wanted)].filter((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  // The same relative path can exist in the working folder's repository and in this one.
  for (const path of paths) {
    const real = realpathSync(path);
    const found = artifacts.find((a) => realpathSync(a.path) === real);
    if (found) return found;
  }
  if (paths.length) throw new UsageError(`Not an artifact under ${rel(root, root)}/: ${ref}`);
  const byFile = artifacts.filter((a) => a.file === wanted || a.file === `${wanted}.md`);
  if (byFile.length === 1) return byFile[0];
  const bySlug = artifacts.filter((a) => a.slug === wanted && a.status !== "done");
  if (bySlug.length === 1) return bySlug[0];
  const many = byFile.length > 1 ? byFile : bySlug;
  if (many.length > 1) throw new UsageError(`"${ref}" names ${many.length} artifacts: ${many.map((a) => rel(root, a.path)).join(", ")}`);
  throw new UsageError(`No artifact matches "${ref}". Use a path, a file name, or the slug of an artifact not yet done.`);
}
