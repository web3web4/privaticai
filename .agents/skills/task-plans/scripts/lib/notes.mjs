// todo/notes.md: the project's pile of notes, not tracked work. An entry is one top-level bullet
// and the indented lines under it. The file is shown in its own order, grouped by its `##`
// headings, because a person may have ordered it on purpose.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Conflict, UsageError } from "./errors.mjs";
import { NOTES_FILE, readText } from "./tree.mjs";

export function notesPath(root) {
  return join(root, "todo", NOTES_FILE);
}

export function parseNotes(text) {
  const lines = text.split(/\r?\n/);
  const entries = [];
  let section = null;
  let current = null;
  let fence = null;
  const close = (end) => {
    if (!current) return;
    let last = end;
    while (last > current.start && !lines[last - 1].trim()) last--;
    current.end = last;
    const body = lines.slice(current.start, last);
    current.raw = body.map((line, i) => (i === 0 ? line.replace(/^[-*]\s+/, "") : line.replace(/^ {1,4}/, ""))).join("\n");
    current.text = body
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/^[-*]\s+/, "");
    entries.push(current);
    current = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (line.startsWith(fence)) fence = null;
      continue;
    }
    const opening = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (opening) {
      close(i);
      fence = opening;
      continue;
    }
    if (/^[-*]\s+\S/.test(line)) {
      close(i);
      current = { start: i, section };
      continue;
    }
    if (!line.trim() || /^\s+\S/.test(line)) continue;
    close(i);
    const heading = /^#{2,6}\s+(.*)$/.exec(line);
    if (heading) section = heading[1].trim();
  }
  close(lines.length);
  return entries.map((entry, index) => ({ n: index + 1, ...entry }));
}

export function readNotes(root) {
  const path = notesPath(root);
  if (!existsSync(path)) return { path, text: "", sha: null, entries: [] };
  const { text, sha } = readText(path);
  return { path, text, sha, entries: parseNotes(text) };
}

export function addNote(root, raw) {
  const text = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) throw new UsageError("A note needs text.");
  const notes = readNotes(root);
  if (!notes.text.trim()) {
    writeFileSync(notes.path, `# Notes\n\n- ${text}\n`);
    return 1;
  }
  const eol = /\r?\n/.exec(notes.text)?.[0] ?? "\n";
  const lines = notes.text.replace(/\s+$/, "").split(/\r?\n/);
  const last = notes.entries[notes.entries.length - 1];
  const inList = last && last.end === lines.length;
  writeFileSync(notes.path, [...lines, ...(inList ? [] : [""]), `- ${text}`, ""].join(eol));
  return notes.entries.length + 1;
}

export function takeNote(root, n, sha) {
  const notes = readNotes(root);
  if (sha && notes.sha !== sha) throw new Conflict(`${NOTES_FILE} changed since it was read. Nothing was removed.`);
  const entry = notes.entries.find((e) => e.n === n);
  if (!entry) throw new UsageError(`${NOTES_FILE} has ${notes.entries.length} note(s); there is no note ${n}.`);
  return { notes, entry };
}

export function removeNote(notes, entry) {
  const eol = /\r?\n/.exec(notes.text)?.[0] ?? "\n";
  const lines = notes.text.split(/\r?\n/);
  let end = entry.end;
  // Removing an entry between two blank lines would leave two; keep one.
  if (entry.start > 0 && !lines[entry.start - 1].trim()) while (end < lines.length - 1 && !lines[end].trim()) end++;
  lines.splice(entry.start, end - entry.start);
  while (lines.length > 1 && !lines[lines.length - 1].trim() && !lines[lines.length - 2].trim()) lines.pop();
  writeFileSync(notes.path, lines.join(eol));
}
