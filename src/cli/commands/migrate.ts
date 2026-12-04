import { readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { applyWrites } from "../../authority/transaction.js";
import { listMemories } from "../../integrations/beads/index.js";
import { inventory, renderInventory } from "../../migration/inventory.js";
import { draftMapping, planRewrites, proposeRewrites, readMapping, type Confirmed, type Proposal } from "../../migration/rewrite.js";
import { findProjectRoot, loadProject } from "../../model/project.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command, Io } from "../types.js";

const USAGE = [
  "openspec-arch migrate inventory <path>… [--identifier <regex>] [--json]",
  "       openspec-arch migrate rewrite-legacy [<legacy-id>…] [--write-mapping <file> | --mapping <file>] [--json]",
].join("\n");

export const migrateCommand: Command = {
  name: "migrate",
  summary: "Bring existing design text in: inventory it, and rewrite legacy citations you confirm",
  usage: USAGE,
  help: `inventory lists the headings, sizes and historical identifiers (like D19) of
existing design files, every place those identifiers are cited (Markdown,
code, tests, beads), what the architecture doesn't account for yet, and Beads
memories citing them. It changes nothing.

rewrite-legacy proposes a §id for each citation of an identifier mapped under
'legacy' in ids.yaml. At a terminal it asks about each one; otherwise
--write-mapping writes them to a file to review, and --mapping applies the
entries confirmed there (apply: true). Nothing else changes.`,
  async run(args, io) {
    const [sub, ...rest] = args;
    const root = findProjectRoot(io.cwd);
    if (sub !== "inventory" && sub !== "rewrite-legacy") {
      io.stderr.write(`Usage: ${USAGE}\n`);
      return ExitCode.Usage;
    }
    if (root === undefined) {
      io.stderr.write("openspec-arch migrate: no OpenSpec project (openspec/ directory) found here or above\n");
      return ExitCode.Usage;
    }
    return sub === "inventory" ? runInventory(root, rest, io) : runRewrite(root, rest, io);
  },
};

async function runInventory(root: string, args: string[], io: Io): Promise<ExitCode> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { identifier: { type: "string" }, json: { type: "boolean" } } });
  } catch (error) {
    io.stderr.write(`openspec-arch migrate: ${error instanceof Error ? error.message : String(error)}\nUsage: ${USAGE}\n`);
    return ExitCode.Usage;
  }
  if (parsed.positionals.length === 0) {
    io.stderr.write(`openspec-arch migrate inventory: name the design files to inventory\nUsage: ${USAGE}\n`);
    return ExitCode.Usage;
  }
  let identifier: RegExp | undefined;
  if (parsed.values.identifier !== undefined) {
    try {
      identifier = new RegExp(parsed.values.identifier);
    } catch (error) {
      io.stderr.write(`openspec-arch migrate: --identifier is not a valid regular expression: ${error instanceof Error ? error.message : String(error)}\n`);
      return ExitCode.Usage;
    }
    if ((new RegExp(`${parsed.values.identifier}|`).exec("")?.length ?? 1) < 2) {
      io.stderr.write("openspec-arch migrate: --identifier needs a capturing group around the identifier, like '^(D\\d+)\\.'\n");
      return ExitCode.Usage;
    }
  }
  const outside = parsed.positionals.filter((p) => relative(root, resolve(io.cwd, p)).startsWith(".."));
  if (outside.length > 0) {
    io.stderr.write(`openspec-arch migrate: ${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} outside the project\n`);
    return ExitCode.Usage;
  }
  const project = await loadProject(root, { env: io.env });
  const memories = await listMemories({ cwd: root, env: io.env });
  const result = inventory({
    project,
    paths: parsed.positionals.map((p) => relative(root, resolve(io.cwd, p)).split("\\").join("/")),
    ...(identifier === undefined ? {} : { identifier }),
    ...(project.beads.kind === "ok" ? { beads: project.beads.beads } : {}),
    memories,
  });
  emit(io.stdout, { data: result, text: renderInventory(result) }, parsed.values.json === true);
  return result.missing.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}

const describe = (p: Proposal): string => `${p.path}:${p.line}  ${p.text.length > 110 ? `${p.text.slice(0, 107)}…` : p.text}`;

