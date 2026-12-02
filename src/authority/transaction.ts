/**
 * Transactions over working-tree files (design D7): `accept`, `withdraw`,
 * `mv`, `overlay` and `archive-check` compute every write in memory from one
 * snapshot, validate the result, then apply it under the project lock and a
 * journal holding the original contents. Under the lock, every file is first
 * checked to be as the snapshot saw it, so a plan made before another
 * writer's change is refused instead of overwriting it. An interrupted
 * transaction is undone by the next command, so files are either all changed
 * or all as before.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { contentState } from "../freshness/records.js";
import { WorkingTreeSource, type FileSource, type ListResult, type ReadResult } from "../integrations/git/file-source.js";
import { journalPath, lockPath, lockProject, readOwner, running } from "../model/lock.js";

export { journalPath } from "../model/lock.js";

/** One planned change: new content, or `null` to delete the file. */
export interface PlannedWrite {
  path: string;
  content: string | null;
}

interface Journal {
  version: 1;
  operation: string;
  /** The project root it belongs to. */
  root: string;
  /** The process applying it, so a transaction still running is never mistaken for an interrupted one. */
  pid: number;
  host: string;
  /** Each file's content before the transaction (base64), or null when it did not exist. */
  files: { path: string; original: string | null }[];
}

/**
 * The working tree as one snapshot: each file is read once, and reads again
 * return what was read first. Plans are computed from it, and `state` says
 * what each file was when planned.
 */
export class SnapshotSource implements FileSource {
  private readonly base: FileSource;
  private readonly reads = new Map<string, ReadResult>();

  constructor(root: string) {
    this.base = new WorkingTreeSource(root);
  }

  list(dir: string): ListResult {
    return this.base.list(dir);
  }

  read(path: string): ReadResult {
    let r = this.reads.get(path);
    if (r === undefined) {
      r = this.base.read(path);
      this.reads.set(path, r);
    }
    return r;
  }

  /** The state (see `fileState`) of a file as this snapshot sees it. */
  state(path: string): string {
    const r = this.read(path);
    return r.kind === "ok" ? contentState(r.text) : r.kind === "missing" ? "absent" : `unreadable:${r.message}`;
  }

  /** What each written file must still be for a plan from this snapshot to apply. */
  expected(writes: PlannedWrite[]): Map<string, string> {
    return new Map(writes.map((w) => [w.path, this.state(w.path)]));
  }
}

/** Directories never removed when a deletion empties them. */
const KEEP = /^openspec(\/(architecture|changes|\.arch|changes\/[^/]+))?$/;

function removeEmptyParents(root: string, path: string): void {
  for (let dir = dirname(path); dir !== "." && dir !== "" && !KEEP.test(dir); dir = dirname(dir)) {
    const full = join(root, dir);
    try {
      if (readdirSync(full).length > 0) return;
      rmdirSync(full);
    } catch {
      return;
    }
  }
}

