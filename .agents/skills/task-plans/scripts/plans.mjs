#!/usr/bin/env node
// Lists, creates and checks task-plans artifacts. Node 18+, no dependencies.
// Behaviour is documented in the task-plans skill (web3web4/.github, skills/task-plans/SKILL.md).
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const STATUSES = ["todo", "doing", "done"];
const DEFERRED = "deferred";
const PROJECT_FILES = new Set(["backlog.md", "scratch.md"]);
const NAME = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OPEN = new Set(["todo", "doing"]);
const PLACEHOLDER = /^\[.*\]$/;
const STATUS_LINE =
  /^\s*(?:\*\*status:\*\*|\*\*status\*\*:|status:)\s*[*_]*\s*(?:to ?do|doing|done|complete|completed|in[ -]progress|pending|planned|open|closed|blocked|deferred|draft|wip|finished|abandoned|cancell?ed|active|ongoing)\b/i;
const SUMMARY_WIDTH = 110;
// <status>/<category>/<artifact file name>, as cited in any Markdown file, absolute or relative.
const REFERENCE = /(?<![\w-])(?:todo|doing|done)\/[a-z0-9]+(?:-[a-z0-9]+)*\/(\d{4}-\d{2}-\d{2}-\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*\.md)/g;
const SKIPPED_FOLDERS = new Set(["node_modules"]);

const HELP = `plans.mjs - list, create and check task-plans artifacts. Run it anywhere inside the repository.

Usage:
  node plans.mjs [list] [todo|doing|done|deferred]... [-n N]
  node plans.mjs new <category> <slug> --summary TEXT --by MODEL [--todo]
  node plans.mjs check [FILE]...

list   One line per artifact, newest first: path, then summary. Default: todo and doing
       (todo/deferred/ only when asked). -n N keeps the N newest of each. Not a source of work.
new    Writes <status>/<category>/YYYY-MM-DD-HHmm-<slug>.md from the template, in doing/
       (or todo/ with --todo), and prints its path. The category must already exist under
       todo/, doing/ or done/. Refuses a slug that is already open in todo/ or doing/.
check  Reports artifacts that break the template: file name, folder, frontmatter, a status
       written inside the file, a done/ artifact without an Outcome, a file left behind by a
       copy, a task open twice. Also any Markdown file in the repository that still names an
       artifact's old folder. With FILE, reports only those artifacts and the paths to them.

Exit codes:
  0  done
  1  check found problems, or new refused
  2  bad arguments, or no task-plans/ folder found`;

class UsageError extends Error {}

function findRoot(from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "task-plans");
    if (STATUSES.some((status) => isDir(join(candidate, status)))) return candidate;
    if (dirname(dir) === dir) throw new UsageError("No task-plans/ folder with todo/, doing/ or done/ in this directory or any parent.");
  }
}

function show(root, path) {
  return relative(dirname(root), path).split(sep).join("/");
}

function isDir(path) {
  return existsSync(path) && statSync(path).isDirectory();
}

function entries(dir) {
  return readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith("."));
}

function collect(root) {
  const artifacts = [];
  const strays = [];
  const categories = new Set();
  const addFiles = (status, dir) => {
    for (const entry of entries(dir)) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) strays.push({ path, message: "folder inside a category folder; artifacts sit directly in it" });
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const match = NAME.exec(entry.name);
      artifacts.push({ status, file: entry.name, path, slug: match ? match[6] : entry.name.replace(/\.md$/, "") });
    }
  };
  for (const status of STATUSES) {
    const statusDir = join(root, status);
    if (!isDir(statusDir)) continue;
    for (const entry of entries(statusDir)) {
      const path = join(statusDir, entry.name);
      if (entry.isFile() && entry.name.endsWith(".md") && !PROJECT_FILES.has(entry.name)) {
        strays.push({ path, message: "not inside a category folder" });
      }
      if (!entry.isDirectory()) continue;
      if (status === "todo" && entry.name === DEFERRED) {
        addFiles(DEFERRED, path);
      } else {
        categories.add(entry.name);
        addFiles(status, path);
      }
    }
  }
  return { artifacts, strays, categories };
}

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (field) fields[field[1]] = unquote(field[2].trim());
  }
  return fields;
}

function badQuoting(value) {
  if (!value.startsWith("'")) return false;
  return value.length < 2 || !value.endsWith("'") || value.slice(1, -1).replace(/''/g, "").includes("'");
}

function rawFrontmatter(text) {
  return /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1].split(/\r?\n/) ?? [];
}

