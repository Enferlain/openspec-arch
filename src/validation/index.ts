/**
 * Structural checks, findings, and working-tree, staged and revision snapshots
 * (spec: architecture-validation).
 */
import { computeAuthority } from "../authority/index.js";
import { checkGenerated } from "../setup/generated.js";
import { createHash } from "node:crypto";
import { diagnostic, type Diagnostic, type Severity } from "../diagnostics.js";
import { linesOf, unitsOf } from "../documents/parse.js";
import { ancestorsOf } from "../documents/tree.js";
import type { Project } from "../model/project.js";
import { computeFreshness } from "../freshness/index.js";
import { isGoverning } from "../references/index.js";

export const FINDINGS_FORMAT_VERSION = 1;

/** Which snapshot a report describes. */
export type SnapshotLabel = { kind: "working-tree" } | { kind: "index" } | { kind: "revision"; revision: string; commit: string };

export const describeSnapshot = (s: SnapshotLabel): string =>
  s.kind === "working-tree" ? "working tree" : s.kind === "index" ? "staged snapshot (Git index)" : `revision ${s.revision} (${s.commit.slice(0, 12)})`;

export interface Location {
  path: string;
  line?: number;
}

export interface Finding {
  /** Stable across runs: derived from the type, the IDs involved and where the finding is, never from line numbers or the run. */
  id: string;
  type: string;
  severity: Severity;
  message: string;
  ids: string[];
  locations: Location[];
  /** The snapshot the finding was found in. */
  revision: string;
  /** `live` when the finding depends on state outside the snapshot (beads). */
  basis: "snapshot" | "live";
  action: string;
}

export interface Coverage {
  documents: { accepted: number; overlays: number };
  units: number;
  /** Citations in architecture, source and test files (bead citations are counted under `beads`). */
  citations: number;
  sourceFiles: number;
  specCapabilities: number;
  changesWithSpecDeltas: number;
  beads: { kind: "ok"; count: number } | { kind: "unavailable" | "error"; reason: string };
  /** Paths whose content could not be read: not checked. */
  unread: string[];
  /** Paths deliberately not followed (symbolic links, binary files). */
  skipped: string[];
}

export interface ValidationReport {
  version: number;
  snapshot: SnapshotLabel;
  /** The checks this run performed. Checks a later version adds are not implied. */
  checks: string[];
  scope: { kind: "all" } | { kind: "area"; area: string } | { kind: "since"; revision: string; files: string[] };
  findings: Finding[];
  counts: Record<Severity, number>;
  coverage: Coverage;
}

export const CHECKS = ["config", "identities", "governing-structure", "registry", "references", "spec-deltas", "sizes", "freshness", "acceptance", "generated-blocks"] as const;

