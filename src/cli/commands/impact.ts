import { parseArgs } from "node:util";
import { diffImpact } from "../../freshness/diff.js";
import { resolveCommit, RevisionSource } from "../../integrations/git/git-sources.js";
import { findProjectRoot, loadProject } from "../../model/project.js";
import { resolveId, resolveSpecRef, specView, targetKey, type RelationshipKind, type ResolvedRelationship } from "../../references/index.js";
import { discoverEvidence, renderEvidence, type Provider } from "../../integrations/evidence/index.js";
import { selectProvider } from "../../integrations/evidence/select.js";
import { candidatesOf, legacyKeysFor, scanLegacy } from "../../migration/legacy.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command } from "../types.js";

const KIND_ORDER: RelationshipKind[] = ["governing", "requires", "supporting", "implementation", "verification", "instruction", "work"];

const describeSource = (r: ResolvedRelationship): string =>
  r.source.kind === "unit"
    ? `${r.source.id}${r.source.change === undefined ? "" : ` [proposed in ${r.source.change}]`}`
    : r.source.kind === "bead"
      ? `bead ${r.source.id}`
      : r.source.path;

/** `openspec-arch impact <id>`: everything that cites an ID or spec reference (spec: architecture-references, reverse lookup). */
export const impactCommand: Command = {
  name: "impact",
  summary: "List everything that cites an ID or spec reference",
  usage: "openspec-arch impact <id | spec:capability[/requirement]> [--json]\n       openspec-arch impact --diff [--since <revision>] [--json]",
  async run(args, io) {
    let parsed;
    try {
      parsed = parseArgs({ args, allowPositionals: true, options: { json: { type: "boolean" }, diff: { type: "boolean" }, since: { type: "string" } } });
    } catch (error) {
      io.stderr.write(`openspec-arch impact: ${error instanceof Error ? error.message : String(error)}\nUsage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const json = parsed.values.json === true;
    if (parsed.values.diff === true) return runDiff(parsed.values.since ?? "HEAD", parsed.positionals, json, io);
    if (parsed.values.since !== undefined) {
      io.stderr.write(`openspec-arch impact: --since goes with --diff\nUsage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const raw = parsed.positionals[0];
    if (raw === undefined || parsed.positionals.length > 1) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = findProjectRoot(io.cwd);
    if (root === undefined) {
      io.stderr.write("openspec-arch impact: no openspec/ directory found here or above\n");
      return ExitCode.Usage;
    }

    const project = await loadProject(root, { env: io.env });
    const input = raw.replace(/^§/, "");
    let key: string | undefined;
    let what: string;
    let location: string | undefined;
    if (input.startsWith("spec:")) {
      const r = resolveSpecRef(specView(project.specs), input.slice(5));
      if (r.kind === "capability") key = `spec:${r.capability.path}`;
      else if (r.kind === "requirement" || r.kind === "renamed") {
        key = `spec:${r.requirement.capability}/${r.requirement.slug}`;
        location = `${r.requirement.path}:${r.requirement.line}`;
      }
      what = key === undefined ? `§${input} (unresolved)` : `§${key}`;
    } else {
      const r = resolveId(project.architecture.accepted.units, project.architecture.registry, input);
      if (r.kind === "declared" || (r.kind === "renamed" && r.unit !== undefined)) {
        const unit = r.kind === "declared" ? r.unit : r.unit!;
        key = unit.id;
        location = `${unit.path}:${unit.heading?.line ?? 1}`;
        what = `${unit.id} (${unit.kind}${r.kind === "renamed" ? `, renamed from ${input}` : ""})`;
      } else if (r.kind === "removed") {
        what = `${input} (removed: ${r.removed.reason}${r.removed.see === undefined ? "" : `; replaced by ${r.removed.see}`})`;
      } else {
        // Declared only in a change's overlay: proposed, not accepted.
        const proposals = [...project.architecture.overlays].flatMap(([change, set]) => {
          const unit = set.units.get(input);
          return unit === undefined ? [] : [{ change, unit }];
        });
        if (proposals.length > 0) {
          key = input;
          location = proposals.map((p) => `${p.unit.path}:${p.unit.heading?.line ?? 1}`).join(", ");
          what = `${input} (proposed in ${proposals.map((p) => p.change).join(", ")}; not accepted)`;
        } else {
          what = `${input} (not declared)`;
        }
      }
    }

    const rels = key === undefined ? [] : (project.references.byTarget.get(key) ?? []);
    const groups = KIND_ORDER.map((kind) => ({ kind, items: rels.filter((r) => r.kind === kind) })).filter((g) => g.items.length > 0);
    // Citations of exactly what was asked for that do not resolve (removed,
    // unknown, or proposed-only IDs cited from accepted text).
    const unresolved = project.references.relationships.filter((r) => r.resolved === undefined && targetKey(r.target) === input);
    if (unresolved.length > 0) groups.push({ kind: "unresolved" as RelationshipKind, items: unresolved });
    const coverage = project.references.coverage;
    const beadsLine =
      coverage.beads.kind === "ok" ? `${coverage.beads.count} beads read live` : `beads not checked (${coverage.beads.reason})`;

    // Legacy references: citations of historical identifiers ids.yaml maps to this ID, as candidates (never rewritten here).
    const legacyKeys = key === undefined || key.startsWith("spec:") ? [] : legacyKeysFor(project, key);
    const legacy = legacyKeys.length === 0 ? [] : scanLegacy(project, legacyKeys, project.beads.kind === "ok" ? project.beads.beads : []).filter((c) => !c.declaration);
    const lines = [location === undefined ? what : `${what}  ${location}`];
    if (groups.length === 0 && legacy.length === 0) lines.push("", "Nothing cites it.");
    for (const g of groups) {
      lines.push("", `${g.kind} (${g.items.length})`);
      for (const r of g.items) lines.push(`  ${describeSource(r)}  ${r.path}${r.source.kind === "bead" ? "" : `:${r.line}`}`);
    }
    if (legacy.length > 0) {
      lines.push("", `legacy (${legacy.length}): citations of ${legacyKeys.join(", ")}, which ids.yaml maps to it`);
      for (const c of legacy) {
        const others = candidatesOf(project, c.key).filter((x) => x !== key);
        lines.push(`  ${c.key}${others.length === 0 ? "" : ` (also a candidate: ${others.join(", ")})`}  ${c.path}${c.path.startsWith("bead:") ? "" : `:${c.line}`}`);
      }
    }
    lines.push("", `Coverage: ${coverage.code.filesScanned} source/test files scanned; ${beadsLine}.`);

    emit(
      io.stdout,
      {
        data: {
          target: key ?? null,
          query: input,
          location: location ?? null,
          relationships: groups.flatMap((g) => g.items.map((r) => ({ kind: g.kind, source: r.source, path: r.path, line: r.line, resolved: r.resolved !== undefined }))),
          legacy: legacy.map((c) => ({ key: c.key, path: c.path, line: c.line, kind: c.kind, candidates: candidatesOf(project, c.key) })),
          coverage,
        },
        text: lines.join("\n"),
      },
      json,
    );
    return key === undefined || unresolved.length > 0 ? ExitCode.Findings : ExitCode.Ok;
  },
};

/** A provider for tests to put in place of the configured one. */
let providerOverride: Provider | undefined;
export function setEvidenceProvider(provider: Provider | undefined): void {
  providerOverride = provider;
}

/** `impact --diff`: what the governing changes since a revision affect (spec: architecture-freshness, indirect impact). */
async function runDiff(since: string, positionals: string[], json: boolean, io: Parameters<Command["run"]>[1]): Promise<ExitCode> {
  if (positionals.length > 0) {
    io.stderr.write("openspec-arch impact: --diff takes no ID\n");
    return ExitCode.Usage;
  }
  const root = findProjectRoot(io.cwd);
  if (root === undefined) {
    io.stderr.write("openspec-arch impact: no OpenSpec project (openspec/ directory) found here or above\n");
    return ExitCode.Usage;
  }
  const commit = resolveCommit(root, since);
  if (commit === undefined) {
    io.stderr.write(`openspec-arch impact: '${since}' is not a commit\n`);
    return ExitCode.Usage;
  }
  const current = await loadProject(root, { env: io.env });
  const base = await loadProject(root, { source: new RevisionSource(root, commit), beads: false });
  const impact = diffImpact(base, current);
  const lines = [`Governing changes since ${since}: ${impact.changes.length}`];
  lines.push(...impact.changes.map((c) => `  ${c.kind.padEnd(8)} ${c.id}${c.kind === "renamed" ? ` (from ${c.from}${c.textChanged === true ? ", and its governing text changed" : ""})` : ""}`));
  lines.push("", `Direct consumers (${impact.direct.length}):`, ...impact.direct.map((d) => `  ${d.consumer} → ${d.dependency}  ${d.path}:${d.line}`));
  lines.push("", `Indirect impact (${impact.indirect.length}):`, ...impact.indirect.map((i) => `  ${i.path.join(" → ")}`));
  lines.push("", `Other citations (${impact.cited.length}):`, ...impact.cited.map((c) => `  ${c.kind} ${c.source} → ${c.dependency}  ${c.path}${c.path.startsWith("bead:") ? "" : `:${c.line}`}`));
  if (impact.cycles.length > 0) lines.push("", "Dependency cycles:", ...impact.cycles.map((c) => `  ${[...c, c[0]].join(" → ")}`));
  // Discovered code evidence: candidates only, kept apart from everything above (spec: code-evidence).
  const selected = providerOverride === undefined ? selectProvider(current.config, root, io.env) : { provider: providerOverride, reason: "" };
  const evidence = await discoverEvidence(selected.provider, since, selected.reason === "" ? undefined : selected.reason);
  lines.push("", ...renderEvidence(evidence, since));
  emit(io.stdout, { data: { since, commit, ...impact, evidence }, text: lines.join("\n") }, json);
  return ExitCode.Ok;
}
