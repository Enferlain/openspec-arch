import { execFileSync } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import type { FileSource, ListResult, ReadFailure, ReadResult } from "./file-source.js";

/**
 * Snapshots read from Git: the index (what a commit would contain) and a
 * revision (what CI checks). Together with the working tree they give every
 * command one consistent view of the repository (design D4; spec:
 * architecture-validation, snapshot-consistent resolution).
 *
 * Symbolic links (mode 120000) and submodules (160000) are skipped, matching
 * the working-tree source, which does not follow links either.
 */

interface Entry {
  mode: string;
  sha: string;
  path: string;
}

/**
 * Git environment variables holding paths that Git resolves against the
 * caller's directory. (A relative GIT_INDEX_FILE is resolved against the
 * repository's top level instead, so it is left alone.)
 */
const PATH_VARIABLES = ["GIT_DIR", "GIT_WORK_TREE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"];

/**
 * A caller's GIT_DIR/GIT_INDEX_FILE (e.g. inside a hook) name exactly the
 * repository and index the caller means, so they are kept. Relative
 * directory variables are made absolute against this process's directory,
 * because Git below runs in `root`, where a relative path would name a
 * different directory.
 */
function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // With GIT_DIR but no GIT_WORK_TREE, Git takes the current directory as the
  // top of the work tree. That is the caller's directory, not `root`, so pin it.
  if (env["GIT_DIR"] !== undefined && env["GIT_DIR"] !== "" && (env["GIT_WORK_TREE"] === undefined || env["GIT_WORK_TREE"] === "")) {
    env["GIT_WORK_TREE"] = process.cwd();
  }
  for (const name of PATH_VARIABLES) {
    const value = env[name];
    if (value !== undefined && value !== "" && !isAbsolute(value)) env[name] = resolve(process.cwd(), value);
  }
  return env;
}

