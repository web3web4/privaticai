#!/usr/bin/env node
// The task-plans kanban on the command line: the interface for agents. Node 18+, no dependencies.
// The rules live in lib/; this file parses arguments, prints, and sets the exit code.
// The process is documented in the task-plans skill (web3web4/.github, skills/task-plans/SKILL.md).
import { readFileSync, realpathSync } from "node:fs";
import { UsageError, exitCodeOf } from "./lib/errors.mjs";
import { clip } from "./lib/markdown.mjs";
import * as ops from "./lib/ops.mjs";
import { formatActivity, formatStats } from "./lib/stats.mjs";
import { COLUMNS, NOTES_FILE, findRoot } from "./lib/tree.mjs";

const HELP = `plans.mjs - the task-plans kanban: list, create, move, order and check artifacts. Node 18+.

  plans.mjs [list] [todo|doing|review|done|deferred]... [-n N] [--json]   default: todo doing review
  plans.mjs show CARD                      one card as JSON: fields, card data, steps, content, sha
  plans.mjs new CATEGORY SLUG --summary TEXT --by NAME [--todo] [--priority LEVEL] [--context TEXT]
  plans.mjs move CARD STATUS [--category NAME] [--by NAME]
  plans.mjs set CARD [--priority LEVEL|none] [--owner N] [--reviewer N] [--blocked WHY] [--depends CARD,..]
  plans.mjs order CARD --before CARD | --after CARD | --top | --bottom
  plans.mjs edit CARD [--summary TEXT] [--issue N] [--pr N] [--sha HEX]
  plans.mjs step CARD N [done|open] [--sha HEX]      plans.mjs step CARD add TEXT [--sha HEX]
  plans.mjs write CARD --sha HEX < FILE    replace the whole file
  plans.mjs next [todo|review] [--by NAME] [--claim] [--resume] [--category NAME] [--json]
  plans.mjs stats [--days N] [--json]      plans.mjs log [-n N] [--json]   the latest moves, by whom
  plans.mjs notes [--json] | notes add TEXT | notes drop N [--sha HEX]
  plans.mjs notes promote N CATEGORY --by NAME [--summary TEXT] [--priority LEVEL] [--sha HEX]
  plans.mjs check [CARD]...

CARD: a path, a file name, or the slug of an artifact not yet done. LEVEL: critical, high, medium or low.
Card data (priority, order, owner, blocked, depends, moves) is in task-plans/card-data/; only this script writes it.
move refuses review/ and done/ until ## Outcome is filled and Context and Plan hold no template text; it clears blocked entering review/ or done/ and leaving review/.
An empty value clears a field. next: offers the card your session already holds, else the top ready one; --claim
takes it in one locked step; --resume takes over one held under your --by after a restart. review skips your work.

Exit codes: 0 done   1 refused or a problem found (nothing written), or stale paths after a move
            2 bad arguments, or no task-plans/ folder   3 the file changed since --sha; nothing written`;

// The usage line for a command comes from HELP, so the two cannot disagree.
function usageOf(name) {
  const word = name.split(" ")[0];
  const found = HELP.split("\n").filter((line) => line.trimStart().startsWith(`plans.mjs ${word}`));
  return found.length ? `\nUsage:\n${found.join("\n")}` : "";
}

