import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { detectReviewer } from "../../freshness/review.js";
import { applyMaintenance, detectFindings, HANDLING, planMaintenance, type MaintenancePlan, type PlanAction } from "../../maintenance/index.js";
import { buildPackage } from "../../maintenance/package.js";
import { parseReport, recordReported } from "../../maintenance/reported.js";
import { lockProject } from "../../model/lock.js";
import { findProjectRoot, loadProject } from "../../model/project.js";
import { resolveId, resolveSpecRef, specView } from "../../references/index.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command, Io } from "../types.js";

const USAGE = [
  "openspec-arch maintain [--apply] [--json]",
  "       openspec-arch maintain --package <area|id> [--budget <tokens>] [--json]",
  "       openspec-arch maintain --report <file|-> [--json]",
].join("\n");

/** Reads stdin for `--report -`; replaceable in tests. */
let readStdin = (): string => readFileSync(0, "utf8");
export function setReportStdin(reader: () => string): void {
  readStdin = reader;
}

/** How long --apply waits for another run (or any openspec-arch write) to finish: maintenance runs can take a while. */
const APPLY_LOCK_WAIT_MS = 120_000;

const VERB: Record<PlanAction["kind"], string> = { create: "create", update: "update", unchanged: "unchanged", closed: "closed" };

function renderPlan(plan: MaintenancePlan, applied: boolean): string[] {
  const lines = [`Findings (${plan.actions.length}):`];
  if (plan.actions.length === 0) lines.push("  none");
  for (const a of plan.actions) {
    const f = a.finding;
    const bead = a.kind === "create" ? "" : ` bead ${a.bead}`;
    const note = a.kind === "update" ? " (new revision)" : a.kind === "closed" ? " (stays closed; the finding still holds)" : a.kind === "create" && a.supersedes !== undefined ? ` (succeeds ${a.supersedes}, closed while it still holds)` : "";
    lines.push(`  ${VERB[a.kind].padEnd(9)} ${f.identity}${bead}${note}`);
    lines.push(`            ${f.title}  [${HANDLING[f.kind].action}; P${f.priority} ${f.type}]`);
    if (a.dependencies.length > 0) lines.push(`            ${applied ? "made" : "would make"} ${a.dependencies.join(", ")} depend on it`);
  }
  if (plan.resolved.length > 0) {
    lines.push("", "Open maintenance beads whose finding no longer holds (close them when done):");
    for (const r of plan.resolved) lines.push(`  ${r.bead}  ${r.finding}`);
  }
  return lines;
}

export const maintainCommand: Command = {
  name: "maintain",
  summary: "Turn architecture findings into beads, or produce and record semantic review packages",
  usage: USAGE,
  async run(args, io) {
    let parsed;
    try {
      parsed = parseArgs({ args, allowPositionals: false, options: { apply: { type: "boolean" }, json: { type: "boolean" }, package: { type: "string" }, budget: { type: "string" }, report: { type: "string" } } });
    } catch (error) {
      io.stderr.write(`openspec-arch maintain: ${error instanceof Error ? error.message : String(error)}\nUsage: ${USAGE}\n`);
      return ExitCode.Usage;
    }
    const { values } = parsed;
    const json = values.json === true;
    const modes = [values.package !== undefined, values.report !== undefined, values.apply === true].filter(Boolean).length;
    if (modes > 1) {
      io.stderr.write(`openspec-arch maintain: give one of --apply, --package or --report\nUsage: ${USAGE}\n`);
      return ExitCode.Usage;
    }
    if (values.budget !== undefined && values.package === undefined) {
      io.stderr.write("openspec-arch maintain: --budget goes with --package\n");
      return ExitCode.Usage;
    }
    const root = findProjectRoot(io.cwd);
    if (root === undefined) {
      io.stderr.write("openspec-arch maintain: no OpenSpec project (openspec/ directory) found here or above\n");
      return ExitCode.Usage;
    }
    if (values.report !== undefined) return report(root, values.report, io, json);

    // Applying holds the project lock from reading beads to the last write, so two runs can't both see a
    // finding without a bead and create one each; a run waits for (or is refused by) the other.
    const lock = values.apply === true ? lockProject(root, APPLY_LOCK_WAIT_MS) : { release: () => undefined };
    if ("locked" in lock) {
      io.stderr.write(`Refused: another openspec-arch write holds '${lock.locked}'; try again when it finishes\n`);
      return ExitCode.Findings;
    }
    try {
      return await maintain(root, values, io, json);
    } finally {
      lock.release();
    }
  },
};

