/**
 * Citation grammar, relationship kinds by location, §spec: references and code/test/bead scanning.
 */
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import type { ArchitectureSnapshot } from "../documents/index.js";
import type { Unit } from "../documents/parse.js";
import { ViewCache } from "../model/view.js";
import { resolveRename } from "../documents/registry.js";
import type { SpecSnapshot } from "../integrations/openspec/specs.js";
import type { BeadsRead } from "../integrations/beads/index.js";
import { formatTarget, type CitationTarget } from "./citations.js";
import { documentRelationships, requiresDiagnostics, type Relationship } from "./relationships.js";
import { resolveId, resolveSpecRef, specView, type SpecView } from "./resolve.js";
import { beadRelationships, type CodeScan } from "./scan.js";

export * from "./citations.js";
export * from "./relationships.js";
export * from "./resolve.js";
export * from "./scan.js";

export interface ResolvedRelationship extends Relationship {
  /** Canonical key of what the citation resolves to (current ID, or `spec:<capability>[/<slug>]`); absent when unresolved. */
  resolved?: string;
}

export interface ReferenceIndex {
  relationships: ResolvedRelationship[];
  /** Relationships by resolved target key (each in the view it belongs to). */
  byTarget: Map<string, ResolvedRelationship[]>;
  /**
   * The relationships in effect in a view, resolved in that view: for a
   * change, its overlays' plus those of every accepted document it does not
   * replace and of source and test files; for accepted architecture (no
   * change), everything outside overlays. Beads are only in the accepted view.
   */
  relationshipsIn(change?: string): ResolvedRelationship[];
  diagnostics: Diagnostic[];
  coverage: { code: CodeScan["coverage"]; beads: { kind: "ok"; count: number } | { kind: "unavailable" | "error"; reason: string } };
}

export interface ReferenceInputs {
  architecture: ArchitectureSnapshot;
  specs: SpecSnapshot;
  code: CodeScan;
  beads: BeadsRead;
  /** Architecture views to resolve against; built from `architecture` when absent. */
  views?: ViewCache;
}

const sourceChange = (r: Relationship): string | undefined => (r.source.kind === "unit" ? r.source.change : undefined);

export function buildReferenceIndex(inputs: ReferenceInputs): ReferenceIndex {
  const { architecture, specs } = inputs;
  const diagnostics: Diagnostic[] = [];
  const all: Relationship[] = [];

  const docs = [...architecture.accepted.documents, ...[...architecture.overlays.values()].flatMap((s) => s.documents)];
  const canonical = (id: string): string => {
    const r = resolveRename(architecture.registry, id);
    return r.kind === "renamed" ? r.id : id;
  };
  for (const doc of docs) {
    const rels = documentRelationships(doc);
    all.push(...rels);
    diagnostics.push(...requiresDiagnostics(doc, rels, canonical));
  }
  all.push(...inputs.code.relationships);
  if (inputs.beads.kind === "ok") all.push(...beadRelationships(inputs.beads.beads));

  const views = inputs.views ?? new ViewCache(architecture);
  const specViews = new Map<string, SpecView>();
  const viewFor = (change: string | undefined): SpecView => {
    const key = change ?? "";
    let view = specViews.get(key);
    if (view === undefined) {
      view = specView(specs, change);
      specViews.set(key, view);
    }
    return view;
  };

  /** Resolve one relationship in one view, collecting what it reports. */
  const resolveIn = (r: Relationship, change: string | undefined): { resolved: ResolvedRelationship; reports: Diagnostic[] } => {
    const reports: Diagnostic[] = [];
    const live = r.source.kind === "bead" ? " (bead data read live)" : "";
    const report = (code: string, severity: "error" | "warning", message: string, ids?: string[]): void =>
      void reports.push(diagnostic(code, severity, `${message}${live}`, r.path, { line: r.line, ids }));
    const key = resolveTarget(r.target, views.get(change).set.units, architecture, viewFor(change), report);
    return { resolved: key === undefined ? r : { ...r, resolved: key }, reports };
  };

  // Each relationship in the view it belongs to: an overlay's in its change,
  // everything else in accepted architecture.
  const relationships: ResolvedRelationship[] = [];
  const acceptedReports = new Map<Relationship, Diagnostic[]>();
  for (const r of all) {
    const { resolved, reports } = resolveIn(r, sourceChange(r));
    relationships.push(resolved);
    diagnostics.push(...reports);
    if (sourceChange(r) === undefined) acceptedReports.set(r, reports);
  }

  // An accepted document the change does not replace, and every source and
  // test file, also take part in the change's view: a citation that holds in
  // accepted architecture can break inside a change that removes or renames
  // what it cites. Those relationships are resolved in each change's view
  // too, and what breaks only there is reported for that change.
  const perChange = new Map<string, ResolvedRelationship[]>();
  // Every active change: those with architecture overlays and those with only spec deltas.
  const changes = [...new Set([...architecture.overlays.keys(), ...specs.deltas.keys()])].sort();
  for (const change of changes) {
    const replaced = new Set([...views.get(change).replacements.values()].flatMap((rep) => (rep.accepted === undefined ? [] : [rep.accepted.path])));
    const inView: ResolvedRelationship[] = [];
    for (const r of all) {
      if (r.source.kind === "bead") continue;
      const own = sourceChange(r);
      if (own !== undefined) {
        if (own === change) inView.push(relationships[all.indexOf(r)]!);
        continue;
      }
      if (r.source.kind === "unit" && replaced.has(r.path)) continue;
      const { resolved, reports } = resolveIn(r, change);
      inView.push(resolved);
      const before = new Set((acceptedReports.get(r) ?? []).map((d) => `${d.code}\0${d.message}`));
      for (const d of reports) {
        if (!before.has(`${d.code}\0${d.message}`)) diagnostics.push({ ...d, message: `in change '${change}': ${d.message}` });
      }
    }
    perChange.set(change, inView);
  }

  const byTarget = new Map<string, ResolvedRelationship[]>();
  for (const r of relationships) {
    if (r.resolved === undefined) continue;
    byTarget.set(r.resolved, [...(byTarget.get(r.resolved) ?? []), r]);
  }

  diagnostics.push(...specs.diagnostics);
  for (const f of [...inputs.code.coverage.unread, ...specs.unread]) {
    diagnostics.push(diagnostic("unreadable", "error", `could not read '${f.path}': ${f.message}; its content was not checked`, f.path));
  }
  const beads: ReferenceIndex["coverage"]["beads"] =
    inputs.beads.kind === "ok" ? { kind: "ok", count: inputs.beads.beads.length } : { kind: inputs.beads.kind, reason: inputs.beads.reason };
  return {
    relationships,
    byTarget,
    relationshipsIn: (change?: string) => (change === undefined ? relationships.filter((r) => sourceChange(r) === undefined) : (perChange.get(change) ?? [])),
    diagnostics,
    coverage: { code: inputs.code.coverage, beads },
  };
}

