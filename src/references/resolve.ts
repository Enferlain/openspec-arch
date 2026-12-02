import type { Unit } from "../documents/parse.js";
import { resolveRename, type IdRegistry, type RemovedId } from "../documents/registry.js";
import {
  applyDeltas,
  requirementSlug,
  type Capability,
  type RenamePair,
  type Requirement,
  type SpecSet,
  type SpecSnapshot,
} from "../integrations/openspec/specs.js";

// ---------------------------------------------------------------------------
// Architecture IDs (spec: architecture-references, renamed and removed ID citations)

export type IdResolution =
  | { kind: "declared"; unit: Unit }
  /** Renamed in ids.yaml; `unit` is absent when the new ID is not declared either. */
  | { kind: "renamed"; id: string; chain: string[]; unit?: Unit }
  | { kind: "removed"; removed: RemovedId }
  | { kind: "cycle"; cycle: string[] }
  | { kind: "unknown" };

export function resolveId(units: Map<string, Unit>, registry: IdRegistry, id: string): IdResolution {
  const declared = units.get(id);
  if (declared !== undefined) return { kind: "declared", unit: declared };
  const removed = registry.removed.get(id);
  if (removed !== undefined) return { kind: "removed", removed };
  const rename = resolveRename(registry, id);
  if (rename.kind === "cycle") return rename;
  if (rename.kind === "renamed") {
    const unit = units.get(rename.id);
    if (unit !== undefined) return { kind: "renamed", id: rename.id, chain: rename.chain, unit };
    const finalRemoved = registry.removed.get(rename.id);
    if (finalRemoved !== undefined) return { kind: "removed", removed: finalRemoved };
    return { kind: "renamed", id: rename.id, chain: rename.chain };
  }
  return { kind: "unknown" };
}

// ---------------------------------------------------------------------------
// Spec references (spec: architecture-references, spec references; design D10)

/** Spec state seen from accepted architecture, or from inside one change. */
export interface SpecView {
  change?: string;
  specs: SpecSet;
  /** Names the viewing change removes, by capability. */
  removed: Map<string, Set<string>>;
  /** Pairs the viewing change renames, by capability. */
  renamed: Map<string, RenamePair[]>;
  /** Every active change's synchronized specs (for pending references from accepted architecture). */
  others: Map<string, SpecSet>;
  snapshot: SpecSnapshot;
}

export function specView(snapshot: SpecSnapshot, change?: string): SpecView {
  const others = new Map<string, SpecSet>();
  for (const [name, deltas] of snapshot.deltas) {
    if (name !== change) others.set(name, applyDeltas(snapshot.main, deltas).specs);
  }
  if (change === undefined) return { specs: snapshot.main, removed: new Map(), renamed: new Map(), others, snapshot };
  const applied = applyDeltas(snapshot.main, snapshot.deltas.get(change) ?? []);
  return { change, specs: applied.specs, removed: applied.removed, renamed: applied.renamed, others, snapshot };
}

export type SpecResolution =
  | { kind: "capability"; capability: Capability }
  | { kind: "requirement"; requirement: Requirement; proposed: boolean }
  /** The slug names an older name; `requirement` is the current one. */
  | { kind: "renamed"; requirement: Requirement; via: "archive" | "change"; proposed: boolean }
  /** From accepted architecture: only an active change provides it. */
  | { kind: "pending"; change: string; requirement?: Requirement; capability?: Capability }
  /** From inside a change: that change removes it. */
  | { kind: "removed-by-change"; change: string; name: string }
  /** From accepted architecture: several active changes provide it, differently. */
  | { kind: "ambiguous"; changes: string[] }
  | { kind: "unresolved" };

interface ParsedRef {
  capability: string;
  slug?: string;
}

/** Candidate (capability, slug) splits of a reference, longest capability first. */
function splits(ref: string): ParsedRef[] {
  const segments = ref.split("/");
  const result: ParsedRef[] = [{ capability: ref }];
  if (segments.length > 1) result.push({ capability: segments.slice(0, -1).join("/"), slug: segments[segments.length - 1]! });
  return result;
}

const bySlug = (cap: Capability, slug: string): Requirement | undefined => [...cap.requirements.values()].find((r) => r.slug === slug);

function lookup(specs: SpecSet, ref: string): { capability: Capability; requirement?: Requirement; slug?: string } | undefined {
  for (const s of splits(ref)) {
    const cap = specs.get(s.capability);
    if (cap === undefined) continue;
    if (s.slug === undefined) return { capability: cap };
    const requirement = bySlug(cap, s.slug);
    return requirement === undefined ? { capability: cap, slug: s.slug } : { capability: cap, requirement, slug: s.slug };
  }
  return undefined;
}