/** A dry run, an apply (under the caller's lock), or a package. */
async function maintain(root: string, values: { apply?: boolean; package?: string; budget?: string }, io: Io, json: boolean): Promise<ExitCode> {
  const project = await loadProject(root, { env: io.env });
  if (values.package !== undefined) {
    const budget = values.budget === undefined ? undefined : Number(values.budget);
    if (budget !== undefined && (!Number.isInteger(budget) || budget <= 0)) {
      io.stderr.write("openspec-arch maintain: --budget must be a positive whole number of tokens\n");
      return ExitCode.Usage;
    }
    const r = buildPackage(project, values.package, budget === undefined ? {} : { budget });
    if (r.kind !== "ok") {
      io.stderr.write(`openspec-arch maintain: ${r.reason}\n`);
      return ExitCode.Findings;
    }
    emit(io.stdout, { data: r.package, text: r.package.text }, json);
    return ExitCode.Ok;
  }

  if (project.beads.kind !== "ok") {
    io.stderr.write(`openspec-arch maintain: beads could not be read (${project.beads.reason}); maintenance writes findings to beads\n`);
    return ExitCode.Findings;
  }
  const { findings } = await detectFindings({ project, beads: project.beads.beads });
  const plan = planMaintenance(findings, project.beads.beads);
  if (values.apply !== true) {
    const lines = [...renderPlan(plan, false), "", "Dry run: nothing changed (bead data read live). To write these beads: openspec-arch maintain --apply"];
    emit(io.stdout, { data: { applied: false, ...plan }, text: lines.join("\n") }, json);
    return ExitCode.Ok;
  }
  const outcome = await applyMaintenance(plan, { cwd: root, env: io.env });
  const lines = [
    ...renderPlan(plan, true),
    "",
    `Created ${outcome.created.length}${outcome.created.length === 0 ? "" : ` (${outcome.created.map((c) => c.bead).join(", ")})`}, updated ${outcome.updated.length}, ${outcome.dependencies.length} dependencies added.`,
    ...outcome.failures.map((f) => `Failed: ${f.identity}: ${f.reason}`),
  ];
  emit(io.stdout, { data: { applied: true, ...plan, outcome }, text: lines.join("\n") }, json);
  return outcome.failures.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}

async function report(root: string, from: string, io: Io, json: boolean): Promise<ExitCode> {
  let text: string;
  try {
    text = from === "-" ? readStdin() : readFileSync(resolve(io.cwd, from), "utf8");
  } catch (error) {
    io.stderr.write(`openspec-arch maintain: cannot read '${from}': ${error instanceof Error ? error.message : String(error)}\n`);
    return ExitCode.Usage;
  }
  const parsed = parseReport(text);
  if (parsed.kind !== "ok") {
    io.stderr.write(`openspec-arch maintain: ${parsed.reason}\n`);
    return ExitCode.Usage;
  }
  // Every ID must name accepted architecture or a spec requirement, so a proposal points at something real.
  const project = await loadProject(root, { beads: false });
  const unknown = [...new Set(parsed.findings.flatMap((f) => f.ids))].filter((id) => {
    if (id.startsWith("spec:")) return !["capability", "requirement", "renamed"].includes(resolveSpecRef(specView(project.specs), id.slice(5)).kind);
    const r = resolveId(project.architecture.accepted.units, project.architecture.registry, id);
    return !(r.kind === "declared" || (r.kind === "renamed" && r.unit !== undefined));
  });
  if (unknown.length > 0) {
    io.stderr.write(`openspec-arch maintain: the report names IDs that don't resolve in accepted architecture or the specs: ${unknown.join(", ")}; nothing was recorded\n`);
    return ExitCode.Usage;
  }
  const result = recordReported(root, parsed.findings, { ...(parsed.package === undefined ? {} : { package: parsed.package }), reporter: detectReviewer(io.env, root, io.interactive === true) });
  if (result.locked !== undefined) {
    io.stderr.write(`Refused: another write holds '${result.locked}'; try again\n`);
    return ExitCode.Findings;
  }
  const lines = [
    `Recorded ${result.recorded.length} proposed finding${result.recorded.length === 1 ? "" : "s"}${result.existing.length === 0 ? "" : ` (${result.existing.length} already recorded)`}.`,
    ...result.recorded.map((p) => `  ${p}`),
    "They change no architecture and block nothing. `openspec-arch maintain` lists the beads they would become.",
  ];
  emit(io.stdout, { data: result, text: lines.join("\n") }, json);
  return ExitCode.Ok;
}
