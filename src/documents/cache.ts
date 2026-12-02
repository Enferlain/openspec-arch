import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Root } from "mdast";
import { packageVersion } from "../version.js";

/**
 * Cache of parsed Markdown trees keyed by content (design D4). Parsing is the
 * expensive step (about 1 ms per KB); hooks re-read the same files many times.
 * The cache is derived state: it lives under the Git directory, is never
 * tracked, and deleting it only costs time.
 */
export interface ParseCache {
  get(key: string): Root | undefined;
  set(key: string, root: Root): void;
}

/** Bumped when parsing changes in a way the package version would not capture. */
const CACHE_FORMAT = 1;

/** Cache key of a Markdown source: its content, the cache format and the tool version. */
export function parseCacheKey(source: string): string {
  return createHash("sha256").update(`${CACHE_FORMAT}\0${packageVersion()}\0${source}`).digest("hex");
}

export class DiskParseCache implements ParseCache {
  constructor(readonly dir: string) {}

  private path(key: string): string {
    return join(this.dir, key.slice(0, 2), `${key}.json`);
  }

  get(key: string): Root | undefined {
    try {
      const value: unknown = JSON.parse(readFileSync(this.path(key), "utf8"));
      return value !== null && typeof value === "object" && (value as { type?: unknown }).type === "root" ? (value as Root) : undefined;
    } catch {
      // Missing or corrupt entries are simply parsed again.
      return undefined;
    }
  }

  set(key: string, root: Root): void {
    const target = this.path(key);
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
      mkdirSync(join(this.dir, key.slice(0, 2)), { recursive: true });
      writeFileSync(temp, JSON.stringify(root));
      renameSync(temp, target);
    } catch {
      // A cache that cannot be written only costs time.
    }
  }
}

/** An in-memory cache, for tests and single runs. */
export class MemoryParseCache implements ParseCache {
  readonly entries = new Map<string, Root>();
  hits = 0;

  get(key: string): Root | undefined {
    const root = this.entries.get(key);
    if (root !== undefined) this.hits++;
    return root === undefined ? undefined : (structuredClone(root) as Root);
  }

  set(key: string, root: Root): void {
    this.entries.set(key, structuredClone(root) as Root);
  }
}
