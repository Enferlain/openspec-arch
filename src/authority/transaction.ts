/**
 * Transactions over working-tree files (design D7): `accept`, `withdraw` and
 * `mv` compute every write in memory, validate the result, then apply it
 * under a journal holding the original contents. An interrupted transaction
 * is undone by the next command, so files are either all changed or all as
 * before.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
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
  /** The process applying it, so a transaction still running is never mistaken for an interrupted one. */
  pid: number;
  host: string;
  /** Each file's content before the transaction (base64), or null when it did not exist. */
  files: { path: string; original: string | null }[];
}

/** Where the journal lives: inside the Git directory, beside the parse cache. */
export function journalPath(root: string): string {
  return gitPath(root, "openspec-arch/transaction.journal") ?? join(root, "openspec/.arch/.transaction.journal");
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
    rmSync(full, { force: true });
    removeEmptyParents(root, path);
    return;
  }
  mkdirSync(dirname(full), { recursive: true });
  const temp = `${full}.${process.pid}.tmp`;
  writeFileSync(temp, content);
  renameSync(temp, full);
}

export class TransactionError extends Error {}

/**
 * Apply writes as one transaction. `crashAfter` stops after that many
 * writes, leaving the journal behind, to test recovery.
 */
export function applyWrites(root: string, operation: string, writes: PlannedWrite[], options: { crashAfter?: number } = {}): void {
  const journal = journalPath(root);
  mkdirSync(dirname(journal), { recursive: true });
  const record: Journal = {
    version: 1,
    operation,
    pid: process.pid,
    host: hostname(),
    files: writes.map((w) => {
      const full = join(root, w.path);
      return { path: w.path, original: existsSync(full) ? readFileSync(full).toString("base64") : null };
    }),
  };
  let fd: number;
  try {
    fd = openSync(journal, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new TransactionError(`another openspec-arch operation is in progress (journal '${journal}')`);
    throw error;
  }
  try {
    writeSync(fd, JSON.stringify(record));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  let done = 0;
  for (const w of writes) {
    if (options.crashAfter !== undefined && done === options.crashAfter) throw new TransactionError("simulated crash");
    writeFile(root, w.path, w.content);
    done++;
  }
  rmSync(journal, { force: true });
}

/**
 * Undo an interrupted transaction, if there is one: restore every file it
 * touched to its original content. Returns what was restored.
 */
export function recoverTransaction(root: string): { operation: string; files: string[] } | undefined {
  const journal = journalPath(root);
  let text: string;
  try {
    text = readFileSync(journal, "utf8");
  } catch {
    return undefined;
  }
  let record: Journal;
  try {
    record = JSON.parse(text) as Journal;
  } catch {
    // The journal itself was being written: nothing was applied yet.
    rmSync(journal, { force: true });
    return { operation: "unknown", files: [] };
  }
  if (record.host === hostname() && record.pid !== process.pid && alive(record.pid)) return undefined;
  for (const f of record.files) writeFile(root, f.path, f.original === null ? null : Buffer.from(f.original, "base64"));
  rmSync(journal, { force: true });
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
