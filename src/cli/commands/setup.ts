import { parseArgs } from "node:util";
import { applyWrites, SnapshotSource, TransactionError } from "../../authority/transaction.js";
import { findProjectRoot, loadProject } from "../../model/project.js";
import { checkGenerated } from "../../setup/generated.js";
import { checkInit, planInit } from "../../setup/init.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command, Io } from "../types.js";

function flags(io: Io, command: Command, args: string[], options: Record<string, { type: "boolean" }>): Record<string, boolean | undefined> | undefined {
  try {
    const parsed = parseArgs({ args, options: { ...options, json: { type: "boolean" } }, allowPositionals: false });
    return parsed.values as Record<string, boolean | undefined>;
  } catch (error) {
    io.stderr.write(`openspec-arch ${command.name}: ${error instanceof Error ? error.message : String(error)}\nUsage: ${command.usage}\n`);
    return undefined;
  }
}

function apply(io: Io, name: string, root: string, snapshot: SnapshotSource, writes: { path: string; content: string | null }[]): boolean {
  try {
    applyWrites(root, name, writes, { expected: snapshot.expected(writes) });
    return true;
  } catch (error) {
    if (!(error instanceof TransactionError)) throw error;
    io.stderr.write(`openspec-arch ${name}: ${error.message}\n`);
    return false;
  }
}

