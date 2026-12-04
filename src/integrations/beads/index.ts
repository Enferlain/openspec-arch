/**
 * Beads: the bd CLI wrapper. Bead data is live external state, never part of
 * a Git snapshot (spec: architecture-validation, snapshot-consistent
 * resolution), so every result says whether bd could be read.
 *
 * openspec-arch keeps its own data in bead metadata under flat keys starting
 * with `openspec_arch.`: bd accepts only `[a-zA-Z_][a-zA-Z0-9_./]*` as a key
 * (so not `openspec-arch`), stores `--set-metadata` values as strings, and
 * can filter on such keys (`bd list --metadata-field`). Checked against bd 1.3.2.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Metadata keys openspec-arch writes. Values are strings; structured values are JSON. */
export const META = {
  /** A finding's stable identity (maintenance). */
  finding: "openspec_arch.finding",
  /** The finding's revision when the bead was last written. */
  revision: "openspec_arch.revision",
  /** JSON: the governing fingerprints the bead was reconciled against (`review --bead`). */
  reviewed: "openspec_arch.reviewed",
} as const;

export interface Bead {
  id: string;
  title: string;
  status: string;
  description: string;
  created_at?: string;
  updated_at?: string;
  priority?: number;
  issue_type?: string;
  metadata: Record<string, unknown>;
  /** IDs this bead depends on. */
  dependsOn: string[];
}

export type BeadsRead =
  | { kind: "ok"; beads: Bead[] }
  /** bd is not installed or the directory has no Beads workspace. */
  | { kind: "unavailable"; reason: string }
  | { kind: "error"; reason: string };

export interface BeadsOptions {
  cwd: string;
  /** The bd executable; defaults to `bd` on PATH. */
  bin?: string;
  env?: NodeJS.ProcessEnv;
}

export const isClosed = (bead: Bead): boolean => bead.status === "closed" || bead.status === "tombstone";

/** A metadata value as a string, if it is one. */
export const metaString = (bead: Bead, key: string): string | undefined => {
  const v = bead.metadata[key];
  // bd stores a numeric-looking --set-metadata value as a number.
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;
};

function parseBead(item: unknown): Bead | undefined {
  if (item === null || typeof item !== "object") return undefined;
  const o = item as Record<string, unknown>;
  if (typeof o["id"] !== "string") return undefined;
  let metadata: Record<string, unknown> = {};
  const m = o["metadata"];
  if (m !== null && typeof m === "object" && !Array.isArray(m)) metadata = m as Record<string, unknown>;
  else if (typeof m === "string") {
    try {
      const parsed: unknown = JSON.parse(m);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) metadata = parsed as Record<string, unknown>;
    } catch {
      // Not JSON: no metadata openspec-arch can use.
    }
  }
  const dependsOn: string[] = [];
  if (Array.isArray(o["dependencies"])) {
    for (const d of o["dependencies"] as unknown[]) {
      if (d === null || typeof d !== "object") continue;
      const dep = d as Record<string, unknown>;
      const target = typeof dep["depends_on_id"] === "string" ? dep["depends_on_id"] : typeof dep["id"] === "string" ? dep["id"] : undefined;
      if (target !== undefined && target !== o["id"]) dependsOn.push(target);
    }
  }
  const bead: Bead = {
    id: o["id"],
    title: typeof o["title"] === "string" ? o["title"] : "",
    status: typeof o["status"] === "string" ? o["status"] : "",
    description: typeof o["description"] === "string" ? o["description"] : "",
    metadata,
    dependsOn,
  };
  if (typeof o["created_at"] === "string") bead.created_at = o["created_at"];
  if (typeof o["updated_at"] === "string") bead.updated_at = o["updated_at"];
  if (typeof o["priority"] === "number") bead.priority = o["priority"];
  if (typeof o["issue_type"] === "string") bead.issue_type = o["issue_type"];
  return bead;
}

const failure = (error: unknown): { kind: "unavailable" | "error"; reason: string } => {
  const e = error as NodeJS.ErrnoException & { stderr?: string };
  // execvp reports EACCES, not ENOENT, when bd is found nowhere but some PATH directory can't be searched.
  if (e.code === "ENOENT" || (e.code === "EACCES" && !((e as { path?: string }).path ?? "/").includes("/"))) return { kind: "unavailable", reason: "bd is not installed" };
  const stderr = (e.stderr ?? "").trim();
  if (/no beads|not a beads|no \.beads|not initialized/i.test(stderr)) return { kind: "unavailable", reason: stderr.split("\n")[0] ?? "no Beads workspace" };
  return { kind: "error", reason: stderr === "" ? e.message : (stderr.split("\n")[0] ?? e.message) };
};

