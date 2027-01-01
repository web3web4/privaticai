#!/usr/bin/env node
// The task-plans kanban as a local web page, for people. plans.mjs is the interface for agents.
// Every request calls the same functions as plans.mjs (lib/ops.mjs), so the page cannot disagree
// with the command line. Node 18+, no dependencies.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { exitCodeOf } from "./lib/errors.mjs";
import * as ops from "./lib/ops.mjs";
import { STATUSES, findRoot, isDir } from "./lib/tree.mjs";

const SELF = realpathSync(fileURLToPath(import.meta.url));
const ASSETS = join(dirname(SELF), "board");
const DEFAULT_PORT = 8765;
const LAST_PORT = 8775;
// Where a repository keeps the skill: vendored by consumers, or the source in web3web4/.github.
const SKILL_LIBS = [".agents/skills/task-plans/scripts/lib", "skills/task-plans/scripts/lib"];
// The only files the server sends: its own page. Nothing from the repository is ever served.
const FILES = {
  "/": ["index.html", "text/html"],
  "/board.css": ["board.css", "text/css"],
  "/app.mjs": ["app.mjs", "text/javascript"],
  "/view.mjs": ["view.mjs", "text/javascript"],
  "/markdown.mjs": ["markdown.mjs", "text/javascript"],
  "/markdown-it.mjs": ["markdown-it.mjs", "text/javascript"],
  "/purify.mjs": ["purify.mjs", "text/javascript"],
};
const MAX_BODY = 2 * 1024 * 1024;
const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const HELP = `board.mjs - the task-plans kanban as a local web page. Node 18+, no dependencies.

Usage:
  node board.mjs [--port N] [--wip N] [--name NAME] [--repo PATH]... [--no-scan]
  node board.mjs --add PATH | --remove PATH

Serves 127.0.0.1 only and prints the one URL that can write: the token after # is what lets
the page change anything. Without it the page is read-only. One board shows many repositories:
this one, its sibling folders that have task-plans/, every --repo and every remembered one.

  --port N       port to listen on (default 8765, else the next free one up to 8775;
                 0 lets the system choose)
  --wip N        work-in-progress limit for doing/; the column turns red above it
  --name NAME    who the board records as --by for new cards and moves
                 (default: git config user.name of each repository, else "person")
  --repo PATH    show this repository too; repeat for more
  --no-scan      do not show the sibling folders
  --add PATH     remember a repository in ~/.config/task-plans/repos, then exit
  --remove PATH  forget it, then exit

A repository whose task-plans skill differs from this board's is read-only on the page.
The page follows changes on disk by itself. Close it with Ctrl-C.`;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const STATUS_OF = { 1: 422, 2: 400, 3: 409 };

function readBody(req) {
  return new Promise((finish, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) reject(new HttpError(413, "Body too large."));
      else chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
        finish(body);
      } catch {
        reject(new HttpError(400, "Body must be a JSON object."));
      }
    });
    req.on("error", reject);
  });
}

// The page's values are checked for their type here; the rules about them live in ops.
function pick(body, spec) {
  const out = {};
  for (const [name, type] of Object.entries(spec)) {
    const value = body[name];
    const kind = type.replace("?", "");
    if (value === undefined || value === null) {
      if (!type.endsWith("?")) throw new HttpError(400, `${name} is required.`);
      continue;
    }
    const ok = kind === "int" ? Number.isInteger(value) : typeof value === kind;
    if (!ok) throw new HttpError(400, `${name} must be ${kind === "int" ? "a whole number" : `a ${kind}`}.`);
    out[name] = value;
  }
  return out;
}

