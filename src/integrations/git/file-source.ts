import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Read access to one snapshot of the repository. Paths are repository-relative
 * and use `/`. Task 4.2 adds the Git index and revision sources; every reader
 * of architecture, specs and records goes through this interface so all of
 * them see the same snapshot (spec: architecture-validation, snapshot-consistent
 * resolution).
 */
export interface FileSource {
  /** Every file under `dir` (recursively), sorted. Missing directories yield nothing. */
  list(dir: string): string[];
  /** File content, or `undefined` when the file does not exist in this snapshot. */
  read(path: string): string | undefined;
}

export class WorkingTreeSource implements FileSource {
  constructor(readonly root: string) {}

  list(dir: string): string[] {
    const start = join(this.root, dir);
    let entries: string[];
    try {
      if (!statSync(start).isDirectory()) return [];
      entries = readdirSync(start, { recursive: true, encoding: "utf8" });
    } catch {
      return [];
    }
    const files: string[] = [];
    for (const entry of entries) {
      const full = join(start, entry);
      try {
        if (statSync(full).isFile()) files.push(relative(this.root, full).split(sep).join("/"));
      } catch {
        // A file vanishing mid-listing is treated as absent.
      }
    }
    return files.sort();
  }

  read(path: string): string | undefined {
    try {
      return readFileSync(join(this.root, path), "utf8");
    } catch {
      return undefined;
    }
  }
}

/** An in-memory snapshot, for tests and for evaluating planned writes. */
export class MemorySource implements FileSource {
  private readonly files: Map<string, string>;

  constructor(files: Record<string, string> | Map<string, string>) {
    this.files = files instanceof Map ? new Map(files) : new Map(Object.entries(files));
  }

  list(dir: string): string[] {
    const prefix = dir === "" || dir.endsWith("/") ? dir : `${dir}/`;
    return [...this.files.keys()].filter((p) => p.startsWith(prefix)).sort();
  }

  read(path: string): string | undefined {
    return this.files.get(path);
  }
}
