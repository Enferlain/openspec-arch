/**
 * The `openspec` CLI, used only for version detection (spec:
 * openspec-integration, OpenSpec read from its documented files). Specs and
 * changes are always read from their files, never through OpenSpec's
 * internals.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { checkInit, type ComponentState, type InitCheck } from "../../setup/init.js";
import { WorkingTreeSource } from "../git/file-source.js";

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
  /** What `openspec-arch init` installed, compared with what this version would write. */
  installed: InitCheck;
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
  return { openspec, lifecycle, installed: checkInit(root, new WorkingTreeSource(root)) };
}

const describe = (state: ComponentState, absent: string): string =>
  state === "up to date" ? "up to date" : state === "outdated" ? "outdated (openspec-arch init updates it)" : absent;

export function renderIntegrations(i: Integrations): string[] {
  const lines = [
    i.openspec.kind === "ok" ? `OpenSpec ${i.openspec.version}: specs and changes read from their files` : `OpenSpec: not detected (${i.openspec.reason}); specs and changes are still read from their files`,
    `  arch schema: ${describe(i.installed.schema, "not installed (openspec-arch init)")}`,
    `  skills: ${describe(i.installed.skills, "not installed (openspec-arch init)")}`,
    `  managed block: ${describe(i.installed.managedBlock, "absent (openspec-arch init)")}`,
  ];
  if (i.installed.claudeCode !== undefined) lines.push(`  Claude Code adapter: ${describe(i.installed.claudeCode, "absent")}`);
  if (i.installed.codex !== undefined) lines.push(`  Codex adapter: ${describe(i.installed.codex, "absent")}`);
  lines.push(`  lifecycle integration: unavailable: ${i.lifecycle.reason}`);
  return lines;
}