/** What to do about each kind of finding. */
const ACTIONS: Record<string, string> = {
  "missing-document-id": "Add an `id:` to the document's frontmatter.",
  "invalid-id": "Use lowercase dot-separated parts: [a-z][a-z0-9-]*(.[a-z0-9-]+)*.",
  "invalid-requires": "List only valid IDs in 'requires'.",
  "malformed-frontmatter": "Fix the YAML frontmatter.",
  "malformed-id-comment": "Write the comment as `<!-- id: <id> [requires: <id>, …] -->` on its own line after the heading.",
  "duplicate-id": "Give each declaration its own ID, or remove the extra one.",
  "id-section-in-governing": "Move the identified section out of the 'What holds', and give it its own 'What holds'.",
  "nested-governing": "Merge the inner 'What holds' into the outer one.",
  "id-on-governing-heading": "Put the ID comment on the section that contains the 'What holds'.",
  "multiple-governing": "Merge the 'What holds' sections into one.",
  "empty-governing": "State the guarantees, or remove the empty 'What holds'.",
  "status-ignored": "Remove 'status': authority comes from location and acceptance records.",
  "id-prefix-mismatch": "Rename the ID with `openspec-arch mv` to match where it now lives, or move it back.",
  "area-index-without-id": "Give the area's index.md an ID.",
  "malformed-registry": "Fix ids.yaml.",
  "alias-cycle": "Break the cycle in ids.yaml 'renamed'.",
  "declared-id-renamed": "Remove the 'renamed' entry, or rename the declaration to the new ID.",
  "declared-id-removed": "Remove the 'removed' entry, or remove the declaration.",
  "unresolved-reference": "Cite a declared ID, declare it, or record it in ids.yaml.",
  "removed-reference": "Cite the replacement named in ids.yaml.",
  "unverifiable-reference": "Make the unreadable files readable, then validate again.",
  "unverifiable-spec-reference": "Make the unreadable spec files readable, then validate again.",
  "renamed-reference": "Run `openspec-arch validate --fix` to rewrite the citation.",
  "redundant-requires": "Remove the ID from 'requires'; the governing citation already declares it.",
  "uncited-requires": "Nothing to do if intended; otherwise cite the ID or drop it from 'requires'.",
  "unresolved-spec-reference": "Cite an existing capability or requirement slug.",
  "renamed-spec-reference": "Cite the requirement by its current name.",
  "pending-spec-reference": "Nothing to do until the change is archived; the reference then resolves.",
  "spec-removed-by-change": "Stop citing the requirement, or keep it in the change's specs.",
  "spec-slug-collision": "Rename one requirement so their slugs differ.",
  "duplicate-requirement": "Give each requirement a unique name.",
  "delta-conflict": "Fix the delta so it applies to the current specs.",
  "delta-out-of-sync": "Synchronize the change's specs again, or make the delta match the synchronized requirement.",
  "ambiguous-spec-reference": "Archive one of the changes first, or make their requirements agree.",
  unreadable: "Make the file readable; until then its content is not checked.",
  "symlink-skipped": "Replace the symbolic link with the file, or move it out of the checked tree.",
  "malformed-config": "Fix openspec/arch.yaml.",
  "unknown-config-key": "Remove or correct the key in openspec/arch.yaml.",
  "oversized-governing": "Split the unit, or move explanation out of 'What holds'.",
  "high-fan-out": "Check whether the ID belongs in principles, or whether consumers should cite something narrower.",
  "suspect-relationship": "Run `openspec-arch review <consumer>` and record the outcome.",
  "escalated-review": "Resolve the architectural conflict, then review again.",
  "deferred-review": "Nothing to do now; the bead carries the work.",
  "unverifiable-review": "Run `openspec-arch review <consumer>` to record it under the current normalizer.",
  "unreviewed-relationships": "Run `openspec-arch review <consumer>` to record a baseline review.",
  "principle-triage": "Run `openspec-arch triage <principle>` and name the consumers it affects.",
  "dependency-cycle": "Break the cycle: a consumer should not, through its dependencies, depend on itself.",
  "malformed-record": "Fix the record file, or record the review again.",
  "misplaced-record": "Move the record to the path given.",
  "orphaned-review": "Remove the entry from the record; it no longer applies.",
  "generated-block-outdated": "Run `openspec-arch generate` to rebuild it; edit the architecture, not the block.",
  "generated-block-unresolved": "Name declared IDs in the block's BEGIN marker.",
  "generated-block-malformed": "Give each BEGIN OPENSPEC-ARCH GENERATED marker its END marker.",
  "orphaned-triage": "Remove the triage record; it no longer applies.",
  "unaccepted-governing":
    "The maintainer accepts it at a terminal (`openspec-arch accept <id> --decision <source>`). An edit belongs in a change instead (`openspec-arch overlay <id> --change <change>`), or, if its meaning is unchanged, is recorded with `openspec-arch editorial <id> --reason <text>`.",
  "unaccepted-removal":
    "Restore the ID, or have the maintainer accept its removal (`openspec-arch accept <id> --decision <source>`). Record it in ids.yaml as removed or renamed so citations of it are explained.",
  "unverifiable-acceptance": "Have the maintainer accept the ID again, so it is recorded under the current normalizer.",
  "orphaned-acceptance": "Remove the record; it no longer applies.",
  "overlay-stale-base": "Merge what changed in the accepted document into the overlay, then run `openspec-arch overlay <id> --change <change> --rebase`.",
  "overlay-missing-base": "Recreate the overlay with `openspec-arch overlay <id> --change <change>`, or record its base with `--rebase` once it includes the current accepted text.",
};

const actionFor = (code: string): string => ACTIONS[code] ?? "See the message.";