function routes(list, { wip }) {
  const repos = () => ({ start: list[0].id, repos: list.map(summaryOf) });
  return {
    "GET /api/repos": repos,
    "GET /api/overview": () => ({
      repos: list.map((repo) => {
        const { writable, reason } = skillOf(repo.dir);
        try {
          return { id: repo.id, writable, reason, cards: ops.cards(repo.root, ["doing", "review"]) };
        } catch (error) {
          return { id: repo.id, writable, reason, cards: [], error: error.message };
        }
      }),
    }),
    "GET /api/board": (_q, repo) => ({
      cards: ops.cards(repo.root),
      categories: ops.categories(repo.root),
      notes: ops.notes(repo.root),
      version: ops.version(repo.root),
      wip,
      by: repo.by,
      repo: repo.id,
      ...skillOf(repo.dir),
    }),
    "GET /api/card": (q, { root }) => ops.show(root, q.get("path") ?? ""),
    "GET /api/stats": (q, { root }) => ops.stats(root, { days: q.has("days") ? Number(q.get("days")) : 30 }),
    "GET /api/check": (_q, { root }) => ops.check(root),
    "POST /api/new": (b, { root, by }) => {
      const p = pick(b, { category: "string", summary: "string", slug: "string?", priority: "string?", status: "string?", context: "string?" });
      return ops.create(root, { ...p, slug: p.slug || ops.slugify(p.summary), by });
    },
    "POST /api/move": (b, { root, by }) => {
      const p = pick(b, { path: "string", status: "string", category: "string?", before: "string?", after: "string?" });
      return ops.move(root, { ref: p.path, status: p.status, category: p.category, before: p.before, after: p.after, by });
    },
    "POST /api/order": (b, { root }) => {
      const p = pick(b, { path: "string", before: "string?", after: "string?", top: "boolean?", bottom: "boolean?" });
      return ops.order(root, { ref: p.path, before: p.before, after: p.after, top: p.top, bottom: p.bottom });
    },
    "POST /api/set": (b, { root }) => {
      const p = pick(b, { path: "string", priority: "string?", owner: "string?", reviewer: "string?", blocked: "string?", depends: "string?" });
      return ops.set(root, { ref: p.path, priority: p.priority, owner: p.owner, reviewer: p.reviewer, blocked: p.blocked, depends: p.depends });
    },
    "POST /api/edit": (b, { root }) => {
      const { path, sha, ...fields } = pick(b, { path: "string", sha: "string", summary: "string?", issue: "string?", pr: "string?" });
      return ops.edit(root, { ref: path, sha, fields });
    },
    "POST /api/step": (b, { root }) => {
      const p = pick(b, { path: "string", sha: "string", n: "int", state: "string" });
      return ops.step(root, { ref: p.path, sha: p.sha, n: p.n, state: p.state });
    },
    "POST /api/plan": (b, { root }) => {
      const p = pick(b, { path: "string", sha: "string", text: "string" });
      return ops.addPlanItem(root, { ref: p.path, sha: p.sha, text: p.text });
    },
    "POST /api/write": (b, { root }) => {
      const p = pick(b, { path: "string", sha: "string", content: "string" });
      return ops.write(root, { ref: p.path, sha: p.sha, content: p.content });
    },
    "POST /api/notes/add": (b, { root }) => ops.noteAdd(root, pick(b, { text: "string" })),
    "POST /api/notes/drop": (b, { root }) => ops.noteDrop(root, pick(b, { n: "int", sha: "string" })),
    "POST /api/notes/promote": (b, { root, by }) => {
      const p = pick(b, { n: "int", sha: "string", category: "string", summary: "string?", slug: "string?", priority: "string?", context: "string?" });
      return ops.notePromote(root, { ...p, by });
    },
  };
}

// Routes that read or write one repository; the rest answer about all of them.
const ACROSS = new Set(["GET /api/repos", "GET /api/overview"]);
// The endpoints whose answer the page feeds to `noteToken`. Every one of them must carry the verdict
// for the request's token, or the page would flip its own token state back and forth between the
// answers it reads. It tells the page whether its token was accepted, so a URL left over from an
// earlier board never shows write buttons that the next POST is about to refuse.
const REPORTS_TOKEN = new Set(["GET /api/board", "GET /api/repos", "GET /api/overview"]);

/** A hash of the rule files, so two copies of the skill compare equal only when their rules do. */
function libHash(dir) {
  if (!isDir(dir)) return null;
  const hash = createHash("sha256");
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".mjs")).sort()) hash.update(`${name}\0`).update(readFileSync(join(dir, name)));
  return hash.digest("hex");
}

const OWN_LIB = libHash(join(dirname(SELF), "lib"));

/**
 * Whether this board may write a repository. It writes with its own rules, so it writes only where
 * the repository's copy of the skill has the same rules. Read on every call: after `npx skills
 * update` the repository becomes writable without a restart.
 */
function skillOf(dir) {
  const hashes = SKILL_LIBS.map((path) => libHash(join(dir, path)));
  if (hashes.includes(OWN_LIB)) return { writable: true, reason: null };
  return {
    writable: false,
    reason: hashes.some(Boolean)
      ? "its task-plans skill differs from this board's: run npx skills update in it, or start the board from it"
      : "it has no task-plans skill with the board scripts",
  };
}

const counted = new Map();
// Counts for the picker, read again only when the repository's tree changed.
function summaryOf(repo) {
  const out = { id: repo.id, path: repo.dir, by: repo.by, ...skillOf(repo.dir) };
  try {
    out.version = ops.version(repo.root);
    const memo = counted.get(repo.root);
    if (memo?.version === out.version) out.counts = memo.counts;
    else {
      const open = ops.cards(repo.root, ["todo", "doing", "review"]);
      out.counts = { todo: 0, doing: 0, review: 0, blocked: open.filter((c) => c.blocked).length };
      for (const c of open) out.counts[c.status]++;
      counted.set(repo.root, { version: out.version, counts: out.counts });
    }
  } catch (error) {
    out.error = error.message;
  }
  return out;
}

