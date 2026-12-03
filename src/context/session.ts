/**
 * The per-session ledger (design D9; spec: architecture-context, per-session
 * deduplication): which governing text a session was shown, at which
 * fingerprint, and the change it selected with `use`. It lives in the Git
 * directory, outside tracked files, and ledgers untouched for 7 days are
 * pruned whenever one is written.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gitPath } from "../integrations/git/git-sources.js";

export interface Ledger {
  version: 1;
  session: string;
  /** The change selected with `openspec-arch use`. */
  change?: string;
  /** Governing text shown, by ID (or `spec:` key), at its fingerprint. */
  shown: Record<string, string>;
}

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** A session ID usable as a file name. */
export const validSession = (id: string): boolean => /^[A-Za-z0-9._-]{1,200}$/.test(id) && id !== "." && id !== "..";

export function sessionsDir(root: string): string {
  return gitPath(root, "openspec-arch/sessions") ?? join(tmpdir(), "openspec-arch-sessions", createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16));
}

const ledgerPath = (root: string, session: string): string => join(sessionsDir(root), `${session}.json`);

export function readLedger(root: string, session: string): Ledger {
  try {
    const v = JSON.parse(readFileSync(ledgerPath(root, session), "utf8")) as Partial<Ledger>;
    if (v.version === 1 && typeof v.shown === "object" && v.shown !== null) {
      return { version: 1, session, ...(typeof v.change === "string" ? { change: v.change } : {}), shown: v.shown as Record<string, string> };
    }
  } catch {
    // A missing or damaged ledger is an empty one.
  }
  return { version: 1, session, shown: {} };
}

/** Write a ledger, pruning others not written for 7 days. */
export function writeLedger(root: string, ledger: Ledger, now = Date.now()): void {
  const dir = sessionsDir(root);
  mkdirSync(dir, { recursive: true });
  const path = ledgerPath(root, ledger.session);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(ledger));
  renameSync(temp, path);
  for (const name of readdirSync(dir)) {
    // Ledgers, and temporary files a crash left behind.
    if (!name.endsWith(".json") && !name.endsWith(".tmp")) continue;
    try {
      if (now - statSync(join(dir, name)).mtimeMs > MAX_AGE_MS) rmSync(join(dir, name), { force: true });
    } catch {
      // Another process pruned it.
    }
  }
}

/** Forget what the session was shown (after compaction); its selected change stays. */
export function compactSession(root: string, session: string): void {
  const ledger = readLedger(root, session);
  writeLedger(root, { ...ledger, shown: {} });
}