/** Rough size in tokens, as budgets measure it (design: characters ÷ 4). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/** Review obligations as findings (spec: architecture-validation, warnings and advisories). */
function freshnessDiagnostics(project: Project): Diagnostic[] {
  const report = computeFreshness(project);
  const result: Diagnostic[] = [...report.diagnostics];
  const label = (r: { change?: string }): string => (r.change === undefined ? "" : `in change '${r.change}': `);
  const unreviewed = new Map<string, { path: string; line: number; deps: string[]; change?: string }>();
  // A change's overlay that leaves a unit's governing text alone has the same
  // obligations as the accepted unit; report them once, from accepted architecture.
  const acceptedState = new Map(
    report.relationships.filter((r) => r.change === undefined).map((r) => [`${r.consumer}\0${r.dependency}`, `${r.status}|${r.consumerFingerprint}|${r.dependencyFingerprint}`]),
  );
  const sameAsAccepted = (r: (typeof report.relationships)[number]): boolean =>
    r.change !== undefined && acceptedState.get(`${r.consumer}\0${r.dependency}`) === `${r.status}|${r.consumerFingerprint}|${r.dependencyFingerprint}`;
  for (const r of report.relationships) {
    if (sameAsAccepted(r)) continue;
    const at = r.locations[0]!;
    const key = r.change === undefined ? "accepted" : `change:${r.change}`;
    if (r.status === "suspect") {
      const side = [r.dependencyChanged === true ? `'${r.dependency}' changed` : "", r.consumerChanged === true ? `'${r.consumer}' changed` : ""].filter((x) => x !== "").join(" and ");
      result.push(diagnostic("suspect-relationship", "warning", `${label(r)}'${r.consumer}' depends on '${r.dependency}', and ${side} since it was reviewed`, at.path, { line: at.line, ids: [r.consumer, r.dependency], key }));
    } else if (r.status === "escalated") {
      result.push(diagnostic("escalated-review", "warning", `${label(r)}the review of '${r.consumer}' → '${r.dependency}' was escalated: ${r.record?.reason ?? ""}`, at.path, { line: at.line, ids: [r.consumer, r.dependency], key }));
    } else if (r.status === "deferred") {
      result.push(diagnostic("deferred-review", "advisory", `${label(r)}the review of '${r.consumer}' → '${r.dependency}' is deferred to bead '${r.record?.obligation ?? "?"}'`, at.path, { line: at.line, ids: [r.consumer, r.dependency], key }));
    } else if (r.status === "unverifiable") {
      result.push(diagnostic("unverifiable-review", "warning", `${label(r)}the review of '${r.consumer}' → '${r.dependency}' used normalizer ${r.record?.normalizer}, which this version cannot run; review it again`, at.path, { line: at.line, ids: [r.consumer, r.dependency], key }));
    } else if (r.status === "unreviewed") {
      const key = `${r.change ?? ""}\0${r.consumer}`;
      const entry = unreviewed.get(key) ?? { path: at.path, line: at.line, deps: [], ...(r.change === undefined ? {} : { change: r.change }) };
      entry.deps.push(r.dependency);
      unreviewed.set(key, entry);
    }
  }
  for (const [key, u] of unreviewed) {
    const consumer = key.split("\0")[1]!;
    result.push(
      diagnostic("unreviewed-relationships", "advisory", `${label(u)}'${consumer}' has never been reviewed against ${u.deps.map((d) => `'${d}'`).join(", ")}`, u.path, {
        line: u.line,
        ids: [consumer],
        key: u.change === undefined ? "accepted" : `change:${u.change}`,
      }),
    );
  }
  for (const t of report.triage) {
    const unit = project.views.get(t.change).set.units.get(t.principle);
    const message =
      t.change === undefined
        ? `principle '${t.principle}' changed since its consumers were reviewed; triage which of them it affects`
        : `in change '${t.change}': the change rewords principle '${t.principle}'; triage which of its consumers the proposed text affects (openspec-arch triage ${t.principle} --change ${t.change})`;
    result.push(
      diagnostic("principle-triage", "warning", message, unit?.path ?? "openspec/architecture", {
        line: unit?.heading?.line,
        ids: [t.principle],
        key: t.change === undefined ? "accepted" : `change:${t.change}`,
      }),
    );
  }
  return result;
}

/** Size and fan-out checks (spec: architecture-validation, warnings and advisories). */
function sizeDiagnostics(project: Project): Diagnostic[] {
  const result: Diagnostic[] = [];
  const { governingTokens, fanOut } = project.config.limits;
  const seen = new Set<string>();
  const views = [project.views.get(), ...[...project.architecture.overlays.keys()].map((c) => project.views.get(c))];
  for (const view of views) {
    for (const doc of view.set.documents) {
      if (seen.has(doc.path)) continue;
      seen.add(doc.path);
      for (const unit of unitsOf(doc)) {
        for (const slice of unit.governing) {
          const tokens = estimateTokens(linesOf(doc, slice.range));
          if (tokens > governingTokens) {
            result.push(
              diagnostic("oversized-governing", "warning", `a governing slice of '${unit.id}' is about ${tokens} tokens, over the limit of ${governingTokens}`, doc.path, {
                line: slice.headingLine,
                ids: [unit.id],
              }),
            );
          }
        }
      }
    }
  }
  for (const [target, rels] of project.references.byTarget) {
    const consumers = new Set(rels.filter(isGoverning).map((r) => (r.source.kind === "unit" ? r.source.id : r.path)));
    if (consumers.size > fanOut) {
      const unit = project.views.get().set.units.get(target);
      result.push(
        diagnostic("high-fan-out", "advisory", `'${target}' has ${consumers.size} governing consumers, over the limit of ${fanOut}`, unit?.path ?? "openspec/architecture", {
          line: unit?.heading?.line,
          ids: [target],
        }),
      );
    }
  }
  return result;
}

