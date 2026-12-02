import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** Outcome of reading one file. A missing file is not a failure; an unreadable one is. */
export type ReadResult = { kind: "ok"; text: string } | { kind: "missing" } | { kind: "error"; message: string };

/** A path that could not be read or listed, so whatever it holds was not checked. */
export interface ReadFailure {
  path: string;
  message: string;
}

export interface ListResult {
  /** Files found, repository-relative, sorted. */
  files: string[];
  /** Directories or entries that could not be inspected. A missing directory is not a failure. */
  failures: ReadFailure[];
  /**
   * Entries deliberately not followed, with the reason: symbolic links. Git
   * snapshots store a link as a link, so following it in the working tree
   * would make the working tree and the index disagree, and directory links
   * can loop.
   */
  skipped: ReadFailure[];
}

/**
 * Read access to one snapshot of the repository. Paths are repository-relative
 * and use `/`. Task 4.2 adds the Git index and revision sources; every reader
 * of architecture, specs and records goes through this interface so all of
 * them see the same snapshot (spec: architecture-validation, snapshot-consistent
 * resolution).
 *
 * Sources never hide failures: callers must be able to tell "absent" from
 * "could not check" (spec: architecture-validation, failure to check is distinct).
 */
export interface FileSource {
  /** Every file under `dir`, recursively. */
  list(dir: string): ListResult;
  read(path: string): ReadResult;
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isMissing = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");

/** Directory names a working-tree listing never descends into. */
const PRUNED = new Set([".git", "node_modules"]);

export class WorkingTreeSource implements FileSource {
  constructor(readonly root: string) {}

  list(dir: string): ListResult {
    const files: string[] = [];
    const failures: ReadFailure[] = [];
    const skipped: ReadFailure[] = [];
    const toRel = (full: string): string => relative(this.root, full).split(sep).join("/");

    const walk = (full: string, isRoot: boolean): void => {
      let names: string[];
      try {
        names = readdirSync(full, { encoding: "utf8" });
      } catch (error) {
        // Only the requested directory may be absent; a subdirectory that
        // readdir just reported and then vanished was not checked.
        if (!(isRoot && isMissing(error))) failures.push({ path: toRel(full), message: errorMessage(error) });
        return;
      }
      for (const name of names) {
        // Never part of a snapshot: Git's own directory and installed dependencies.
        if (PRUNED.has(name)) continue;
        const child = join(full, name);
        try {
          const stat = lstatSync(child);
          if (stat.isSymbolicLink()) skipped.push({ path: toRel(child), message: "symbolic link not followed" });
          else if (stat.isDirectory()) walk(child, false);
          else if (stat.isFile()) files.push(toRel(child));
        } catch (error) {
          failures.push({ path: toRel(child), message: errorMessage(error) });
        }
      }
    };

    const link = this.symlinkOnPath(dir);
    if (link !== undefined) return { files: [], failures: [], skipped: [{ path: link, message: "symbolic link not followed" }] };
    walk(join(this.root, dir), true);
    const byPath = (a: ReadFailure, b: ReadFailure): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    return { files: files.sort(), failures: failures.sort(byPath), skipped: skipped.sort(byPath) };
  }

  /**
   * The first component of `path` (relative to the root) that is a symbolic
   * link, if any. Git snapshots store links as links, so the working tree
   * never follows one either, at any depth.
   */
  private symlinkOnPath(path: string): string | undefined {
    const parts = path.split("/").filter((p) => p !== "" && p !== ".");
    for (let i = 1; i <= parts.length; i++) {
      const rel = parts.slice(0, i).join("/");
      try {
        if (lstatSync(join(this.root, rel)).isSymbolicLink()) return rel;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }

  read(path: string): ReadResult {
    const link = this.symlinkOnPath(path);
    if (link !== undefined) return { kind: "error", message: link === path ? "symbolic link not followed" : `'${link}' is a symbolic link; not followed` };
    try {
      return { kind: "ok", text: readFileSync(join(this.root, path), "utf8") };
    } catch (error) {
      return isMissing(error) ? { kind: "missing" } : { kind: "error", message: errorMessage(error) };
    }
  }
}

/** An in-memory snapshot, for tests and for evaluating planned writes. */
export class MemorySource implements FileSource {
  private readonly files: Map<string, string>;
  private readonly unreadable: Map<string, string>;

  /** `unreadable` maps paths to the error each read should report. */
  constructor(files: Record<string, string> | Map<string, string>, unreadable: Record<string, string> = {}) {
    this.files = files instanceof Map ? new Map(files) : new Map(Object.entries(files));
    this.unreadable = new Map(Object.entries(unreadable));
  }

  list(dir: string): ListResult {
    const prefix = dir === "" || dir.endsWith("/") ? dir : `${dir}/`;
    const files = [...this.files.keys(), ...this.unreadable.keys()].filter((p) => p.startsWith(prefix)).sort();
    return { files, failures: [], skipped: [] };
  }

  read(path: string): ReadResult {
    const failure = this.unreadable.get(path);
    if (failure !== undefined) return { kind: "error", message: failure };
    const text = this.files.get(path);
    return text === undefined ? { kind: "missing" } : { kind: "ok", text };
  }
}