/**
 * Follow rename pairs, in the order they happened, from a slug to the newest
 * name in the chain. The walk never stops early at an intermediate name that
 * happens to exist now: a later, unrelated requirement may have reused it.
 */
function finalName(slug: string, pairs: RenamePair[]): string | undefined {
  let current = slug;
  let name: string | undefined;
  let position = -1;
  for (;;) {
    const next = pairs.findIndex((p, i) => i > position && requirementSlug(p.from) === current);
    if (next === -1) return name;
    name = pairs[next]!.to;
    current = requirementSlug(name);
    position = next;
  }
}

export function resolveSpecRef(view: SpecView, ref: string): SpecResolution {
  const proposed = (r: Requirement): boolean => r.proposedBy !== undefined;
  const hit = lookup(view.specs, ref);
  if (hit !== undefined) {
    if (hit.requirement !== undefined) return { kind: "requirement", requirement: hit.requirement, proposed: proposed(hit.requirement) };
    if (hit.slug === undefined) return { kind: "capability", capability: hit.capability };
    const cap = hit.capability;
    const slug = hit.slug;

    if (view.change !== undefined) {
      // One history: renames already archived, then the change's own.
      const history = [...view.snapshot.archivedRenames.filter((r) => r.capability === cap.path), ...(view.renamed.get(cap.path) ?? [])];
      const ownFinal = finalName(slug, history);
      const own = ownFinal === undefined ? undefined : cap.requirements.get(ownFinal);
      if (own !== undefined) return { kind: "renamed", requirement: own, via: "change", proposed: true };
      // A requirement the change removes, possibly after renaming it.
      const removedName = [...(view.removed.get(cap.path) ?? [])].find(
        (n) => requirementSlug(n) === slug || (ownFinal !== undefined && requirementSlug(n) === requirementSlug(ownFinal)),
      );
      if (removedName !== undefined) return { kind: "removed-by-change", change: view.change, name: removedName };
    }
    const archivedFinal = finalName(
      slug,
      view.snapshot.archivedRenames.filter((r) => r.capability === cap.path),
    );
    const archived = archivedFinal === undefined ? undefined : cap.requirements.get(archivedFinal);
    if (archived !== undefined) return { kind: "renamed", requirement: archived, via: "archive", proposed: proposed(archived) };

    if (view.change === undefined) {
      // A rename an active change has already synchronized into the main
      // specs is part of their history too, until the change is archived.
      const archivedPairs = view.snapshot.archivedRenames.filter((r) => r.capability === cap.path);
      const found = new Map<string, Requirement>();
      for (const [, deltas] of [...view.snapshot.deltas].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const own = deltas.filter((d) => d.capability === cap.path).flatMap((d) => d.renamed);
        if (own.length === 0) continue;
        const final = finalName(slug, [...archivedPairs, ...own]);
        const req = final === undefined ? undefined : cap.requirements.get(final);
        if (req !== undefined) found.set(req.name, req);
      }
      if (found.size === 1) return { kind: "renamed", requirement: [...found.values()][0]!, via: "change", proposed: false };
    }
  }
  if (view.change === undefined) {
    // Every active change that provides it. Changes are isolated, so
    // accepted text never silently binds to one of several proposals.
    const providers: { change: string; requirement?: Requirement; capability?: Capability }[] = [];
    for (const [change, specs] of view.others) {
      const pending = lookup(specs, ref);
      if (pending === undefined) continue;
      if (pending.requirement !== undefined) providers.push({ change, requirement: pending.requirement });
      else if (pending.slug === undefined) providers.push({ change, capability: pending.capability });
    }
    if (providers.length === 1) {
      const p = providers[0]!;
      return p.requirement !== undefined ? { kind: "pending", change: p.change, requirement: p.requirement } : { kind: "pending", change: p.change, capability: p.capability! };
    }
    if (providers.length > 1) {
      // Equal only if they provide the same content: one requirement's block,
      // or for a capability its whole set of requirements.
      const content = (p: (typeof providers)[number]): string =>
        p.requirement !== undefined
          ? `requirement:${p.requirement.block.trim()}`
          : `capability:${JSON.stringify([...(p.capability?.requirements.values() ?? [])].map((r) => [r.name, r.block.trim()]).sort())}`;
      const blocks = new Set(providers.map(content));
      if (blocks.size === 1) {
        const p = providers[0]!;
        return p.requirement !== undefined
          ? { kind: "pending", change: providers.map((x) => x.change).join(", "), requirement: p.requirement }
          : { kind: "pending", change: providers.map((x) => x.change).join(", "), capability: p.capability! };
      }
      return { kind: "ambiguous", changes: providers.map((p) => p.change) };
    }
  }
  return { kind: "unresolved" };
}