const bd = (options: BeadsOptions, args: string[]) =>
  run(options.bin ?? "bd", args, { cwd: options.cwd, env: options.env ?? process.env, maxBuffer: 256 * 1024 * 1024 });

/** Every bead, open and closed. */
export async function listBeads(options: BeadsOptions): Promise<BeadsRead> {
  try {
    const { stdout } = await bd(options, ["list", "--all", "--limit", "0", "--json"]);
    const data: unknown = JSON.parse(stdout.trim() === "" ? "[]" : stdout);
    if (!Array.isArray(data)) return { kind: "error", reason: "bd list --json did not return a list" };
    return { kind: "ok", beads: data.map(parseBead).filter((b): b is Bead => b !== undefined) };
  } catch (error) {
    return failure(error);
  }
}

export type WriteResult<T = undefined> = { ok: true; value: T } | { ok: false; reason: string };

async function write<T>(options: BeadsOptions, args: string[], parse: (stdout: string) => T): Promise<WriteResult<T>> {
  try {
    const { stdout } = await bd(options, args);
    return { ok: true, value: parse(stdout) };
  } catch (error) {
    return { ok: false, reason: failure(error).reason };
  }
}

const setMetadataArgs = (metadata: Record<string, string>): string[] => Object.entries(metadata).flatMap(([k, v]) => ["--set-metadata", `${k}=${v}`]);

export interface NewBead {
  title: string;
  description: string;
  type: "task" | "bug" | "feature" | "chore";
  priority: number;
  metadata: Record<string, string>;
}

/** `bd create … --json`; returns the new bead's ID. */
export function createBead(options: BeadsOptions, bead: NewBead): Promise<WriteResult<string>> {
  const metadata = JSON.stringify(bead.metadata);
  return write(options, ["create", "--title", bead.title, "--description", bead.description, "--type", bead.type, "--priority", String(bead.priority), "--metadata", metadata, "--json"], (stdout) => {
    const parsed = parseBead(JSON.parse(stdout));
    if (parsed === undefined) throw new Error("bd create --json did not return a bead");
    return parsed.id;
  });
}

/** `bd show <id> --json`: one bead as it is now. */
export function showBead(options: BeadsOptions, id: string): Promise<WriteResult<Bead>> {
  return write(options, ["show", id, "--json"], (stdout) => {
    const data: unknown = JSON.parse(stdout);
    const bead = parseBead(Array.isArray(data) ? data[0] : data);
    if (bead === undefined) throw new Error(`bd show ${id} --json did not return a bead`);
    return bead;
  });
}

/** `bd update <id>` with any of a new title, description and metadata keys (other keys are kept). */
export function updateBead(options: BeadsOptions, id: string, change: { title?: string; description?: string; metadata?: Record<string, string> }): Promise<WriteResult> {
  const args = ["update", id];
  if (change.title !== undefined) args.push("--title", change.title);
  if (change.description !== undefined) args.push("--description", change.description);
  args.push(...setMetadataArgs(change.metadata ?? {}));
  return write(options, args, () => undefined);
}

/** Replace a bead's description (`bd update <id> --description`). */
export async function updateBeadDescription(options: BeadsOptions, id: string, description: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const r = await updateBead(options, id, { description });
  return r.ok ? { ok: true } : r;
}

/** `bd dep add <issue> <dependsOn>`: `issue` depends on (is blocked by) `dependsOn`. */
export function addDependency(options: BeadsOptions, issue: string, dependsOn: string): Promise<WriteResult> {
  return write(options, ["dep", "add", issue, dependsOn], () => undefined);
}

export type MemoriesRead = { kind: "ok"; memories: { key: string; content: string }[] } | { kind: "unavailable" | "error"; reason: string };

/** Beads memories (`bd memories --json`: an object of key → content, plus `schema_version`). */
export async function listMemories(options: BeadsOptions): Promise<MemoriesRead> {
  try {
    const { stdout } = await bd(options, ["memories", "--json"]);
    const data: unknown = JSON.parse(stdout.trim() === "" ? "{}" : stdout);
    if (data === null || typeof data !== "object" || Array.isArray(data)) return { kind: "error", reason: "bd memories --json did not return an object" };
    const memories = Object.entries(data as Record<string, unknown>).flatMap(([key, content]) => (key === "schema_version" || typeof content !== "string" ? [] : [{ key, content }]));
    return { kind: "ok", memories: memories.sort((a, b) => (a.key < b.key ? -1 : 1)) };
  } catch (error) {
    return failure(error);
  }
}