function writeFile(root: string, path: string, content: Buffer | string | null): void {
  const full = join(root, path);
  if (content === null) {
    try {
      rmSync(full, { force: true });
    } catch (error) {
      // A path through a file can't hold the file: it is already absent.
      if ((error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error;
    }
    removeEmptyParents(root, path);
    return;
  }
  mkdirSync(dirname(full), { recursive: true });
  const temp = `${full}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, content);
    renameSync(temp, full);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export class TransactionError extends Error {}

/** Put every file back; one that fails doesn't stop the rest, and is reported after. */
function restore(root: string, record: Journal): void {
  const failed: string[] = [];
  for (const f of record.files) {
    try {
      writeFile(root, f.path, f.original === null ? null : Buffer.from(f.original, "base64"));
    } catch (error) {
      failed.push(`${f.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed.length > 0) throw new TransactionError(`could not restore ${failed.join("; ")}`);
}

function diskState(root: string, path: string): string {
  try {
    return contentState(readFileSync(join(root, path)));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? "absent" : `unreadable:${error instanceof Error ? error.message : String(error)}`;
  }
}

export interface ApplyOptions {
  /** What each file must still be (see `SnapshotSource.expected`); checked under the lock before anything is written. */
  expected?: Map<string, string>;
  /** The caller holds the project lock already. */
  held?: boolean;
  /** Stop after that many writes, leaving the journal behind as a crash would, to test recovery. */
  crashAfter?: number;
}

/**
 * Apply writes as one transaction: take the project lock, check every file is
 * as planned, record the original contents in a journal (written whole, then
 * renamed into place), write, then remove the journal. If a write fails,
 * everything already written is restored before the error is reported.
 */
export function applyWrites(root: string, operation: string, writes: PlannedWrite[], options: ApplyOptions = {}): void {
  const lock = options.held === true ? { release: () => undefined } : lockProject(root);
  if ("locked" in lock) throw new TransactionError(`another openspec-arch operation is in progress (lock '${lock.locked}')`);
  const journal = journalPath(root);
  let record: Journal;
  try {
    const changed = [...(options.expected ?? new Map<string, string>())].filter(([path, state]) => diskState(root, path) !== state).map(([path]) => path);
    if (changed.length > 0) throw new TransactionError(`${changed.map((p) => `'${p}'`).join(", ")} changed after the operation was planned; nothing was changed, run it again`);
    record = {
      version: 1,
      operation,
      root: resolve(root),
      pid: process.pid,
      host: hostname(),
      files: writes.map((w) => {
        const full = join(root, w.path);
        return { path: w.path, original: existsSync(full) ? readFileSync(full).toString("base64") : null };
      }),
    };
    mkdirSync(dirname(journal), { recursive: true });
    const temp = `${journal}.${process.pid}.tmp`;
    const fd = openSync(temp, "w");
    try {
      writeSync(fd, JSON.stringify(record));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, journal);
  } catch (error) {
    lock.release();
    throw error;
  }
  let done = 0;
  try {
    for (const w of writes) {
      if (options.crashAfter !== undefined && done === options.crashAfter) throw new TransactionError("simulated crash");
      writeFile(root, w.path, w.content);
      done++;
    }
  } catch (error) {
    if (error instanceof TransactionError && error.message === "simulated crash") throw error;
    restore(root, record);
    rmSync(journal, { force: true });
    lock.release();
    throw new TransactionError(`${error instanceof Error ? error.message : String(error)}; every file was restored`);
  }
  rmSync(journal, { force: true });
  lock.release();
}

/**
 * Undo an interrupted transaction of this project, if there is one: restore
 * every file it touched to its original content. A transaction whose process
 * is still running is left alone. Returns what was restored.
 */
export function recoverTransaction(root: string): { operation: string; files: string[] } | undefined {
  const journal = journalPath(root);
  const lock = lockPath(root);
  let text: string;
  try {
    text = readFileSync(journal, "utf8");
  } catch {
    // No journal: a lock left by a process that is gone is stale.
    const owner = existsSync(lock) ? readOwner(lock) : undefined;
    if (owner !== undefined && !running(owner) && owner.pid !== process.pid) rmSync(lock, { force: true });
    return undefined;
  }
  let record: Journal;
  try {
    record = JSON.parse(text) as Journal;
  } catch {
    // The journal is renamed into place whole, so this is damage, not a write in progress; nothing can be restored from it.
    return undefined;
  }
  if (record.root !== resolve(root) || running(record)) return undefined;
  restore(root, record);
  rmSync(journal, { force: true });
  rmSync(lock, { force: true });
  return { operation: record.operation, files: record.files.map((f) => f.path) };
}

/** A snapshot with planned writes applied on top of another: what a transaction would produce. */
export class PlannedSource implements FileSource {
  private readonly writes: Map<string, string | null>;

  constructor(
    private readonly base: FileSource,
    writes: PlannedWrite[],
  ) {
    this.writes = new Map(writes.map((w) => [w.path, w.content]));
  }

  list(dir: string): ListResult {
    const prefix = dir === "" || dir.endsWith("/") ? dir : `${dir}/`;
    const listed = this.base.list(dir);
    const files = new Set(listed.files.filter((f) => this.writes.get(f) !== null));
    for (const [path, content] of this.writes) if (content !== null && path.startsWith(prefix)) files.add(path);
    return { ...listed, files: [...files].sort() };
  }

  read(path: string): ReadResult {
    if (this.writes.has(path)) {
      const content = this.writes.get(path)!;
      return content === null ? { kind: "missing" } : { kind: "ok", text: content };
    }
    return this.base.read(path);
  }
}