function unquote(value) {
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return value;
}

// Blanks fenced code, so a `# comment` in a shell block is never read as a heading.
function prose(text) {
  let fence = null;
  return text.split(/\r?\n/).map((line) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      return "";
    }
    if (marker) {
      fence = marker;
      return "";
    }
    return line;
  });
}

function section(text, heading, stop = /^## /) {
  const lines = prose(text);
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start === -1) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line) || stop.test(line)) break;
    body.push(line);
  }
  return body;
}

function summaryOf(text) {
  const fromFrontmatter = frontmatter(text)?.summary;
  if (fromFrontmatter) return fromFrontmatter;
  const title = prose(text).map((line) => /^# (.+)$/.exec(line)).find(Boolean);
  if (title) return title[1].trim();
  const paragraph = [];
  for (const line of section(text, "Context") ?? []) {
    if (line.trim()) paragraph.push(line.trim());
    else if (paragraph.length) break;
  }
  const joined = paragraph.join(" ");
  return /^.+?[.!?](?=\s|$)/.exec(joined)?.[0] ?? joined;
}

function clip(text) {
  return text.length > SUMMARY_WIDTH ? `${text.slice(0, SUMMARY_WIDTH - 1)}…` : text;
}

function list(root, args) {
  const statuses = [];
  let limit = Infinity;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-n") {
      limit = Number(args[++i]);
      if (!Number.isInteger(limit) || limit < 1) throw new UsageError("-n needs a positive whole number.");
    } else if (STATUSES.includes(args[i]) || args[i] === DEFERRED) {
      statuses.push(args[i]);
    } else {
      throw new UsageError(`Unknown argument for list: ${args[i]}`);
    }
  }
  const { artifacts } = collect(root);
  for (const status of statuses.length ? statuses : ["todo", "doing"]) {
    const rows = artifacts
      .filter((a) => a.status === status)
      .sort((a, b) => b.file.localeCompare(a.file))
      .slice(0, limit);
    const folder = status === DEFERRED ? join(root, "todo", DEFERRED) : join(root, status);
    if (!rows.length) console.log(`${show(root, folder)}/  (none)`);
    for (const a of rows) {
      const summary = clip(summaryOf(readFileSync(a.path, "utf8")));
      console.log(`${show(root, a.path)}${summary ? `  ${summary}` : ""}`);
    }
  }
  return 0;
}