/**
 * The part of a message that identifies a finding. Line numbers, other
 * numbers and absolute paths are removed, since they change without the
 * finding changing (a duplicate-ID message lists where the other
 * declarations are; a size grows; an OS error names a machine's path).
 * Quoted names ('Bad2') and citations (§a.v2) are kept whole: they are what
 * tells two findings apart.
 */
export function stableMessage(message: string): string {
  return message
    .split(/('[^']*'|§\S+)/)
    .map((part, i) => {
      if (i % 2 === 1) return part.startsWith("'/") ? "'…'" : part;
      return part.replace(/:\d+/g, "").replace(/\d+/g, "#");
    })
    .join("");
}

function findingId(type: string, path: string, ids: string[], message: string, key?: string): string {
  return `F-${createHash("sha256").update(JSON.stringify([type, path, ids, key === undefined ? stableMessage(message) : `key:${key}`])).digest("hex").slice(0, 16)}`;
}

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, advisory: 2 };

/** Diagnostics into findings: one finding per identity, carrying every location. */
export function toFindings(diagnostics: Diagnostic[], revision: string): Finding[] {
  const groups = new Map<string, { d: Diagnostic; lines: Set<number | undefined> }>();
  for (const d of diagnostics) {
    const id = findingId(d.code, d.path, d.ids ?? [], d.message, d.key);
    const group = groups.get(id);
    if (group === undefined) groups.set(id, { d, lines: new Set([d.line]) });
    else group.lines.add(d.line);
  }
  const findings: Finding[] = [];
  for (const [id, { d, lines }] of groups) {
    const sortedLines = [...lines].sort((a, b) => (a ?? 0) - (b ?? 0));
    findings.push({
      id,
      type: d.code,
      severity: d.severity,
      message: d.message,
      ids: d.ids ?? [],
      locations: sortedLines.map((line): Location => (line === undefined ? { path: d.path } : { path: d.path, line })),
      revision,
      basis: d.path.startsWith("bead:") ? "live" : "snapshot",
      action: actionFor(d.code),
    });
  }
  return findings.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      (a.locations[0]!.path < b.locations[0]!.path ? -1 : a.locations[0]!.path > b.locations[0]!.path ? 1 : 0) ||
      (a.locations[0]!.line ?? 0) - (b.locations[0]!.line ?? 0) ||
      (a.type < b.type ? -1 : a.type > b.type ? 1 : 0),
  );
}

function coverageOf(project: Project): Coverage {
  const { architecture, references, specs } = project;
  const accepted = architecture.accepted.documents.length;
  const overlays = [...architecture.overlays.values()].reduce((n, s) => n + s.documents.length, 0);
  const units = new Set([...project.views.get().set.units.keys()]);
  for (const change of architecture.overlays.keys()) for (const id of project.views.get(change).set.units.keys()) units.add(id);
  return {
    documents: { accepted, overlays },
    units: units.size,
    citations: references.relationships.filter((r) => r.source.kind !== "bead").length,
    sourceFiles: references.coverage.code.filesScanned,
    specCapabilities: specs.main.size,
    changesWithSpecDeltas: specs.deltas.size,
    beads: references.coverage.beads,
    unread: [...new Set([...architecture.unread, ...references.coverage.code.unread, ...specs.unread].map((f) => f.path))].sort(),
    skipped: [...new Set(references.coverage.code.skipped)].sort(),
  };
}

export interface Scope {
  /** Report findings located in these files… */
  files: Set<string>;
  /** …or concerning these IDs (so references into the scope from outside it are kept)… */
  ids: Set<string>;
  /** …or, when given, every finding whose identity is not in this baseline (it is new). */
  baseline?: Set<string>;
}

