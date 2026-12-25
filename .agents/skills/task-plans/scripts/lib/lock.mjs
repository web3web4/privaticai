// One writer at a time. Several agents can run plans.mjs at once, and every write reads a file,
// changes it and writes it back, so two writers at once would lose one change. The lock is a file
// created with O_EXCL that holds the writer's process id. A lock whose process is gone was left by
// a run that died, and is taken over. A live process keeps it however old it is: a slow or
// suspended writer would otherwise lose its change. An empty lock is taken over after STALE_MS.
import { closeSync, mkdirSync, openSync, readFileSync, rmdirSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Refused } from "./errors.mjs";

const LOCK = ".board.lock";
const WAIT_MS = 15000;
const STALE_MS = 30000;
const sleeper = new Int32Array(new SharedArrayBuffer(4));
// The functions in ops.mjs call each other (a move can order), so a held lock is re-entered.
let depth = 0;

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

// Only one run at a time may remove a lock: without this, two that read the same dead lock could
// both delete, and the second would delete the lock the first had just created.
function removeIfStale(path) {
  const takeover = `${path}.takeover`;
  try {
    mkdirSync(takeover);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    removeAbandoned(takeover);
    return;
  }
  try {
    const holder = readFileSync(path, "utf8");
    const pid = Number(holder.trim());
    // A live writer owns the lock even if an operation takes longer than the stale threshold.
    if (pid && alive(pid)) return;
    // An empty file is a writer that has not written its id yet; only age can tell it is dead.
    if (!pid && !isOld(path)) return;
    // The writer may have finished and another taken the lock since the read. A dead writer cannot
    // release, and only this takeover removes, so an unchanged lock is still the dead one.
    if (readFileSync(path, "utf8") === holder && (pid || isOld(path))) unlinkSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  } finally {
    rmdirSync(takeover);
  }
}

const isOld = (path) => Date.now() - statSync(path).mtimeMs > STALE_MS;

function removeAbandoned(takeover) {
  try {
    if (isOld(takeover)) rmdirSync(takeover);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function withLock(root, fn) {
  if (depth > 0) return fn();
  const path = join(root, LOCK);
  const start = Date.now();
  let fd;
  for (;;) {
    try {
      fd = openSync(path, "wx");
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      removeIfStale(path);
      if (Date.now() - start > WAIT_MS) {
        throw new Refused(`Another plans.mjs or board is writing to task-plans/. Nothing was written; try again. If none is running, delete task-plans/${LOCK}.`);
      }
      Atomics.wait(sleeper, 0, 0, 20);
    }
  }
  depth++;
  try {
    writeSync(fd, String(process.pid));
    return fn();
  } finally {
    depth--;
    closeSync(fd);
    release(path);
  }
}

function release(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

/** Wraps an operation `(root, options) => result` so it runs under the lock. */
export const locked = (fn) => (root, options) => withLock(root, () => fn(root, options));
