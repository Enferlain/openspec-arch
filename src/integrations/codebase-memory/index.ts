/**
 * The Codebase Memory code-evidence provider (spec: code-evidence), over its
 * command-line interface: `codebase-memory-mcp cli <tool> --format json`.
 * Detected at runtime; reports its version and whether its index covers the
 * project. It reads the index only: it never runs `index_repository`.
 *
 * Checked against codebase-memory-mcp 0.12.1: `list_projects` (projects with
 * `root_path`), `index_status` (`status`, `indexed_at`, `parse_partial`,
 * `parse_unusable`), `detect_changes` (changed `seeds` and `impacted` callers,
 * compared with its own base, by default the upstream branch, including
 * uncommitted changes; `--scope tests` is experimental), `query_graph`
 * (Cypher; `Section` nodes `MENTIONS` code), `trace_path`.
 */
import { execFile } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Answer, Candidate, Coverage, Provider } from "../evidence/index.js";

const run = promisify(execFile);

/** Executable names tried in order. */
export const CODEBASE_MEMORY_BINARIES = ["codebase-memory-mcp", "codebase-memory"];
const TIMEOUT_MS = 20_000;

export interface CodebaseMemoryOptions {
  root: string;
  env?: NodeJS.ProcessEnv;
  /** An explicit executable; otherwise the names above on PATH. */
  bin?: string;
}

export class CodebaseMemoryProvider implements Provider {
  readonly name = "codebase-memory";
  private bin: string | undefined;
  private project: Promise<{ name: string; root: string } | undefined> | undefined;
  private changes: Promise<Record<string, unknown>> | undefined;
  /** Aborts every subprocess still running when the caller gives up (the evidence deadline). */
  private readonly abort = new AbortController();

  constructor(private readonly options: CodebaseMemoryOptions) {}

  private async exec(args: string[]): Promise<string> {
    const { stdout } = await run(this.bin!, args, { cwd: this.options.root, env: this.options.env ?? process.env, timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, signal: this.abort.signal });
    return stdout;
  }

  private async tool(name: string, flags: Record<string, string | number>): Promise<Record<string, unknown>> {
    const args = ["cli", "--quiet", name, ...Object.entries(flags).flatMap(([k, v]) => [`--${k}`, String(v)]), "--format", "json"];
    const out = await this.exec(args);
    const data: unknown = JSON.parse(out);
    if (data === null || typeof data !== "object") throw new Error(`${name} returned no JSON object`);
    const o = data as Record<string, unknown>;
    if (typeof o["error"] === "string") throw new Error(`${name}: ${o["error"]}`);
    return o;
  }

  /** Stop every subprocess still running; later calls fail at once. */
  cancel(): void {
    this.abort.abort();
  }

