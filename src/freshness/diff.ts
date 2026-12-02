import { unitsOf, type ParsedDocument } from "../documents/parse.js";
import { resolveRename } from "../documents/registry.js";
import { CURRENT_NORMALIZER, governingFingerprint, requirementFingerprint } from "../fingerprints/index.js";
import { requirementSlug, type RenamePair } from "../integrations/openspec/specs.js";
import type { Project } from "../model/project.js";
import { resolveSpecRef, specView, type ResolvedRelationship } from "../references/index.js";
import { findCycles, Fingerprinter } from "./index.js";

export interface GoverningChange {
  /** An architecture ID, or `spec:<capability>[/<slug>]` for a cited requirement or capability. */
  id: string;
  kind: "changed" | "added" | "removed" | "renamed";
  /** For `renamed`: the old ID (via ids.yaml) or requirement key (via an archived rename). */
  from?: string;
  /** For `renamed`: whether the governing text changed too. */
  textChanged?: boolean;
}

export interface DiffImpact {
  changes: GoverningChange[];
  /** Consumers whose governing dependency changed or vanished. */
  direct: { dependency: string; consumer: string; path: string; line: number }[];
  /** Consumers reached through a consumer whose own contract did not change: [consumer, …, changed]. */
  indirect: { consumer: string; path: string[] }[];
  /** Other citations of changed IDs: code, tests, beads, supporting prose. */
  cited: { dependency: string; kind: string; source: string; path: string; line: number }[];
  cycles: string[][];
}

function governingFingerprints(project: Project): Map<string, string> {
  const result = new Map<string, string>();
  const view = project.views.get();
  const docs = new Map<string, ParsedDocument>();
  for (const doc of view.set.documents) docs.set(doc.path, doc);
  for (const unit of view.set.units.values()) {
    const doc = docs.get(unit.path);
    if (doc !== undefined && unitsOf(doc).includes(unit)) result.set(unit.id, governingFingerprint(doc, unit).value);
  }
  return result;
}

/** The canonical key a spec reference resolves to in a project's accepted specs. */
function specKey(project: Project, ref: string): string | undefined {
  const r = resolveSpecRef(specView(project.specs), ref);
  if (r.kind === "requirement" || r.kind === "renamed") return `spec:${r.requirement.capability}/${r.requirement.slug}`;
  if (r.kind === "capability") return `spec:${r.capability.path}`;
  return undefined;
}

/** A requirement name carried forward through rename pairs, oldest first. */
function forward(name: string, pairs: readonly RenamePair[]): string {
  let current = name;
  let position = -1;
  for (;;) {
    const next = pairs.findIndex((p, i) => i > position && requirementSlug(p.from) === requirementSlug(current));
    if (next === -1) return current;
    current = pairs[next]!.to;
    position = next;
  }
}

/**
 * Changes to the requirements and capabilities architecture cites: their
 * fingerprints compared like governing text. A requirement renamed by a
 * change archived in between is a rename, found through the archive.
 */
function specChanges(base: Project, current: Project): GoverningChange[] {
  const before = new Fingerprinter(base, base.views.get());
  const after = new Fingerprinter(current, current.views.get());
  const citedKeys = (p: Project): Set<string> =>
    new Set(p.references.relationshipsIn().flatMap((r) => (r.resolved?.startsWith("spec:") === true ? [r.resolved] : [])));
  const changes: GoverningChange[] = [];
  for (const key of [...citedKeys(current)].sort()) {
    const now = after.dependency(key, CURRENT_NORMALIZER)?.fingerprint;
    if (now === undefined) continue;
    const then = before.dependency(key, CURRENT_NORMALIZER)?.fingerprint;
    if (then !== undefined) {
      if (then !== now) changes.push({ id: key, kind: "changed" });
      continue;
    }
    const r = resolveSpecRef(specView(current.specs), key.slice(5));
    const requirement = r.kind === "requirement" || r.kind === "renamed" ? r.requirement : undefined;
    const pairs = current.specs.archivedRenames.filter((p) => p.capability === requirement?.capability);
    const old = requirement === undefined ? undefined : [...(base.specs.main.get(requirement.capability)?.requirements.values() ?? [])].find((q) => q.slug !== requirement.slug && requirementSlug(forward(q.name, pairs)) === requirement.slug);
    if (old === undefined) changes.push({ id: key, kind: "added" });
    else changes.push({ id: key, kind: "renamed", from: `spec:${old.capability}/${old.slug}`, textChanged: requirementFingerprint(old, CURRENT_NORMALIZER).value !== now });
  }
  // Cited before, and resolving to nothing now (not even through a rename): removed.
  for (const key of [...citedKeys(base)].sort()) if (specKey(current, key.slice(5)) === undefined) changes.push({ id: key, kind: "removed" });
  return changes;
}