async function runRewrite(root: string, args: string[], io: Io): Promise<ExitCode> {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { "write-mapping": { type: "string" }, mapping: { type: "string" }, json: { type: "boolean" } } });
  } catch (error) {
    io.stderr.write(`openspec-arch migrate: ${error instanceof Error ? error.message : String(error)}\nUsage: ${USAGE}\n`);
    return ExitCode.Usage;
  }
  const { values, positionals } = parsed;
  if (values["write-mapping"] !== undefined && values.mapping !== undefined) {
    io.stderr.write("openspec-arch migrate: give --write-mapping or --mapping, not both\n");
    return ExitCode.Usage;
  }
  const project = await loadProject(root, { beads: false });
  const json = values.json === true;

  let confirmed: Confirmed[];
  if (values.mapping !== undefined) {
    let text: string;
    try {
      text = readFileSync(resolve(io.cwd, values.mapping), "utf8");
    } catch (error) {
      io.stderr.write(`openspec-arch migrate: cannot read '${values.mapping}': ${error instanceof Error ? error.message : String(error)}\n`);
      return ExitCode.Usage;
    }
    const m = readMapping(text);
    if (m.kind !== "ok") {
      io.stderr.write(`openspec-arch migrate: ${values.mapping}: ${m.reason}\n`);
      return ExitCode.Usage;
    }
    confirmed = m.confirmed;
  } else {
    if (project.architecture.registry.legacy.size === 0) {
      io.stderr.write("openspec-arch migrate: ids.yaml maps no legacy identifiers; add them under 'legacy' first (see migrate inventory)\n");
      return ExitCode.Findings;
    }
    const unknown = positionals.filter((k) => !project.architecture.registry.legacy.has(k));
    if (unknown.length > 0) {
      io.stderr.write(`openspec-arch migrate: ${unknown.join(", ")} ${unknown.length === 1 ? "isn't" : "aren't"} under 'legacy' in ids.yaml\n`);
      return ExitCode.Usage;
    }
    const proposals = proposeRewrites(project, positionals);
    if (values["write-mapping"] !== undefined) {
      writeFileSync(resolve(io.cwd, values["write-mapping"]), draftMapping(proposals));
      emit(io.stdout, { data: { proposals }, text: `Wrote ${proposals.length} proposed rewrite${proposals.length === 1 ? "" : "s"} to ${values["write-mapping"]}, none confirmed. Review it, set 'to' and 'apply: true' on each you confirm, then: openspec-arch migrate rewrite-legacy --mapping ${values["write-mapping"]}` }, json);
      return ExitCode.Ok;
    }
    if (io.interactive !== true || io.ask === undefined) {
      const lines = [`Proposed rewrites (${proposals.length}); nothing was changed:`];
      for (const p of proposals) lines.push(`  ${describe(p)}`, `      ${p.from} → ${p.candidates.map((c) => `§${c}`).join(" or ")}`);
      lines.push("", "Each must be confirmed: run this at a terminal to be asked about each, or write them to a file to review with --write-mapping <file>.");
      emit(io.stdout, { data: { proposals }, text: lines.join("\n") }, json);
      return ExitCode.Ok;
    }
    confirmed = [];
    for (const [i, p] of proposals.entries()) {
      io.stdout.write(`\n[${i + 1}/${proposals.length}] ${describe(p)}\n`);
      const options = p.candidates.map((c, n) => `${n + 1}) §${c}`).join("  ");
      const answer = (await io.ask(`Rewrite ${p.from} as: ${options}  s) skip  q) stop [s] `)).trim().toLowerCase();
      if (answer === "q") break;
      const n = Number(answer);
      if (Number.isInteger(n) && n >= 1 && n <= p.candidates.length) confirmed.push({ at: p.at, from: p.from, to: p.candidates[n - 1]! });
    }
  }

  const plan = planRewrites(project, confirmed);
  if (plan.writes.length > 0) {
    try {
      applyWrites(root, "rewrite-legacy", plan.writes, { expected: plan.expected });
    } catch (error) {
      io.stderr.write(`openspec-arch migrate: ${error instanceof Error ? error.message : String(error)}\n`);
      return ExitCode.Findings;
    }
  }
  const lines = [`Rewrote ${plan.applied.length} citation${plan.applied.length === 1 ? "" : "s"} in ${plan.writes.length} file${plan.writes.length === 1 ? "" : "s"}.`];
  for (const a of plan.applied) lines.push(`  ${a.at}  ${a.from} → §${a.to}`);
  if (plan.skipped.length > 0) lines.push("", `Skipped (${plan.skipped.length}):`, ...plan.skipped.map((s) => `  ${s.at}  ${s.reason}`));
  emit(io.stdout, { data: { applied: plan.applied, skipped: plan.skipped, files: plan.writes.map((w) => w.path) }, text: lines.join("\n") }, json);
  return plan.skipped.length > 0 ? ExitCode.Findings : ExitCode.Ok;
}