/** Each root as a repository with an id the page uses: its folder name, made unique and URL-safe. */
function repositories(roots, name) {
  const seen = new Set();
  const list = [];
  for (const root of roots) {
    if (seen.has(root)) continue;
    seen.add(root);
    const dir = dirname(root);
    const base = basename(dir).replace(/[^A-Za-z0-9._-]/g, "-") || "repo";
    let id = base;
    for (let n = 2; list.some((r) => r.id === id); n++) id = `${base}-${n}`;
    list.push({ id, dir, root, by: name ?? gitName(dir) ?? "person" });
  }
  return list;
}

function send(res, status, payload, type = "application/json") {
  const body = type === "application/json" ? JSON.stringify(payload) : payload;
  res.writeHead(status, {
    "content-type": `${type}; charset=utf-8`,
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": POLICY,
    "referrer-policy": "no-referrer",
  });
  res.end(body);
}

/**
 * The request handler. Only the machine may talk to it, and only a request carrying the token
 * may write: the token sits in the URL fragment, which another site cannot read, so a cross-site
 * request cannot forge the header. Reading needs no token, which makes the bare URL read-only, and
 * the token changes at every start, so a tab left open from an earlier board is read-only too.
 * The page names a repository by id only; a path from a request never chooses which tree is read.
 */
export function createApp(roots, { token, wip = null, name = null } = {}) {
  const list = repositories([roots].flat(), name);
  if (!list.length) throw new Error("createApp needs at least one task-plans root.");
  const table = routes(list, { wip });
  const loopback = (req) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? "");
  async function handle(req, res) {
    if (!loopback(req)) return send(res, 403, { error: "This board answers 127.0.0.1 only." });
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch(error) {
      // Left uncaught, a path such as `//[` would end the process.
      return send(res, 400, { error: "Bad request." , details: error });
    }
    const asset = req.method === "GET" && FILES[url.pathname];
    if (asset) return send(res, 200, readFileSync(join(ASSETS, asset[0]), "utf8"), asset[1]);
    const key = `${req.method} ${url.pathname}`;
    const handler = table[key];
    if (!handler) return send(res, 404, { error: "Unknown endpoint." });
    // The token is fresh every start, so "no token in this URL" and "a token from an earlier board"
    // are different faults, and each says so.
    const tokenOk = Boolean(token) && req.headers["x-token"] === token;
    if (req.method === "POST" && !tokenOk) {
      const header = req.headers["x-token"];
      const error = !token
        ? "Read-only: this board was started without a token."
        : header === undefined || header === ""
          ? "Read-only: this URL has no token. Open the URL the terminal printed."
          : "Read-only: this URL's token is not the one this board printed. Open the URL the terminal printed.";
      return send(res, 403, { error });
    }
    try {
      const input = req.method === "POST" ? await readBody(req) : url.searchParams;
      const id = req.method === "POST" ? input.repo : input.get("repo");
      const repo = ACROSS.has(key) ? null : id === undefined || id === null || id === "" ? list[0] : list.find((r) => r.id === id);
      if (repo === undefined) throw new HttpError(404, `Unknown repository: ${id}`);
      if (repo && req.method === "POST") {
        const { writable, reason } = skillOf(repo.dir);
        if (!writable) throw new HttpError(403, `${repo.id} is read-only: ${reason}.`);
      }
      return send(res, 200, { ...(handler(input, repo) ?? {}), ...(REPORTS_TOKEN.has(key) ? { tokenOk } : {}) });
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      const code = exitCodeOf(error);
      return send(res, code === null ? 500 : STATUS_OF[code], { error: error.message });
    }
  }
  handle.repos = list.map((repo) => ({ ...repo, ...skillOf(repo.dir) }));
  return handle;
}

function gitName(cwd) {
  const result = spawnSync("git", ["config", "user.name"], { cwd, encoding: "utf8" });
  return result.status === 0 && result.stdout.trim() ? result.stdout.trim() : null;
}

