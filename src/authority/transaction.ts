/**
 * Transactions over working-tree files (design D7): `accept`, `withdraw` and
 * `mv` compute every write in memory, validate the result, then apply it
 * under a journal holding the original contents. An interrupted transaction
 * is undone by the next command, so files are either all changed or all as
 * before.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import type { FileSource, ListResult, ReadResult } from "../integrations/git/file-source.js";
import { gitPath } from "../integrations/git/git-sources.js";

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

/** A key for one project: several projects in one Git repository each have their own journal. */
const projectKey = (root: string): string => createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16);

/** Where the journal lives: inside the Git directory, beside the parse cache, one per project. */
export function journalPath(root: string): string {
  const name = `openspec-arch/transaction-${projectKey(root)}.journal`;
  return gitPath(root, name) ?? join(root, "openspec/.arch", `.transaction-${projectKey(root)}.journal`);
}

/** The lock held while a transaction runs, taken before anything is read. */
const lockPath = (root: string): string => journalPath(root).replace(/\.journal$/, ".lock");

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

export class TransactionError extends Error {}

interface Owner {
  pid: number;
  host: string;
}

/** Whether the process that wrote a lock or journal may still be running. */
const running = (owner: Owner): boolean => owner.host === hostname() && owner.pid !== process.pid && alive(owner.pid);

function readOwner(path: string): Owner | undefined {
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as Partial<Owner>;
    return typeof v.pid === "number" && typeof v.host === "string" ? { pid: v.pid, host: v.host } : undefined;
  } catch {
    return undefined;
  }
}

function acquire(root: string): string {
  const lock = lockPath(root);
  mkdirSync(dirname(lock), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = openSync(lock, "wx");
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, host: hostname() }));
      } finally {
        closeSync(fd);
      }
      return lock;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // A lock left by a process that is gone, with no journal to recover, is stale.
      const owner = readOwner(lock);
      if (attempt === 0 && owner !== undefined && !running(owner) && owner.pid !== process.pid && !existsSync(journalPath(root))) {
        rmSync(lock, { force: true });
        continue;
      }
      throw new TransactionError(`another openspec-arch operation is in progress (lock '${lock}')`);
    }
  }
}

/**
 * Apply writes as one transaction: take the project's lock, record the
 * original contents in a journal (written whole, then renamed into place),
 * write, then remove the journal. If a write fails, everything already
 * written is restored before the error is reported. `crashAfter` stops after
 * that many writes, leaving the journal behind as a crash would, to test
 * recovery.
 */
export function applyWrites(root: string, operation: string, writes: PlannedWrite[], options: { crashAfter?: number } = {}): void {
  const lock = acquire(root);
  const journal = journalPath(root);
  let record: Journal;
  try {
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
    rmSync(lock, { force: true });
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
    rmSync(lock, { force: true });
    throw new TransactionError(`${error instanceof Error ? error.message : String(error)}; every file was restored`);
  }
  rmSync(journal, { force: true });
  rmSync(lock, { force: true });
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

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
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