  async detect(): Promise<{ available: true; version: string } | { available: false; reason: string }> {
    for (const bin of this.options.bin === undefined ? CODEBASE_MEMORY_BINARIES : [this.options.bin]) {
      try {
        const { stdout } = await run(bin, ["--version"], { cwd: this.options.root, env: this.options.env ?? process.env, timeout: TIMEOUT_MS });
        this.bin = bin;
        const version = stdout.trim().split("\n")[0]!.replace(/^codebase-memory(-mcp)?\s+/, "");
        return { available: true, version };
      } catch (error) {
        // execvp reports EACCES, not ENOENT, when the name is found nowhere but some PATH directory can't be searched.
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || (code === "EACCES" && !bin.includes("/"))) continue;
        return { available: false, reason: `${bin} --version failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}` };
      }
    }
    return { available: false, reason: "the codebase-memory CLI is not installed" };
  }

  /** The indexed project covering the root: the one whose root is the deepest at or above it. */
  private findProject(): Promise<{ name: string; root: string } | undefined> {
    if (this.project === undefined) {
      this.project = (async () => {
        // Names and roots only: without counts and sizes the listing is several times faster.
        const data = await this.tool("list_projects", { limit: 10000, "metadata-only": "true" });
        const root = canonicalPath(this.options.root);
        let best: { name: string; root: string } | undefined;
        for (const p of Array.isArray(data["projects"]) ? (data["projects"] as Record<string, unknown>[]) : []) {
          if (typeof p["name"] !== "string" || typeof p["root_path"] !== "string") continue;
          const r = canonicalPath(p["root_path"]);
          const covers = root === r || root.startsWith(r === "/" ? "/" : `${r}/`);
          if (covers && (best === undefined || r.length > best.root.length)) best = { name: p["name"], root: r };
        }
        return best;
      })();
    }
    return this.project;
  }

  private async indexed<T>(f: (project: string) => Promise<Answer<T>>): Promise<Answer<T>> {
    const project = await this.findProject();
    if (project === undefined) return { kind: "unsupported", reason: "no codebase-memory index covers this project" };
    return f(project.name);
  }

  async coverage(): Promise<Answer<Coverage>> {
    const project = await this.findProject();
    if (project === undefined) return { kind: "ok", value: { state: "unknown", detail: "no codebase-memory index covers this project (codebase-memory-mcp cli index_repository creates one)" } };
    const root = canonicalPath(this.options.root);
    const scope = `project ${project.name}${project.root === root ? "" : `, indexed at ${project.root}, which contains this project; its evidence may come from outside it`}`;
    const s = await this.tool("index_status", { project: project.name });
    const status = typeof s["status"] === "string" ? s["status"] : "unknown";
    if (status !== "ready") return { kind: "ok", value: { state: "unknown", detail: `index status '${status}'`, scope } };
    const files = (k: string): { count: number; files: string[] } => {
      const v = (s[k] ?? {}) as { count?: unknown; files?: unknown };
      const list = Array.isArray(v.files) ? v.files.flatMap((f) => (typeof f === "string" ? [f] : f !== null && typeof f === "object" && typeof (f as { path?: unknown }).path === "string" ? [(f as { path: string }).path] : [])) : [];
      return { count: typeof v.count === "number" ? v.count : list.length, files: list };
    };
    const partial = [files("parse_partial"), files("parse_unusable")];
    const partialCount = partial.reduce((n, p) => n + p.count, 0);
    const partialFiles = partial.flatMap((p) => p.files);
    const partialText =
      partialCount === 0 ? "" : `${partialCount} files parsed partly or not at all${partialFiles.length === 0 ? "" : ` (${partialFiles.slice(0, 5).join(", ")}${partialFiles.length > 5 ? ", …" : ""})`}`;
    const indexedAt = typeof s["indexed_at"] === "string" ? s["indexed_at"] : undefined;
    // Without the time of the index nothing says it's fresh.
    if (indexedAt === undefined) return { kind: "ok", value: { state: "unknown", detail: `codebase-memory gives no indexing time${partialText === "" ? "" : `; ${partialText}`}`, scope } };
    const newest = await newestChange(this.options.root, this.options.env, this.abort.signal);
    if (newest !== undefined && !(Date.parse(indexedAt) >= newest.time)) {
      const detail = `indexed at ${indexedAt}, older than the working tree (${newest.what} at ${new Date(newest.time).toISOString()})${partialText === "" ? "" : `; also ${partialText}`}`;
      return { kind: "ok", value: { state: "stale", detail, scope } };
    }
    if (partialCount > 0) return { kind: "ok", value: { state: "partial", detail: partialText, scope } };
    return { kind: "ok", value: { state: "fresh", detail: `indexed at ${indexedAt}`, scope } };
  }

  private detectChanges(project: string): Promise<Record<string, unknown>> {
    // A generous output budget: past it, codebase-memory truncates its answer (reported below as partial).
    this.changes ??= this.tool("detect_changes", { project, scope: "impact", seeds: "list", "seed-limit": 500, limit: 500, "max-output-tokens": 60000 });
    return this.changes;
  }

  changedSymbols(): Promise<Answer<{ base: string; symbols: Candidate[] }>> {
    return this.indexed(async (project) => {
      const d = await this.detectChanges(project);
      const seeds = Array.isArray(d["seeds"]) ? (d["seeds"] as Record<string, unknown>[]) : [];
      const base = typeof d["base"] === "string" ? d["base"] : "a base it didn't name";
      const symbols = seeds.flatMap((s): Candidate[] => (typeof s["qn"] !== "string" ? [] : [{ kind: "symbol", name: s["qn"], ...pathLine(s["file"], s["start"]) }]));
      const partial = truncation(d, [["seed_total", symbols.length, "changed symbols", "seed_has_more"], ["changed_total", Array.isArray(d["changed_files"]) ? d["changed_files"].length : 0, "changed files", "changed_has_more"]]);
      return { kind: "ok", value: { base, symbols }, ...(partial === undefined ? {} : { partial }) };
    });
  }

  consumers(symbols: Candidate[]): Promise<Answer<Candidate[]>> {
    return this.indexed(async (project) => {
      const d = await this.detectChanges(project);
      const callers = (Array.isArray(d["impacted"]) ? (d["impacted"] as Record<string, unknown>[]) : []).flatMap((c): Candidate[] =>
        typeof c["qn"] !== "string" ? [] : [{ kind: "caller", name: c["qn"], ...pathLine(c["file"], undefined) }],
      );
      // Documents mentioning a changed symbol, or a changed file.
      const names = symbols.map((s) => s.name).slice(0, 200);
      const files = (Array.isArray(d["changed_files"]) ? (d["changed_files"] as unknown[]) : []).filter((f): f is string => typeof f === "string").slice(0, 200);
      const docs: Candidate[] = [];
      let docsCut: string | undefined;
      if (names.length > 0 || files.length > 0) {
        const q = await this.tool("query_graph", {
          project,
          "max-rows": 500,
          query: `MATCH (s:Section)-[:MENTIONS]->(f) WHERE f.qualified_name IN [${cypherList(names)}] OR (f.label = 'File' AND f.file_path IN [${cypherList(files)}]) RETURN s.file_path, s.name, s.start_line, f.qualified_name, f.label, f.file_path`,
        });
        const rows = Array.isArray(q["rows"]) ? (q["rows"] as unknown[][]) : [];
        if (q["has_more"] === true || q["truncated"] === true || (typeof q["total"] === "number" && q["total"] > rows.length)) docsCut = `${rows.length} of ${typeof q["total"] === "number" ? q["total"] : "more"} document mentions`;
        for (const row of rows) {
          const [path, name, line, qn, label, file] = row;
          const via = label === "File" && typeof file === "string" ? file : qn;
          if (typeof name === "string") docs.push({ kind: "document", name, ...pathLine(path, line), ...(typeof via === "string" ? { via } : {}) });
        }
      }
      const cut = truncation(d, [["impacted_total", callers.length, "callers", "impacted_has_more"], ["seed_total", names.length, "changed symbols searched for mentions", "seed_has_more"]]);
      const partial = [cut, docsCut === undefined ? undefined : `codebase-memory returned ${docsCut}`].filter((x) => x !== undefined).join("; ") || undefined;
      return { kind: "ok", value: [...callers, ...docs], ...(partial === undefined ? {} : { partial }) };
    });
  }

  relatedSymbols(symbol: Candidate): Promise<Answer<Candidate[]>> {
    return this.indexed(async (project) => {
      const q = await this.tool("query_graph", {
        project,
        "max-rows": 100,
        query: `MATCH (a)-[:SEMANTICALLY_RELATED|SIMILAR_TO|FILE_CHANGES_WITH]-(b) WHERE a.qualified_name = ${cypherList([symbol.name])} RETURN b.qualified_name, b.file_path, b.start_line`,
      });
      const rows = Array.isArray(q["rows"]) ? (q["rows"] as unknown[][]) : [];
      return { kind: "ok", value: rows.flatMap((r): Candidate[] => (typeof r[0] !== "string" ? [] : [{ kind: "symbol", name: r[0], ...pathLine(r[1], r[2]) }])) };
    });
  }

  affectedTests(): Promise<Answer<Candidate[]>> {
    return this.indexed(async (project) => {
      const d = await this.tool("detect_changes", { project, scope: "tests" });
      const t = (d["test_impact"] ?? {}) as Record<string, unknown>;
      const receipt = (t["receipt"] ?? {}) as Record<string, unknown>;
      const coverage = (receipt["coverage"] ?? {}) as Record<string, unknown>;
      if (coverage["state"] === "unavailable" || t["decision"] === undefined) {
        return { kind: "unsupported", reason: "codebase-memory has no test coverage data for this project (its test impact is experimental)" };
      }
      const lanes = Array.isArray(t["lanes"]) ? (t["lanes"] as unknown[]) : [];
      const tests = lanes.flatMap((l): Candidate[] => {
        if (typeof l === "string") return [{ kind: "test", name: l }];
        const o = (l ?? {}) as Record<string, unknown>;
        const name = o["name"] ?? o["test"] ?? o["file"];
        return typeof name === "string" ? [{ kind: "test", name, ...pathLine(o["file"], undefined) }] : [];
      });
      return { kind: "ok", value: tests };
    });
  }
}

