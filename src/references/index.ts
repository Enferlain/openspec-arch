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
  /** Relationships by resolved target key. */
  byTarget: Map<string, ResolvedRelationship[]>;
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

  const relationships: ResolvedRelationship[] = [];
  for (const r of all) {
    const change = sourceChange(r);
    const live = r.source.kind === "bead" ? " (bead data read live)" : "";
    const report = (code: string, severity: "error" | "warning", message: string, ids?: string[]): void =>
      void diagnostics.push(diagnostic(code, severity, `${message}${live}`, r.path, { line: r.line, ids }));
    const resolved = resolveTarget(r.target, views.get(change).set.units, architecture, viewFor(change), report);
    relationships.push(resolved === undefined ? r : { ...r, resolved });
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
  return { relationships, byTarget, diagnostics, coverage: { code: inputs.code.coverage, beads } };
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
