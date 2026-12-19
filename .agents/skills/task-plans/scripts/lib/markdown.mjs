// Reading and rewriting one artifact's text. Every function here is pure: text in, text out.
import { UsageError } from "./errors.mjs";
import { NEEDS_OUTCOME } from "./tree.mjs";

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const PLACEHOLDER = /^\[.*\]$/;
const STEP = /^\s*- \[( |x|X)\]/;
const STATUS_LINE =
  /^\s*(?:\*\*status:\*\*|\*\*status\*\*:|status:)\s*[*_]*\s*(?:to ?do|doing|review|done|complete|completed|in[ -]progress|pending|planned|open|closed|blocked|deferred|draft|wip|finished|abandoned|cancell?ed|active|ongoing)\b/i;
export const SUMMARY_WIDTH = 110;
export const FRONT_FIELDS = ["summary", "issue", "pr"];

export function frontmatter(text) {
  const match = FRONT.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (field) fields[field[1]] = unquote(field[2].trim());
  }
  return fields;
}

function rawFrontmatter(text) {
  return FRONT.exec(text)?.[1].split(/\r?\n/) ?? [];
}

function unquote(value) {
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return value;
}

function badQuoting(value) {
  if (!value.startsWith("'")) return false;
  return value.length < 2 || !value.endsWith("'") || value.slice(1, -1).replace(/''/g, "").includes("'");
}

