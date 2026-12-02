/**
 * One lock per project, shared by everything that writes architecture,
 * records or overlays: transactions (`accept`, `mv`, `withdraw`, `overlay`,
 * `archive-check`) and record writes (`review`, `triage`, `editorial`,
 * `seen`). Writers check what they planned against the files under the lock,
 * so no writer can overwrite another's change with a plan made before it.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gitPath } from "../integrations/git/git-sources.js";

/** A key for one project: several projects in one Git repository each have their own lock and journal. */
const projectKey = (root: string): string => createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16);

/** Where an interrupted transaction's journal lives: inside the Git directory, beside the parse cache. */
export function journalPath(root: string): string {
  const name = `openspec-arch/transaction-${projectKey(root)}.journal`;
  return gitPath(root, name) ?? join(root, "openspec/.arch", `.transaction-${projectKey(root)}.journal`);
}

export const lockPath = (root: string): string => journalPath(root).replace(/\.journal$/, ".lock");

export interface Owner {
  pid: number;
  host: string;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether another process that wrote a lock or journal may still be running. */
export const running = (owner: Owner): boolean => owner.host === hostname() && owner.pid !== process.pid && alive(owner.pid);

export function readOwner(path: string): Owner | undefined {
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as Partial<Owner>;
    return typeof v.pid === "number" && typeof v.host === "string" ? { pid: v.pid, host: v.host } : undefined;
  } catch {
    return undefined;
  }
}

export const LOCK_WAIT_MS = 5000;

export type Lock = { release(): void };

/**
 * Take the project's lock, waiting up to `waitMs` for another writer. A lock
 * left by a process that is gone, with no journal to recover, is stale and
 * taken over.
 */
export function lockProject(root: string, waitMs = LOCK_WAIT_MS): Lock | { locked: string } {
  const lock = lockPath(root);
  mkdirSync(dirname(lock), { recursive: true });
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const fd = openSync(lock, "wx");
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, host: hostname() }));
      } finally {
        closeSync(fd);
      }
      return { release: () => rmSync(lock, { force: true }) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const owner = readOwner(lock);
      if (owner !== undefined && !running(owner) && owner.pid !== process.pid && !existsSync(journalPath(root))) {
        rmSync(lock, { force: true });
        continue;
      }
      if (Date.now() >= deadline) return { locked: lock };
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}