function parse(args, { values = [], flags = [], min = 0, max = Infinity, name }) {
  const options = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const key = arg === "-n" ? "n" : arg.startsWith("--") ? arg.slice(2) : null;
    if (key === null) {
      positional.push(arg);
    } else if (flags.includes(key)) {
      options[key] = true;
    } else if (values.includes(key)) {
      const value = args[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${arg} needs a value.`);
      options[key] = value;
    } else {
      throw new UsageError(`Unknown option for ${name}: ${arg}`);
    }
  }
  if (positional.length < min || positional.length > max) {
    throw new UsageError(`${min === max ? `${name} needs exactly ${min} argument(s).` : `${name} needs ${min} to ${max} argument(s).`}${usageOf(name)}`);
  }
  return { options, positional };
}

function whole(value, flag) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`${flag} needs a positive whole number.`);
  return n;
}

const json = (value) => console.log(JSON.stringify(value, null, 2));

// Reads go on past unreadable card data, so say that the output may be missing some of it.
function warnAboutData(root) {
  const count = ops.dataProblems(root);
  if (count) console.error(`warning: card data has ${count} problem(s), so priorities, owners or blocks may be missing here. Run: plans.mjs check`);
}

// The harness's session id, when it sets one. All that are set are joined: an agent started from
// another agent's shell inherits the outer one's variable.
const SESSION =
  ["COPILOT_AGENT_SESSION_ID", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"]
    .map((name) => process.env[name])
    .filter(Boolean)
    .join("+") || undefined;

function marks(card) {
  const out = [];
  if (card.priority) out.push(`[${card.priority}]`);
  if (card.blocked) out.push("[blocked]");
  if (card.waitingOn?.length) out.push("[waiting]");
  if (card.owner) out.push(`@${card.owner}`);
  if (card.reviewer) out.push(`reviewer:@${card.reviewer}`);
  return out.join(" ");
}

const commands = {
  list(root, args) {
    const { options, positional } = parse(args, { values: ["n"], flags: ["json"], name: "list" });
    for (const status of positional) if (!COLUMNS.includes(status)) throw new UsageError(`Unknown argument for list: ${status}`);
    const statuses = positional.length ? positional : ["todo", "doing", "review"];
    const limit = options.n === undefined ? Infinity : whole(options.n, "-n");
    const all = ops.cards(root, statuses);
    warnAboutData(root);
    const rows = statuses.flatMap((s) => all.filter((c) => c.status === s).slice(0, limit));
    if (options.json) {
      json(rows);
      return 0;
    }
    for (const status of statuses) {
      const mine = rows.filter((c) => c.status === status);
      if (!mine.length) console.log(`task-plans/${status === "deferred" ? "todo/deferred" : status}/  (none)`);
      for (const card of mine) console.log([card.path, marks(card), clip(card.summary)].filter(Boolean).join("  "));
    }
    return 0;
  },
  show(root, args) {
    const { positional } = parse(args, { min: 1, max: 1, name: "show" });
    json(ops.show(root, positional[0]));
    warnAboutData(root);
    return 0;
  },
  new(root, args) {
    const { options, positional } = parse(args, { values: ["summary", "by", "priority", "context"], flags: ["todo"], min: 2, max: 2, name: "new" });
    if (!options.summary) throw new UsageError("new needs --summary: one line that says what the task is.");
    if (!options.by) throw new UsageError("new needs --by: your model name and version.");
    const [category, slug] = positional;
    const made = ops.create(root, { category, slug, ...options, session: SESSION, status: options.todo ? "todo" : "doing" });
    console.log(made.path);
    return 0;
  },
  move(root, args) {
    const { options, positional } = parse(args, { values: ["category", "by"], min: 2, max: 2, name: "move" });
    const result = ops.move(root, { ref: positional[0], status: positional[1], ...options, session: SESSION });
    if (result.unchanged) {
      console.log(`${result.from} is already there${result.owner ? `, held by ${result.owner}` : ""}.`);
      return 0;
    }
    console.log(`${result.from} -> ${result.to}`);
    for (const line of result.stale) console.log(line);
    if (!result.stale.length) return 0;
    console.log(`${result.stale.length} path(s) still name the old folder. Fix them; the move stands.`);
    return 1;
  },
  set(root, args) {
    const { options, positional } = parse(args, { values: ["priority", "owner", "reviewer", "blocked", "depends"], min: 1, max: 1, name: "set" });
    const result = ops.set(root, { ref: positional[0], ...options });
    const { path, ...fields } = result;
    const shown = ["priority", "owner", "reviewer", "blocked", "depends", "rank"].map((k) => `${k}=${[fields[k] ?? ""].flat().join(",") || "-"}`);
    console.log(`${path}  ${shown.join("  ")}`);
    return 0;
  },
  order(root, args) {
    const { options, positional } = parse(args, { values: ["before", "after"], flags: ["top", "bottom"], min: 1, max: 1, name: "order" });
    const r = ops.order(root, { ref: positional[0], ...options });
    console.log(`${r.path}  ${r.position} of ${r.of}${r.priority ? `  ${r.priority}` : ""}`);
    return 0;
  },
  edit(root, args) {
    const { options, positional } = parse(args, { values: ["summary", "issue", "pr", "sha"], min: 1, max: 1, name: "edit" });
    const { sha, ...fields } = options;
    const r = ops.edit(root, { ref: positional[0], fields, sha });
    console.log(`${r.path}  ${Object.entries(r.fields).map(([k, v]) => `${k}=${v || "(empty)"}`).join("  ")}`);
    return 0;
  },
  step(root, args) {
    const { options, positional } = parse(args, { values: ["sha"], min: 2, max: 3, name: "step" });
    const [ref, what, rest] = positional;
    if (what === "add") {
      if (!rest) throw new UsageError("step CARD add needs the text of the new item.");
      const r = ops.addPlanItem(root, { ref, text: rest, sha: options.sha });
      console.log(`${r.n}  added  ${r.text}`);
      return 0;
    }
    const r = ops.step(root, { ref, n: Number(what), state: rest, sha: options.sha });
    const state = r.done ? "done" : "open";
    console.log(`${r.n}  ${!r.changed && rest ? `is already ${state}` : state}  ${r.text}`);
    return 0;
  },
  write(root, args) {
    const { options, positional } = parse(args, { values: ["sha"], min: 1, max: 1, name: "write" });
    const r = ops.write(root, { ref: positional[0], sha: options.sha, content: readFileSync(0, "utf8") });
    console.log(`${r.path}  written  sha ${r.sha}`);
    return 0;
  },
  next(root, args) {
    const { options, positional } = parse(args, { values: ["category", "by"], flags: ["json", "claim", "resume"], max: 1, name: "next" });
    const card = ops.next(root, { ...options, session: SESSION, column: positional[0] ?? "todo" });
    if (options.json) {
      json(card);
      return 0;
    }
    console.log([card.path, marks(card), card.summary].filter(Boolean).join("  "));
    if (card.action === "claimed") console.log(card.status === "review" ? `claimed: you review it` : `claimed: moved to doing/, held by ${card.owner}`);
    if (card.action === "resume") console.log(card.status === "review" ? "resume: you are reviewing it" : "resume: you hold it in doing/ and it is ready to continue");
    for (const line of card.stale ?? []) console.log(line);
    return 0;
  },
  stats(root, args) {
    const { options } = parse(args, { values: ["days"], flags: ["json"], name: "stats" });
    const s = ops.stats(root, { days: options.days === undefined ? 30 : whole(options.days, "--days") });
    warnAboutData(root);
    if (options.json) json(s);
    else for (const line of formatStats(s)) console.log(line);
    return 0;
  },
  log(root, args) {
    const { options } = parse(args, { values: ["n"], flags: ["json"], name: "log" });
    const moves = ops.activity(root, { limit: options.n === undefined ? 20 : whole(options.n, "-n") });
    warnAboutData(root);
    if (options.json) json(moves);
    else if (!moves.length) console.log("no recorded moves");
    else for (const line of formatActivity(moves)) console.log(line);
    return 0;
  },
  notes(root, args) {
    const [sub, ...rest] = args;
    if (sub === "add") {
      const { positional } = parse(rest, { min: 1, max: 1, name: "notes add" });
      console.log(`added note ${ops.noteAdd(root, { text: positional[0] }).n}`);
      return 0;
    }
    if (sub === "drop") {
      const { options, positional } = parse(rest, { values: ["sha"], min: 1, max: 1, name: "notes drop" });
      const r = ops.noteDrop(root, { n: whole(positional[0], "notes drop"), sha: options.sha });
      console.log(`dropped note ${r.n}  ${clip(r.text)}`);
      return 0;
    }
    if (sub === "promote") {
      const { options, positional } = parse(rest, { values: ["summary", "by", "priority", "sha", "slug"], min: 2, max: 2, name: "notes promote" });
      if (!options.by) throw new UsageError("notes promote needs --by: your model name and version, or your name.");
      const r = ops.notePromote(root, { n: whole(positional[0], "notes promote"), category: positional[1], ...options, session: SESSION });
      console.log(r.path);
      return 0;
    }
    const { options } = parse(args, { flags: ["json"], name: "notes" });
    const list = ops.notes(root);
    if (options.json) {
      json(list);
      return 0;
    }
    if (!list.entries.length) console.log(`task-plans/todo/${NOTES_FILE}  (no notes)`);
    for (const e of list.entries) console.log(`${e.n}  ${e.section ? `[${e.section}]  ` : ""}${clip(e.text)}`);
    return 0;
  },
  check(root, args) {
    const { positional } = parse(args, { name: "check" });
    const { lines, scope } = ops.check(root, positional);
    for (const line of lines) console.log(line);
    console.log(lines.length ? `${lines.length} problem(s) in ${scope} artifact(s)` : `OK  ${scope} artifact(s)`);
    return lines.length ? 1 : 0;
  },
};

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const root = findRoot(realpathSync(process.cwd()));
  const [command, ...rest] = argv;
  if (command && Object.hasOwn(commands, command)) return commands[command](root, rest);
  if (command && !command.startsWith("-") && !COLUMNS.includes(command)) {
    throw new UsageError(`Unknown command "${command}". Commands: ${Object.keys(commands).join(", ")}. A status (${COLUMNS.join(", ")}) lists that column.`);
  }
  return commands.list(root, argv);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  const code = exitCodeOf(error);
  if (code === null) throw error;
  console.error(code === 2 && !error.message.includes("\nUsage:") ? `${error.message}\nRun with --help for usage.` : error.message);
  process.exitCode = code;
}