function parseArgs(argv) {
  const options = { port: DEFAULT_PORT, portGiven: false, wip: null, name: null, repos: [], scan: true, add: null, remove: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--no-scan") {
      options.scan = false;
      continue;
    }
    const value = argv[++i];
    if (flag === "--port") {
      options.port = Number(value);
      options.portGiven = true;
      if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) {
        throw new Error("--port needs a number between 0 and 65535; 0 lets the system choose one.");
      }
    } else if (flag === "--wip") {
      options.wip = Number(value);
      if (!Number.isInteger(options.wip) || options.wip < 1) throw new Error("--wip needs a positive whole number.");
    } else if (flag === "--name") {
      if (!value || !value.trim()) throw new Error("--name needs a value.");
      options.name = value.trim();
    } else if (flag === "--repo" || flag === "--add" || flag === "--remove") {
      if (!value || value.startsWith("--")) throw new Error(`${flag} needs a path.`);
      if (flag === "--repo") options.repos.push(value);
      else options[flag.slice(2)] = value;
    } else {
      throw new Error(`Unknown option: ${flag}\nRun with --help for usage.`);
    }
  }
  return options;
}

function registryPath() {
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "task-plans", "repos");
}

function readRegistry() {
  const file = registryPath();
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

/** The task-plans root of the repository at or above `path`. */
function rootOf(path) {
  return findRoot(realpathSync(resolve(path)));
}

function hasTree(dir) {
  return STATUSES.some((status) => isDir(join(dir, "task-plans", status)));
}

/** Every folder directly inside `dir` with a task-plans tree; hidden folders are skipped. */
function scan(dir) {
  let names;
  try {
    names = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return names
    .filter((entry) => !entry.name.startsWith(".") && (entry.isDirectory() || entry.isSymbolicLink()))
    .map((entry) => join(dir, entry.name))
    .filter(hasTree)
    .map((path) => join(realpathSync(path), "task-plans"));
}

function editRegistry(options) {
  const file = registryPath();
  const lines = existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/).filter((line) => line.trim()) : [];
  if (options.add) {
    const dir = dirname(rootOf(options.add));
    if (lines.some((line) => line.trim() === dir)) console.log(`${dir} is already in ${file}`);
    else {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, [...lines, dir].join("\n") + "\n");
      console.log(`added ${dir} to ${file}`);
    }
    return 0;
  }
  const wanted = new Set([resolve(options.remove)]);
  if (existsSync(options.remove)) wanted.add(realpathSync(resolve(options.remove)));
  const kept = lines.filter((line) => !wanted.has(line.trim()));
  if (kept.length === lines.length) {
    console.error(`${options.remove} is not in ${file}.`);
    return 1;
  }
  writeFileSync(file, kept.length ? kept.join("\n") + "\n" : "");
  console.log(`removed ${options.remove} from ${file}`);
  return 0;
}

/**
 * The repositories, the one the board starts in first, then the others by name. A remembered
 * path that is gone is reported and skipped, not fatal: the folder may be on an unplugged disk.
 */
function gather(options) {
  const cwd = realpathSync(process.cwd());
  let start = null;
  try {
    start = findRoot(cwd);
  } catch {
    // Started outside any repository: the folder it started in is the one to scan.
  }
  const others = options.repos.map(rootOf);
  for (const path of readRegistry()) {
    try {
      others.push(rootOf(path));
    } catch {
      console.error(`skipped ${path} from ${registryPath()}: no task-plans/ there`);
    }
  }
  if (options.scan) others.push(...scan(start ? dirname(dirname(start)) : cwd));
  const rest = [...new Set(others)].filter((root) => root !== start).sort((a, b) => basename(dirname(a)).localeCompare(basename(dirname(b))));
  const roots = start ? [start, ...rest] : rest;
  if (!roots.length) findRoot(cwd);
  return roots;
}

function listen(server, options) {
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE" && !options.portGiven && options.port < LAST_PORT) {
      options.port++;
      server.listen(options.port, "127.0.0.1");
      return;
    }
    console.error(error.code === "EADDRINUSE" ? `Port ${options.port} is in use. Start with --port N.` : error.message);
    process.exitCode = 1;
  });
  server.listen(options.port, "127.0.0.1");
}

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  let options;
  let roots;
  try {
    options = parseArgs(argv);
    if (options.add || options.remove) return editRegistry(options);
    roots = gather(options);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  const token = randomBytes(16).toString("hex");
  const app = createApp(roots, { token, wip: options.wip, name: options.name });
  const server = createServer(app);
  server.on("listening", () => {
    const width = Math.max(...app.repos.map((r) => r.id.length));
    console.log(`task-plans board, ${app.repos.length} ${app.repos.length === 1 ? "repository" : "repositories"}:`);
    for (const r of app.repos) console.log(`  ${r.id.padEnd(width)}  ${r.dir}  as "${r.by}"${r.writable ? "" : `  read-only: ${r.reason}`}`);
    console.log(`open  http://127.0.0.1:${server.address().port}/#${token}`);
    console.log("Ctrl-C to stop.");
  });
  listen(server, options);
  process.on("SIGINT", () => server.close(() => process.exit(0)));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === SELF) {
  process.exitCode = main(process.argv.slice(2));
}
