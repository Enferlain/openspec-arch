/**
 * Beads: the bd CLI wrapper. Bead data is live external state, never part of
 * a Git snapshot (spec: architecture-validation, snapshot-consistent
 * resolution), so every result says whether bd could be read.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Bead {
  id: string;
  title: string;
  status: string;
  description: string;
  created_at?: string;
  updated_at?: string;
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

/** Every bead, open and closed. */
export async function listBeads(options: BeadsOptions): Promise<BeadsRead> {
  try {
    const { stdout } = await run(options.bin ?? "bd", ["list", "--all", "--limit", "0", "--json"], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      maxBuffer: 256 * 1024 * 1024,
    });
    const data: unknown = JSON.parse(stdout === "" ? "[]" : stdout);
    if (!Array.isArray(data)) return { kind: "error", reason: "bd list --json did not return a list" };
    const beads: Bead[] = [];
    for (const item of data) {
      if (item === null || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      if (typeof o["id"] !== "string") continue;
      const bead: Bead = {
        id: o["id"],
        title: typeof o["title"] === "string" ? o["title"] : "",
        status: typeof o["status"] === "string" ? o["status"] : "",
        description: typeof o["description"] === "string" ? o["description"] : "",
      };
      if (typeof o["created_at"] === "string") bead.created_at = o["created_at"];
      if (typeof o["updated_at"] === "string") bead.updated_at = o["updated_at"];
      beads.push(bead);
    }
    return { kind: "ok", beads };
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stderr?: string };
    if (e.code === "ENOENT") return { kind: "unavailable", reason: "bd is not installed" };
    const stderr = (e.stderr ?? "").trim();
    if (/no beads|not a beads|no \.beads|not initialized/i.test(stderr)) return { kind: "unavailable", reason: stderr.split("\n")[0] ?? "no Beads workspace" };
    return { kind: "error", reason: stderr === "" ? e.message : (stderr.split("\n")[0] ?? e.message) };
  }
}

/** Replace a bead's description (`bd update <id> --description`). */
export async function updateBeadDescription(options: BeadsOptions, id: string, description: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    await run(options.bin ?? "bd", ["update", id, "--description", description], { cwd: options.cwd, env: options.env ?? process.env });
    return { ok: true };
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stderr?: string };
    return { ok: false, reason: (e.stderr ?? "").trim().split("\n")[0] || e.message };
  }
}