function timestamp(now) {
  const pad = (n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return { file: `${day}-${pad(now.getHours())}${pad(now.getMinutes())}`, text: `${day} ${pad(now.getHours())}:${pad(now.getMinutes())}` };
}

// Double quotes only when they avoid escaping, which is also the form Prettier writes.
function yamlString(value) {
  if (value.includes("'") && !/["\\]/.test(value)) return `"${value}"`;
  return `'${value.replace(/'/g, "''")}'`;
}

function create(root, args) {
  const positional = [];
  const options = { todo: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--todo") options.todo = true;
    else if (arg === "--summary" || arg === "--by") {
      const value = args[++i];
      if (!value || !value.trim()) throw new UsageError(`${arg} needs a value.`);
      options[arg.slice(2)] = value.trim();
    } else if (arg.startsWith("-")) throw new UsageError(`Unknown option for new: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length !== 2) throw new UsageError("new needs exactly <category> and <slug>.");
  const [category, slug] = positional;
  if (!SLUG.test(slug)) throw new UsageError(`Slug must be lowercase words joined by hyphens: ${slug}`);
  if (!options.summary) throw new UsageError("new needs --summary: one line that says what the task is.");
  if (/[\r\n]/.test(options.summary)) throw new UsageError("--summary must be one line.");
  if (!options.by) throw new UsageError("new needs --by: your model name and version.");

  const status = options.todo ? "todo" : "doing";
  const { artifacts, categories } = collect(root);
  if (!categories.has(category)) {
    const known = [...categories].sort().join(", ") || "none";
    throw new UsageError(
      `Unknown category "${category}". Categories here: ${known}. If AGENTS.md names a new one, create task-plans/todo/${category}/ first.`,
    );
  }
  const folder = join(root, status, category);
  // Git does not keep empty folders, so a fresh clone can lack this one.
  mkdirSync(folder, { recursive: true });
  const open = artifacts.find((a) => OPEN.has(a.status) && a.slug === slug);
  if (open) {
    console.error(`"${slug}" is already open: ${show(root, open.path)}. One task, one artifact.`);
    return 1;
  }

  const now = timestamp(new Date());
  const path = join(folder, `${now.file}-${slug}.md`);
  const body = [
    "---",
    `created: ${now.text}`,
    `created_by: ${yamlString(options.by)}`,
    `summary: ${yamlString(options.summary)}`,
    "issue:",
    "pr:",
    "---",
    "",
    "## Context",
    "",
    "[Concisely: why this task exists]",
    "",
    "## Plan",
    "",
    "- [ ] Step 1",
    "",
    "---",
    "",
    "## Outcome",
    "",
    "[What was done and why, concisely. Filled when the work moves to done/]",
    "",
  ].join("\n");
  try {
    writeFileSync(path, body, { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    console.error(`${show(root, path)} already exists.`);
    return 1;
  }
  console.log(show(root, path));
  return 0;
}

function markdownFiles(dir, found = []) {
  for (const entry of entries(dir).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) markdownFiles(path, found);
    else if (entry.isFile() && entry.name.endsWith(".md")) found.push(path);
  }
  return found;
}

// A move changes the folder, so every path that names the old folder is wrong.
// A file name that is not an artifact here (another repository's) is skipped.
function stalePaths(root, artifacts) {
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

function check(root, files) {
  const { artifacts, strays } = collect(root);
  const problems = [];
  const report = (path, message) => problems.push({ path, line: `${show(root, path)}: ${message}` });

  for (const stray of strays) report(stray.path, stray.message);
  const byFile = new Map();
  const openBySlug = new Map();
  for (const a of artifacts) {
    const text = readFileSync(a.path, "utf8");
    if (!NAME.test(a.file)) report(a.path, "file name is not YYYY-MM-DD-HHmm-<lowercase-slug>.md");
    const fields = frontmatter(text);
    if (!fields) report(a.path, "no frontmatter block");
    else if (!fields.created) report(a.path, "frontmatter has no created: date");
    for (const line of rawFrontmatter(text)) {
      const field = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
      if (field && badQuoting(field[2].trim())) report(a.path, `frontmatter ${field[1]}: is not valid YAML; inside '…' write each ' as ''`);
    }
    if ((fields && "status" in fields) || prose(text).some((line) => STATUS_LINE.test(line))) {
      report(a.path, "status is written inside the file; the folder is the status");
    }
    if (a.status === "done") {
      const outcome = section(text, "Outcome", /^###\s+Notes\b/i);
      const written = outcome?.some((line) => line.trim() && !line.startsWith("#") && !PLACEHOLDER.test(line.trim()));
      if (!written) report(a.path, "in done/ without a filled ## Outcome");
    }
    byFile.set(a.file, [...(byFile.get(a.file) ?? []), a]);
    if (OPEN.has(a.status)) openBySlug.set(a.slug, [...(openBySlug.get(a.slug) ?? []), a]);
  }
  for (const group of byFile.values()) {
    if (group.length > 1) for (const a of group) report(a.path, `the same file is in ${group.length} folders; move it, never copy it`);
  }
  for (const [slug, group] of openBySlug) {
    if (group.length > 1) for (const a of group) report(a.path, `"${slug}" is open ${group.length} times; one task, one artifact`);
  }
  for (const s of stalePaths(root, artifacts)) {
    problems.push({ path: s.path, about: s.target, line: `${show(root, s.path)}:${s.line}: names ${s.cited}; the artifact is now ${show(root, s.target)}` });
  }

  let shown = problems;
  let scope = artifacts.length;
  if (files.length) {
    const locate = (file) => {
      const found = [resolve(file), resolve(dirname(root), file)].find((path) => existsSync(path));
      return found ? realpathSync(found) : resolve(file);
    };
    const wanted = new Set(files.map(locate));
    const known = new Set([...artifacts.map((a) => a.path), ...strays.map((s) => s.path)]);
    for (const file of wanted) if (!known.has(file)) throw new UsageError(`Not an artifact under ${show(root, root)}/: ${file}`);
    shown = problems.filter((p) => wanted.has(p.path) || wanted.has(p.about));
    scope = wanted.size;
  }
  for (const p of shown) console.log(p.line);
  console.log(shown.length ? `${shown.length} problem(s) in ${scope} artifact(s)` : `OK  ${scope} artifact(s)`);
  return shown.length ? 1 : 0;
}

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const root = findRoot(realpathSync(process.cwd()));
  const [command, ...rest] = argv;
  if (command === "new") return create(root, rest);
  if (command === "check") return check(root, rest);
  return list(root, command === "list" ? rest : argv);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(`${error.message}\nRun with --help for usage.`);
  process.exitCode = 2;
}