function git(root: string, args: string[], input?: Buffer): Buffer {
  return execFileSync("git", args, {
    cwd: root,
    input,
    env: gitEnv(),
    maxBuffer: 1024 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

const errorMessage = (error: unknown): string => {
  const e = error as { stderr?: Buffer; message?: string };
  const stderr = e.stderr?.toString("utf8").trim();
  return stderr !== undefined && stderr !== "" ? (stderr.split("\n")[0] ?? stderr) : (e.message ?? String(error));
};

/** Read many blobs in one `git cat-file --batch` call. */
function readBlobs(root: string, shas: string[]): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  const unique = [...new Set(shas)];
  if (unique.length === 0) return result;
  const out = git(root, ["cat-file", "--batch"], Buffer.from(`${unique.join("\n")}\n`));
  let offset = 0;
  while (offset < out.length) {
    const newline = out.indexOf(0x0a, offset);
    if (newline === -1) break;
    const header = out.subarray(offset, newline).toString("utf8");
    offset = newline + 1;
    const parts = header.split(" ");
    if (parts[1] === "missing") continue;
    const size = Number(parts[2]);
    result.set(parts[0]!, out.subarray(offset, offset + size));
    offset += size + 1;
  }
  return result;
}

abstract class GitSource implements FileSource {
  private entries: Map<string, Entry> | undefined;
  private unmerged: string[] = [];
  private failure: string | undefined;
  private readonly blobs = new Map<string, Buffer>();

  constructor(readonly root: string) {}

  protected abstract loadEntries(): { entries: Entry[]; unmerged: string[] };

  private ensure(): Map<string, Entry> {
    if (this.entries !== undefined) return this.entries;
    try {
      const { entries, unmerged } = this.loadEntries();
      this.entries = new Map(entries.map((e) => [e.path, e]));
      this.unmerged = unmerged;
    } catch (error) {
      this.failure = errorMessage(error);
      this.entries = new Map();
    }
    return this.entries;
  }

  list(dir: string): ListResult {
    const entries = this.ensure();
    if (this.failure !== undefined) return { files: [], failures: [{ path: dir, message: this.failure }], skipped: [] };
    const prefix = dir === "" || dir.endsWith("/") ? dir : `${dir}/`;
    const files: string[] = [];
    const skipped: ReadFailure[] = [];
    const parts = dir.split("/").filter((p) => p !== "");
    for (let i = 1; i <= parts.length; i++) {
      const linked = parts.slice(0, i).join("/");
      if (entries.get(linked)?.mode === "120000") return { files: [], failures: [], skipped: [{ path: linked, message: "symbolic link not followed" }] };
    }
    for (const entry of entries.values()) {
      if (!entry.path.startsWith(prefix)) continue;
      if (entry.mode === "120000") skipped.push({ path: entry.path, message: "symbolic link not followed" });
      else if (entry.mode === "160000") skipped.push({ path: entry.path, message: "submodule not followed" });
      else files.push(entry.path);
    }
    const failures = this.unmerged.filter((p) => p.startsWith(prefix)).map((path) => ({ path, message: "unmerged (conflicted) in the index" }));
    // Load every listed file's content in one batch; reads that follow are served from memory.
    const wanted = files.map((p) => entries.get(p)!.sha).filter((sha) => !this.blobs.has(sha));
    try {
      for (const [sha, content] of readBlobs(this.root, wanted)) this.blobs.set(sha, content);
    } catch {
      // Individual reads will retry and report their own failures.
    }
    files.sort();
    skipped.sort((a, b) => (a.path < b.path ? -1 : 1));
    return { files, failures, skipped };
  }

  read(path: string): ReadResult {
    const entries = this.ensure();
    if (this.failure !== undefined) return { kind: "error", message: this.failure };
    if (this.unmerged.includes(path)) return { kind: "error", message: "unmerged (conflicted) in the index" };
    const entry = entries.get(path);
    if (entry?.mode === "120000") return { kind: "error", message: "symbolic link not followed" };
    if (entry?.mode === "160000") return { kind: "error", message: "submodule not followed" };
    if (entry === undefined) {
      // A path below a committed symbolic link is not followed either.
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i++) {
        const prefix = parts.slice(0, i).join("/");
        if (entries.get(prefix)?.mode === "120000") return { kind: "error", message: `'${prefix}' is a symbolic link; not followed` };
      }
      return { kind: "missing" };
    }
    let blob = this.blobs.get(entry.sha);
    if (blob === undefined) {
      try {
        blob = readBlobs(this.root, [entry.sha]).get(entry.sha);
      } catch (error) {
        return { kind: "error", message: errorMessage(error) };
      }
      if (blob === undefined) return { kind: "error", message: `blob ${entry.sha} is missing from the repository` };
      this.blobs.set(entry.sha, blob);
    }
    return { kind: "ok", text: blob.toString("utf8") };
  }
}

/** The Git index: the snapshot a commit would record. Validation for pre-commit reads this. */
export class IndexSource extends GitSource {
  protected loadEntries(): { entries: Entry[]; unmerged: string[] } {
    const out = git(this.root, ["ls-files", "--stage", "-z"]).toString("utf8");
    const entries: Entry[] = [];
    const unmerged = new Set<string>();
    for (const record of out.split("\0")) {
      if (record === "") continue;
      const tab = record.indexOf("\t");
      const [mode, sha, stage] = record.slice(0, tab).split(" ");
      const path = record.slice(tab + 1);
      if (stage !== "0") unmerged.add(path);
      else entries.push({ mode: mode!, sha: sha!, path });
    }
    return { entries, unmerged: [...unmerged].sort() };
  }
}

/** A committed revision. CI and `--since` comparisons read this. */
export class RevisionSource extends GitSource {
  constructor(
    root: string,
    readonly revision: string,
  ) {
    super(root);
  }

  protected loadEntries(): { entries: Entry[]; unmerged: string[] } {
    // Without --full-tree, ls-tree lists only `root`'s subtree, relative to
    // `root`, exactly like ls-files and the working tree do when the project
    // lives in a subdirectory of its repository.
    const out = git(this.root, ["ls-tree", "-r", "-z", "--end-of-options", this.revision]).toString("utf8");
    const entries: Entry[] = [];
    for (const record of out.split("\0")) {
      if (record === "") continue;
      const tab = record.indexOf("\t");
      const [mode, type, sha] = record.slice(0, tab).split(" ");
      if (type !== "blob" && type !== "commit") continue;
      entries.push({ mode: mode!, sha: sha!, path: record.slice(tab + 1) });
    }
    return { entries, unmerged: [] };
  }
}

/** `git rev-parse --git-path <name>` resolved against `root`, or undefined outside a repository. */
export function gitPath(root: string, name: string): string | undefined {
  // A process asks for a few paths of the same repository (caches, ledgers, locks): resolve each once.
  const key = `${root}\0${name}`;
  if (gitPaths.has(key)) return gitPaths.get(key);
  const resolved = resolveGitPath(root, name);
  gitPaths.set(key, resolved);
  return resolved;
}

const gitPaths = new Map<string, string | undefined>();

function resolveGitPath(root: string, name: string): string | undefined {
  try {
    const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-path", name], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.trim();
  } catch {
    return undefined;
  }
}

/** The full commit hash a revision names, or undefined when it names none. */
export function resolveCommit(root: string, revision: string): string | undefined {
  try {
    return git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`]).toString("utf8").trim();
  } catch {
    return undefined;
  }
}

/**
 * Files that differ from `since`, relative to `root` and limited to its
 * subtree: in the working tree (including untracked, non-ignored files), the
 * index, or a later revision.
 */
export function changedPaths(root: string, since: string, snapshot: { kind: "working-tree" } | { kind: "index" } | { kind: "revision"; revision: string }): string[] {
  const split = (out: Buffer): string[] => out.toString("utf8").split("\0").filter((p) => p !== "");
  const base = ["diff", "--relative", "--name-only", "-z", "--no-renames"];
  let paths: string[];
  if (snapshot.kind === "working-tree") {
    paths = [...split(git(root, [...base, since, "--"])), ...split(git(root, ["ls-files", "--others", "--exclude-standard", "-z"]))];
  } else if (snapshot.kind === "index") {
    paths = split(git(root, [...base, "--cached", since, "--"]));
  } else {
    paths = split(git(root, [...base, since, snapshot.revision, "--"]));
  }
  return [...new Set(paths)].sort();
}

/** The last commit on HEAD made before a time (ISO 8601), or undefined when there is none. */
export function commitBefore(root: string, time: string): string | undefined {
  try {
    const out = git(root, ["rev-list", "-1", `--before=${time}`, "HEAD"]).toString("utf8").trim();
    return out === "" ? undefined : out;
  } catch {
    return undefined;
  }
}
