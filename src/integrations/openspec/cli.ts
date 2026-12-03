/**
 * The `openspec` CLI, used only for version detection (spec:
 * openspec-integration, OpenSpec read from its documented files). Specs and
 * changes are always read from their files, never through OpenSpec's
 * internals.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { findBlocks } from "../../setup/blocks.js";
import { INSTRUCTION_FILES, MANAGED_ARGUMENT, MANAGED_TAG, SCHEMA_DIR, shippedSkills } from "../../setup/init.js";

const run = promisify(execFile);

export type OpenSpecVersion = { kind: "ok"; version: string } | { kind: "unavailable"; reason: string };

export async function detectOpenSpec(options: { cwd: string; env?: NodeJS.ProcessEnv; bin?: string }): Promise<OpenSpecVersion> {
  try {
    const { stdout } = await run(options.bin ?? "openspec", ["--version"], { cwd: options.cwd, env: options.env ?? process.env, timeout: 5_000 });
    const version = /\d+\.\d+\.\d+(?:[-+][\w.-]+)?/.exec(stdout)?.[0];
    return version === undefined ? { kind: "unavailable", reason: `unrecognized version output '${stdout.trim()}'` } : { kind: "ok", version };
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    return { kind: "unavailable", reason: e.code === "ENOENT" ? "the openspec CLI is not installed" : e.message.split("\n")[0]! };
  }
}

export interface Integrations {
  openspec: OpenSpecVersion;
  /** OpenSpec's lifecycle actions (`change.archive.before`), through which the archive check would run. */
  lifecycle: { available: boolean; reason: string };
  schema: boolean;
  skills: { installed: string[]; missing: string[] };
  managedBlock: string[];
}

/**
 * Which integrations are in place. No OpenSpec release so far (through
 * 2.2.0) has lifecycle actions, so the archive check runs from the
 * openspec-arch skills and the arch schema's apply instructions.
 */
export async function integrations(root: string, options: { env?: NodeJS.ProcessEnv; bin?: string } = {}): Promise<Integrations> {
  const openspec = await detectOpenSpec({ cwd: root, ...options });
  const lifecycle =
    openspec.kind === "ok"
      ? { available: false, reason: `OpenSpec ${openspec.version} has no change.archive.before lifecycle action; the archive check runs from the openspec-arch-apply skill and the arch schema's instructions` }
      : { available: false, reason: "OpenSpec was not detected" };
  const skills = shippedSkills();
  const installed = skills.filter((s) => existsSync(join(root, ".agents/skills", s, "SKILL.md")));
  const managedBlock = INSTRUCTION_FILES.filter((f) => {
    try {
      const scan = findBlocks(readFileSync(join(root, f), "utf8"), MANAGED_TAG, MANAGED_ARGUMENT);
      return scan.kind === "ok" && scan.blocks.length > 0;
    } catch {
      return false;
    }
  });
  return { openspec, lifecycle, schema: existsSync(join(root, SCHEMA_DIR, "schema.yaml")), skills: { installed, missing: skills.filter((s) => !installed.includes(s)) }, managedBlock: [...managedBlock] };
}

export function renderIntegrations(i: Integrations): string[] {
  return [
    i.openspec.kind === "ok" ? `OpenSpec ${i.openspec.version}: specs and changes read from their files` : `OpenSpec: not detected (${i.openspec.reason}); specs and changes are still read from their files`,
    `  arch schema: ${i.schema ? "installed" : "not installed (openspec-arch init)"}`,
    `  skills: ${i.skills.missing.length === 0 ? "installed" : `${i.skills.missing.join(", ")} missing (openspec-arch init)`}`,
    `  managed block: ${i.managedBlock.length === 0 ? "absent (openspec-arch init)" : i.managedBlock.join(", ")}`,
    `  lifecycle integration: unavailable: ${i.lifecycle.reason}`,
  ];
}