export const initCommand: Command = {
  name: "init",
  summary: "Install the arch schema, the openspec-arch skills and the managed block in AGENTS.md and CLAUDE.md",
  usage: "openspec-arch init [--adapter claude-code] [--check]",
  help: `Installs, in an OpenSpec project:
  openspec/schemas/arch/        the arch schema (openspec new change <c> --schema arch)
  .agents/skills/openspec-arch*  the skills (and .claude/skills/ when the project has it)
  AGENTS.md, CLAUDE.md          a managed block pointing agents to prime and the skills
With --adapter claude-code, also .claude/settings.json: the hooks that give agents
architecture context on reads and searches and check bead writes, and a rule
making \`openspec-arch accept\` ask for permission. Other hooks and settings are kept.
Nothing of OpenSpec's is changed, nor any text outside the managed block.
Running it again updates only what is openspec-arch's. --check reports, for each
piece, whether it is up to date with this version, outdated or absent, and
changes nothing (exit 1 when anything is outdated or absent).`,
  async run(args, io) {
    let adapter: string | undefined;
    let check = false;
    try {
      const parsed = parseArgs({ args, options: { adapter: { type: "string" }, check: { type: "boolean" }, json: { type: "boolean" } }, allowPositionals: false });
      adapter = parsed.values.adapter;
      check = parsed.values.check === true;
    } catch (error) {
      io.stderr.write(`openspec-arch init: ${error instanceof Error ? error.message : String(error)}\nUsage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    if (adapter !== undefined && adapter !== "claude-code") {
      io.stderr.write(`openspec-arch init: no adapter '${adapter}'; available: claude-code (other harnesses: docs/adapters/)\n`);
      return ExitCode.Usage;
    }
    const values = { json: args.includes("--json") };
    const root = findProjectRoot(io.cwd);
    if (root === undefined) {
      io.stderr.write("openspec-arch init: no OpenSpec project here; run `openspec init` first\n");
      return ExitCode.Usage;
    }
    const snapshot = new SnapshotSource(root);
    if (check) {
      const state = checkInit(root, snapshot);
      const rows: [string, string | undefined][] = [
        ["arch schema", state.schema],
        ["skills", state.skills],
        ["managed block", state.managedBlock],
        ["Claude Code adapter", state.claudeCode ?? (adapter === "claude-code" ? "absent" : undefined)],
      ];
      const shown = rows.filter((r): r is [string, string] => r[1] !== undefined);
      const text = [...shown.map(([name, s]) => `${s === "up to date" ? "✓" : "⚠"} ${name}: ${s}`), ...state.refused.map((r) => `⚠ ${r}`)];
      const stale = shown.some(([, s]) => s !== "up to date") || state.refused.length > 0;
      if (stale) text.push("Run: openspec-arch init" + (adapter === "claude-code" || state.claudeCode !== undefined ? " --adapter claude-code" : ""));
      emit(io.stdout, { data: { ...state, ...(adapter === "claude-code" && state.claudeCode === undefined ? { claudeCode: "absent" } : {}) }, text: text.join("\n") }, values.json);
      return stale ? ExitCode.Findings : ExitCode.Ok;
    }
    const plan = planInit(root, snapshot, adapter === "claude-code" ? { adapter: "claude-code" } : {});
    if (plan.refused.length > 0) {
      io.stderr.write(`openspec-arch init: refused; nothing was changed:\n${plan.refused.map((r) => `  ${r}\n`).join("")}`);
      return ExitCode.Findings;
    }
    if (plan.writes.length > 0 && !apply(io, "init", root, snapshot, plan.writes)) return ExitCode.Findings;
    const written = plan.writes.filter((w) => w.content !== null).map((w) => w.path);
    const removed = plan.writes.filter((w) => w.content === null).map((w) => w.path);
    const text =
      plan.writes.length === 0
        ? "Already installed; nothing changed."
        : [`Installed openspec-arch: ${written.length} files written${removed.length === 0 ? "" : `, ${removed.length} removed`}.`, ...written.map((p) => `  ${p}`), ...removed.map((p) => `  removed ${p}`), "", "New architecture changes: openspec new change <name> --schema arch"].join("\n");
    emit(io.stdout, { data: { written, removed, unchanged: plan.unchanged }, text }, values["json"] === true);
    return ExitCode.Ok;
  },
};

export const generateCommand: Command = {
  name: "generate",
  summary: "Rebuild the generated architecture blocks in enrolled instruction files",
  usage: "openspec-arch generate [--check]",
  help: `Blocks marked <!-- BEGIN OPENSPEC-ARCH GENERATED: <id>, <id> --> … <!-- END OPENSPEC-ARCH GENERATED -->
in instruction files enrolled in openspec/arch.yaml are filled with those IDs' governing text.
Only blocks whose content differs are rewritten; nothing outside them changes. --check only reports.`,
  async run(args, io) {
    const values = flags(io, this, args, { check: { type: "boolean" } });
    if (values === undefined) return ExitCode.Usage;
    const root = findProjectRoot(io.cwd);
    if (root === undefined) {
      io.stderr.write("openspec-arch generate: no OpenSpec project (openspec/ directory) found here or above\n");
      return ExitCode.Usage;
    }
    const snapshot = new SnapshotSource(root);
    const project = await loadProject(root, { source: snapshot, beads: false });
    const result = checkGenerated(project);
    const errors = result.diagnostics.filter((d) => d.severity === "error");
    if (errors.length > 0) {
      io.stderr.write(`openspec-arch generate: ${errors.map((e) => `${e.path}:${e.line ?? 1}  ${e.message}`).join("\n  ")}\n`);
      return ExitCode.Findings;
    }
    if (values["check"] === true) {
      emit(io.stdout, { data: { outdated: result.rewritten }, text: result.rewritten.length === 0 ? "Generated blocks are up to date." : `Out of date: ${result.rewritten.join(", ")}` }, values["json"] === true);
      return result.rewritten.length === 0 ? ExitCode.Ok : ExitCode.Findings;
    }
    if (result.writes.length > 0 && !apply(io, "generate", root, snapshot, result.writes)) return ExitCode.Findings;
    emit(io.stdout, { data: { rewritten: result.rewritten }, text: result.rewritten.length === 0 ? "Generated blocks are up to date." : `Rewrote: ${result.rewritten.join(", ")}` }, values["json"] === true);
    return ExitCode.Ok;
  },
};