/** Cypher string literals, comma-separated. */
const cypherList = (values: string[]): string => values.map((v) => `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`).join(", ");

function pathLine(path: unknown, line: unknown): { path?: string; line?: number } {
  const n = typeof line === "number" ? line : typeof line === "string" && /^\d+$/.test(line) ? Number(line) : undefined;
  return { ...(typeof path === "string" && path !== "" ? { path } : {}), ...(n === undefined ? {} : { line: n }) };
}

/** A path resolved through symbolic links, without a trailing slash, for comparing roots. */
function canonicalPath(path: string): string {
  let p = path;
  try {
    p = realpathSync(path);
  } catch {
    // keep as given
  }
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/**
 * What codebase-memory left out of a `detect_changes` answer: it truncates at an output budget and pages
 * long lists. Undefined when the answer is complete.
 */
function truncation(d: Record<string, unknown>, lists: [totalKey: string, returned: number, what: string, moreKey: string][]): string | undefined {
  const parts: string[] = [];
  for (const [totalKey, returned, what, moreKey] of lists) {
    const total = typeof d[totalKey] === "number" ? (d[totalKey] as number) : undefined;
    if ((total !== undefined && total > returned) || d[moreKey] === true) parts.push(`${returned} of ${total ?? "more"} ${what}`);
  }
  if (parts.length === 0 && d["truncated"] !== true) return undefined;
  const reason = typeof d["truncation_reason"] === "string" ? ` (${d["truncation_reason"]})` : "";
  return `codebase-memory truncated its answer${reason}${parts.length === 0 ? "" : `: ${parts.join(", ")}`}`;
}

const gitAsync = async (root: string, args: string[], env?: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string> =>
  (await run("git", args, { cwd: root, env: env ?? process.env, timeout: 10_000, maxBuffer: 64 * 1024 * 1024, ...(signal === undefined ? {} : { signal }) })).stdout;

/**
 * The latest change to the working tree Git knows of: the last move of HEAD (a commit, checkout or reset,
 * from the reflog), or a modified, added or deleted file (a deletion by its directory's time).
 */
async function newestChange(root: string, env?: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ time: number; what: string } | undefined> {
  let newest: { time: number; what: string } | undefined;
  const consider = (time: number, what: string): void => {
    if (!Number.isNaN(time) && (newest === undefined || time > newest.time)) newest = { time, what };
  };
  try {
    const head = (await gitAsync(root, ["log", "-1", "--format=%cI"], env, signal)).trim();
    consider(Date.parse(head), "the last commit");
    const moved = /\{(\d+)\}/.exec(await gitAsync(root, ["reflog", "-1", "--date=unix", "--format=%gd"], env, signal).catch(() => ""));
    if (moved !== null) consider(Number(moved[1]) * 1000, "the last checkout or commit");
    const top = (await gitAsync(root, ["rev-parse", "--show-toplevel"], env, signal)).trim();
    const entries = (await gitAsync(root, ["--no-optional-locks", "status", "--porcelain", "-z"], env, signal)).split("\0");
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (entry.length < 4) continue;
      const status = entry.slice(0, 2);
      const path = entry.slice(3);
      // A rename or copy is followed by its source path, which is no entry of its own.
      if (status.includes("R") || status.includes("C")) i++;
      const full = join(top, path);
      try {
        consider(statSync(full).mtimeMs, path);
      } catch {
        // Deleted: its directory changed when it was.
        try {
          consider(statSync(dirname(full)).mtimeMs, `${path} (deleted)`);
        } catch {
          // its directory is gone too
        }
      }
    }
  } catch {
    return newest;
  }
  return newest;
}