const consumerKey = (r: ResolvedRelationship): string | undefined =>
  r.source.kind === "unit" ? r.source.id : r.source.kind === "file" && r.kind === "instruction" ? `file:${r.path}` : undefined;
const isGoverningKind = (r: ResolvedRelationship): boolean => r.kind === "governing" || r.kind === "requires" || r.kind === "instruction";

/**
 * Declared impact of the governing changes between two snapshots of accepted
 * architecture (spec: architecture-freshness, indirect impact), including
 * the spec requirements and capabilities it cites. Only governing text
 * counts: an edit to explanatory text changes nothing here.
 */
export function diffImpact(base: Project, current: Project): DiffImpact {
  const before = governingFingerprints(base);
  const after = governingFingerprints(current);
  const changes: GoverningChange[] = [];
  // An ID gone from the base but renamed (in ids.yaml) to one that exists now is a rename, not a removal plus an addition.
  const renamedTo = new Map<string, string>();
  for (const id of before.keys()) {
    if (after.has(id)) continue;
    const r = resolveRename(current.architecture.registry, id);
    if (r.kind === "renamed" && after.has(r.id) && !before.has(r.id)) renamedTo.set(r.id, id);
  }
  for (const [id, fp] of after) {
    const from = renamedTo.get(id);
    if (from !== undefined) changes.push({ id, kind: "renamed", from, textChanged: before.get(from) !== fp });
    else if (!before.has(id)) changes.push({ id, kind: "added" });
    else if (before.get(id) !== fp) changes.push({ id, kind: "changed" });
  }
  const renamedFrom = new Set(renamedTo.values());
  for (const id of before.keys()) if (!after.has(id) && !renamedFrom.has(id)) changes.push({ id, kind: "removed" });
  changes.push(...specChanges(base, current));
  changes.sort((a, b) => (a.id < b.id ? -1 : 1));

  const relationships = current.references.relationshipsIn();
  // Consumers are affected by a changed, removed, or renamed-and-reworded ID; a pure rename leaves them current.
  const changedIds = new Set(changes.filter((c) => c.kind === "changed" || c.kind === "removed" || (c.kind === "renamed" && c.textChanged === true)).map((c) => c.id));
  // A citation that no longer resolves counts against what it resolved to before.
  const targetOf = (r: ResolvedRelationship): string | undefined => r.resolved ?? (r.target.kind === "id" ? r.target.id : specKey(base, r.target.ref));

  const direct: DiffImpact["direct"] = [];
  const cited: DiffImpact["cited"] = [];
  for (const r of relationships) {
    const target = targetOf(r);
    if (target === undefined || !changedIds.has(target)) continue;
    const consumer = consumerKey(r);
    if (isGoverningKind(r) && consumer !== undefined) direct.push({ dependency: target, consumer, path: r.path, line: r.line });
    else cited.push({ dependency: target, kind: r.kind, source: r.source.kind === "bead" ? `bead ${r.source.id}` : r.source.kind === "unit" ? r.source.id : r.path, path: r.path, line: r.line });
  }

  // Reverse governing graph over the current snapshot.
  const consumersOf = new Map<string, string[]>();
  for (const r of relationships) {
    const target = targetOf(r);
    const consumer = consumerKey(r);
    if (target === undefined || consumer === undefined || !isGoverningKind(r)) continue;
    consumersOf.set(target, [...new Set([...(consumersOf.get(target) ?? []), consumer])]);
  }
  // Breadth-first: each consumer once, with its shortest path; linear in the graph's size.
  const directSet = new Set(direct.map((d) => d.consumer));
  const reached = new Map<string, string[]>();
  for (const d of direct) if (!reached.has(d.consumer)) reached.set(d.consumer, [d.consumer, d.dependency]);
  const queue = [...reached.keys()];
  const indirect = new Map<string, { consumer: string; path: string[] }>();
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i]!;
    for (const next of consumersOf.get(node) ?? []) {
      if (reached.has(next)) continue;
      const p = [next, ...reached.get(node)!];
      reached.set(next, p);
      queue.push(next);
      if (!directSet.has(next)) indirect.set(next, { consumer: next, path: p });
    }
  }
  const edges: [string, string][] = [];
  for (const [dependency, consumers] of consumersOf) for (const c of consumers) edges.push([c, dependency]);
  const cycles = findCycles(edges);

  const byKey = <T extends { consumer?: string; dependency?: string; path: unknown }>(a: T, b: T): number => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1;
  return {
    changes,
    direct: direct.sort(byKey),
    indirect: [...indirect.values()].sort((a, b) => a.path.length - b.path.length || (a.consumer < b.consumer ? -1 : 1)),
    cited: cited.sort(byKey),
    cycles,
  };
}