// Double quotes only when they avoid escaping, which is also the form Prettier writes.
export function yamlString(value) {
  if (value.includes("'") && !/["\\]/.test(value)) return `"${value}"`;
  return `'${value.replace(/'/g, "''")}'`;
}

// Blanks fenced code, so a `# comment` in a shell block is never read as a heading or a step.
// Line numbers stay aligned with the original text.
export function prose(text) {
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

function sectionRange(lines, heading) {
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start === -1) return null;
  for (let i = start + 1; i < lines.length; i++) if (/^## /.test(lines[i])) return { start, end: i };
  return { start, end: lines.length };
}

export function section(text, heading, stop = /^## /) {
  const lines = prose(text);
  const range = sectionRange(lines, heading);
  if (!range) return null;
  const body = [];
  for (const line of lines.slice(range.start + 1, range.end)) {
    if (stop.test(line)) break;
    body.push(line);
  }
  return body;
}

export function outcomeFilled(text) {
  const outcome = section(text, "Outcome", /^###\s+(Notes|Review)\b/i);
  return Boolean(outcome?.some((line) => line.trim() && !line.startsWith("#") && !PLACEHOLDER.test(line.trim())));
}

export function summaryOf(text) {
  const fromFrontmatter = frontmatter(text)?.summary;
  if (fromFrontmatter) return fromFrontmatter;
  const title = prose(text)
    .map((line) => /^# (.+)$/.exec(line))
    .find(Boolean);
  if (title) return title[1].trim();
  const paragraph = [];
  for (const line of section(text, "Context") ?? []) {
    if (line.trim()) paragraph.push(line.trim());
    else if (paragraph.length) break;
  }
  const joined = paragraph.join(" ");
  return /^.+?[.!?](?=\s|$)/.exec(joined)?.[0] ?? joined;
}

export function clip(text, width = SUMMARY_WIDTH) {
  return text.length > width ? `${text.slice(0, width - 1)}…` : text;
}

/** `- [ ]` items under `## Plan`, numbered from 1. `line` is the 0-based line in the file. */
export function stepsOf(text) {
  const lines = prose(text);
  const range = sectionRange(lines, "Plan");
  if (!range) return [];
  const steps = [];
  for (let i = range.start + 1; i < range.end; i++) {
    if (!STEP.test(lines[i])) continue;
    const done = /^\s*- \[[xX]\]/.test(lines[i]);
    steps.push({ n: steps.length + 1, line: i, done, text: lines[i].replace(/^\s*- \[[ xX]\]\s?/, "").trim() });
  }
  return steps;
}

export function setStep(text, n, state) {
  const step = stepsOf(text).find((s) => s.n === n);
  if (!step) return null;
  const eol = eolOf(text);
  const lines = text.split(/\r?\n/);
  lines[step.line] = state === "done" ? lines[step.line].replace("- [ ]", "- [x]") : lines[step.line].replace(/- \[[xX]\]/, "- [ ]");
  return lines.join(eol);
}

// A new item goes after the last item and its indented continuation lines, so it never splits a
// wrapped item. With no item yet, it goes after the last line of the section's prose.
export function addStep(text, item) {
  const eol = eolOf(text);
  const shown = prose(text);
  const range = sectionRange(shown, "Plan");
  if (!range) return null;
  const lines = text.split(/\r?\n/);
  const steps = stepsOf(text);
  let at;
  if (steps.length) {
    at = steps[steps.length - 1].line + 1;
    while (at < range.end && /^\s+\S/.test(shown[at]) && !STEP.test(shown[at])) at++;
  } else {
    at = range.start + 1;
    for (let i = range.start + 1; i < range.end; i++) if (lines[i].trim()) at = i + 1;
    if (at === range.start + 1) lines.splice(at++, 0, "");
  }
  lines.splice(at, 0, `- [ ] ${item}`);
  return lines.join(eol);
}

/** Rewrites the named frontmatter fields; every other line keeps its bytes. */
export function setFrontmatter(text, fields) {
  const eol = eolOf(text);
  const lines = text.split(/\r?\n/);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (lines[0]?.trim() !== "---" || end === -1) return null;
  let close = end;
  for (const [name, raw] of Object.entries(fields)) {
    const value = raw.trim();
    const rendered = value ? `${name}: ${name === "summary" ? yamlString(value) : value}` : `${name}:`;
    const index = lines.findIndex((line, position) => position > 0 && position < close && line.startsWith(`${name}:`));
    if (index === -1) lines.splice(close++, 0, rendered);
    else lines[index] = rendered;
  }
  return lines.join(eol);
}

export function validateFields(fields) {
  for (const [name, value] of Object.entries(fields)) {
    if (!FRONT_FIELDS.includes(name)) throw new UsageError(`Unknown field: ${name}. Fields: ${FRONT_FIELDS.join(", ")}.`);
    if (typeof value !== "string") throw new UsageError(`${name} must be text.`);
    if (name === "summary" && /[\r\n]/.test(value)) throw new UsageError("summary must be one line.");
    if (name !== "summary" && value.trim() && !/^\d+$/.test(value.trim())) throw new UsageError(`${name} needs a number, or an empty value to clear it.`);
  }
}

/** The artifact template. SKILL.md describes its sections under "Artifact shape". */
export function template({ created, by, summary, context }) {
  return [
    "---",
    `created: ${created}`,
    `created_by: ${yamlString(by)}`,
    `summary: ${yamlString(summary)}`,
    "issue:",
    "pr:",
    "---",
    "",
    "## Context",
    "",
    context?.trim() || "[Concisely: why this task exists]",
    "",
    "## Plan",
    "",
    "- [ ] Step 1",
    "",
    "---",
    "",
    "## Outcome",
    "",
    "[What was done and why, concisely. Filled before the work moves to review/]",
    "",
  ].join("\n");
}

/** The rules one file must meet on its own, in a given folder. `check` and `write` share them. */
export function fileProblems(text, status) {
  const problems = [];
  const fields = frontmatter(text);
  if (!fields) problems.push("no frontmatter block");
  else if (!fields.created) problems.push("frontmatter has no created: date");
  for (const line of rawFrontmatter(text)) {
    const field = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (field && badQuoting(field[2].trim())) problems.push(`frontmatter ${field[1]}: is not valid YAML; inside '…' write each ' as ''`);
  }
  if ((fields && "status" in fields) || prose(text).some((line) => STATUS_LINE.test(line))) {
    problems.push("status is written inside the file; the folder is the status");
  }
  if (NEEDS_OUTCOME.has(status) && !outcomeFilled(text)) problems.push(`in ${status}/ without a filled ## Outcome`);
  return problems;
}

/**
 * Template text nobody replaced. A card that claims to be finished must not still hold it; one
 * that is queued or being worked on is a draft and may.
 */
export function placeholderProblems(text, status) {
  if (!NEEDS_OUTCOME.has(status)) return [];
  const problems = [];
  const context = (section(text, "Context") ?? []).map((line) => line.trim()).filter(Boolean);
  if (context.length && context.every((line) => PLACEHOLDER.test(line))) problems.push("## Context is still the template placeholder");
  const steps = stepsOf(text);
  if (steps.length === 1 && steps[0].text === "Step 1") problems.push('## Plan still holds only the template item "Step 1"');
  return problems;
}

function eolOf(text) {
  return /\r?\n/.exec(text)?.[0] ?? "\n";
}