/** The files and IDs of an area: the unit and everything below it, in accepted architecture and in every change. */
export function areaScope(project: Project, area: string): Scope | undefined {
  const views = [project.views.get(), ...[...project.architecture.overlays.keys()].map((c) => project.views.get(c))];
  if (!views.some((v) => v.set.units.has(area))) return undefined;
  const files = new Set<string>();
  const ids = new Set<string>();
  for (const view of views) {
    for (const unit of view.set.units.values()) {
      if (unit.id === area || ancestorsOf(view.set, unit.id).includes(area)) {
        ids.add(unit.id);
        files.add(unit.path);
      }
    }
  }
  return { files, ids };
}

export function inScope(finding: Finding, scope: Scope): boolean {
  return (
    finding.locations.some((l) => scope.files.has(l.path)) ||
    finding.ids.some((id) => scope.ids.has(id)) ||
    (scope.baseline !== undefined && !scope.baseline.has(finding.id))
  );
}

export interface ValidateOptions {
  snapshot: SnapshotLabel;
  scope?: { scope: Scope; description: ValidationReport["scope"] };
}

/** Validate a loaded project. The whole project is always checked; a scope only filters what is reported. */
export function validateProject(project: Project, options: ValidateOptions): ValidationReport {
  const revision = describeSnapshot(options.snapshot);
  // Finding types the project configured as blocking are errors (spec: architecture-validation, errors).
  const blocking = new Set(project.config.blocking);
  const configChecks: Diagnostic[] = [];
  for (const type of blocking) {
    if (!(type in ACTIONS)) configChecks.push(diagnostic("unknown-config-key", "warning", `'blocking' lists '${type}', which is not a finding type; it has no effect`, "openspec/arch.yaml"));
  }
  for (const id of project.config.principles) {
    if (!project.views.get().set.units.has(id)) configChecks.push(diagnostic("unknown-config-key", "warning", `'principles' lists '${id}', which is not a declared ID; it has no effect`, "openspec/arch.yaml"));
  }
  const all = [...project.diagnostics, ...configChecks, ...sizeDiagnostics(project), ...freshnessDiagnostics(project), ...computeAuthority(project).diagnostics, ...checkGenerated(project).diagnostics].map((d) => (blocking.has(d.code) ? { ...d, severity: "error" as const } : d));
  let findings = toFindings(all, revision);
  if (options.scope !== undefined) {
    const { scope } = options.scope;
    findings = findings.filter((f) => inScope(f, scope));
  }
  const counts: Record<Severity, number> = { error: 0, warning: 0, advisory: 0 };
  for (const f of findings) counts[f.severity]++;
  return {
    version: FINDINGS_FORMAT_VERSION,
    snapshot: options.snapshot,
    checks: [...CHECKS],
    scope: options.scope?.description ?? { kind: "all" },
    findings,
    counts,
    coverage: coverageOf(project),
  };
}

export function renderReport(report: ValidationReport): string {
  const lines = [`openspec-arch validate: ${describeSnapshot(report.snapshot)}`];
  if (report.scope.kind === "area") lines.push(`Scope: area '${report.scope.area}' and references into it`);
  if (report.scope.kind === "since") lines.push(`Scope: ${report.scope.files.length} files changed since ${report.scope.revision}, and references into them`);
  lines.push("");
  for (const f of report.findings) {
    const where = f.locations.map((l) => (l.line === undefined ? l.path : `${l.path}:${l.line}`)).join(", ");
    lines.push(`${f.severity.padEnd(8)} ${f.type}  ${where}`, `         ${f.message}`, `         → ${f.action}`);
  }
  if (report.findings.length > 0) lines.push("");
  const n = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
  const { error, warning, advisory } = report.counts;
  lines.push(`${n(error, "error")}, ${n(warning, "warning")}, ${n(advisory, "advisory", "advisories")}.`);
  const c = report.coverage;
  const beads = c.beads.kind === "ok" ? `${n(c.beads.count, "bead")} (read live)` : `beads not checked (${c.beads.reason})`;
  lines.push(
    `Checked: ${c.documents.accepted} accepted and ${n(c.documents.overlays, "proposed architecture document")}, ${n(c.units, "ID")}, ${n(c.citations, "citation")}, ${n(c.sourceFiles, "source/test file")}, ${n(c.specCapabilities, "spec capability", "spec capabilities")}, ${beads}.`,
  );
  lines.push(`Checks: ${report.checks.join(", ")}.`);
  if (c.unread.length > 0) lines.push(`Not checked (unreadable): ${c.unread.join(", ")}.`);
  if (c.skipped.length > 0) lines.push(`Skipped: ${c.skipped.join(", ")}.`);
  if (c.documents.accepted + c.documents.overlays === 0) lines.push("No architecture documents exist, so nothing about architecture was verified.");
  return lines.join("\n");
}
