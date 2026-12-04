/**
 * A cache of code citations by file, so commands (and hooks) don't re-read every source file to find
 * `§id` citations. Derived state under the Git directory, like the parse cache (design D4).
 *
 * Only working-tree files are cached, by size and modification and change times, the way Git's index
 * trusts stat data. An entry for a file modified in the last two seconds is not stored ("racy": an edit in
 * the same instant could leave the stamp unchanged). The cache is tied to the openspec-arch version, since
 * the citation grammar may change between versions.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { packageVersion } from "../version.js";
import type { CitationTarget } from "./citations.js";

export interface CachedCitation {
  target: CitationTarget;
  line: number;
  offset?: number;
}

type Entry = { stamp: string; citations: CachedCitation[] } | { stamp: string; binary: true };

const RACY_MS = 2000;

export class CodeScanCache {
  private entries = new Map<string, Entry>();
  private dirty = false;
  private readonly file: string;

  constructor(
    private readonly root: string,
    dir: string,
  ) {
    this.file = join(dir, "code-scan.json");
    try {
      const data = JSON.parse(readFileSync(this.file, "utf8")) as { version?: string; entries?: Record<string, Entry> };
      if (data.version === packageVersion() && data.entries !== undefined) this.entries = new Map(Object.entries(data.entries));
    } catch {
      // No cache yet, or unreadable: start empty.
    }
  }

  /** The file's stat stamp, and whether it is recent enough to be racy; undefined when it can't be stat'ed. */
  stamp(path: string): { stamp: string; racy: boolean } | undefined {
    try {
      const s = statSync(join(this.root, path));
      return { stamp: `${s.size}:${s.mtimeMs}:${s.ctimeMs}`, racy: Date.now() - s.mtimeMs < RACY_MS };
    } catch {
      return undefined;
    }
  }

  get(path: string, stamp: string): CachedCitation[] | "binary" | undefined {
    const e = this.entries.get(path);
    if (e === undefined || e.stamp !== stamp) return undefined;
    return "binary" in e ? "binary" : e.citations;
  }

  set(path: string, stamp: string, value: CachedCitation[] | "binary"): void {
    this.entries.set(path, value === "binary" ? { stamp, binary: true } : { stamp, citations: value });
    this.dirty = true;
  }

  /** Forget files no longer scanned, and write the cache if anything changed. Failures are ignored: it is only a cache. */
  save(scanned: Set<string>): void {
    for (const path of [...this.entries.keys()]) {
      if (!scanned.has(path)) {
        this.entries.delete(path);
        this.dirty = true;
      }
    }
    if (!this.dirty) return;
    const temp = `${this.file}.${process.pid}.tmp`;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(temp, JSON.stringify({ version: packageVersion(), entries: Object.fromEntries(this.entries) }));
      renameSync(temp, this.file);
      this.dirty = false;
    } catch {
      rmSync(temp, { force: true });
    }
  }
}