type Report = (code: string, severity: "error" | "warning", message: string, ids?: string[]) => void;

function resolveTarget(target: CitationTarget, units: Map<string, Unit>, architecture: ArchitectureSnapshot, view: SpecView, report: Report): string | undefined {
  const cited = formatTarget(target);
  if (target.kind === "id") {
    const r = resolveId(units, architecture.registry, target.id);
    switch (r.kind) {
      case "declared":
        return target.id;
      case "renamed":
        if (r.unit === undefined) {
          report("unresolved-reference", "error", `${cited} was renamed to '${r.id}', which is not declared`, [target.id, r.id]);
          return undefined;
        }
        report("renamed-reference", "warning", `${cited} was renamed to '${r.id}'; 'validate --fix' rewrites it`, [target.id, r.id]);
        return r.id;
      case "removed":
        report("removed-reference", "error", `${cited} was removed (${r.removed.reason})${r.removed.see === undefined ? "" : `; see §${r.removed.see}`}`, [target.id]);
        return undefined;
      case "cycle":
        report("unresolved-reference", "error", `${cited} cannot be resolved: its renames form a cycle`, [target.id]);
        return undefined;
      case "unknown":
        if (architecture.unread.length > 0) {
          // An unreadable file's IDs are neither absent nor valid (spec: architecture-validation, failure to check is distinct).
          report("unverifiable-reference", "warning", `${cited} does not resolve, but ${architecture.unread.length} architecture path(s) could not be read and may declare it`, [target.id]);
        } else {
          report("unresolved-reference", "error", `${cited} does not resolve to any declared ID`, [target.id]);
        }
        return undefined;
    }
  }
  const r = resolveSpecRef(view, target.ref);
  const key = (capability: string, slug?: string): string => `spec:${capability}${slug === undefined ? "" : `/${slug}`}`;
  switch (r.kind) {
    case "capability":
      return key(r.capability.path);
    case "requirement":
      return key(r.requirement.capability, r.requirement.slug);
    case "renamed":
      report("renamed-spec-reference", "warning", `${cited} names a requirement now called '${r.requirement.name}'`);
      return key(r.requirement.capability, r.requirement.slug);
    case "pending":
      report("pending-spec-reference", "warning", `${cited} is provided only by active change '${r.change}'; it is pending until that change is archived`);
      return r.requirement !== undefined ? key(r.requirement.capability, r.requirement.slug) : r.capability !== undefined ? key(r.capability.path) : undefined;
    case "ambiguous":
      report("ambiguous-spec-reference", "warning", `${cited} is provided differently by active changes ${r.changes.map((c) => `'${c}'`).join(" and ")}; it resolves once one of them is archived`);
      return undefined;
    case "removed-by-change":
      report("spec-removed-by-change", "error", `${cited} names '${r.name}', which change '${r.change}' removes`);
      return undefined;
    case "unresolved":
      if (view.snapshot.unread.length > 0) {
        report("unverifiable-spec-reference", "warning", `${cited} does not resolve, but ${view.snapshot.unread.length} spec path(s) could not be read and may provide it`);
      } else {
        report("unresolved-spec-reference", "error", `${cited} does not resolve to any spec capability or requirement`);
      }
      return undefined;
  }
}
