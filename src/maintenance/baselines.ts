/**
 * Bead baselines (spec: architecture-maintenance, bead review baseline; design D10).
 *
 * For each reference a bead cites, the governing fingerprint it was written or
 * reconciled against:
 * - the one `review --bead` recorded in the bead's metadata, if any;
 * - otherwise the reference's governing content at the last commit before the
 *   bead's `created_at`.
 *
 * `created_at` never changes, and only `review --bead` writes the metadata, so
 * ordinary updates to a bead (status, notes) never move a baseline.
 */
import { CURRENT_NORMALIZER, isSupportedNormalizer } from "../fingerprints/index.js";
import { createHash } from "node:crypto";
import { canonicalizer, Fingerprinter } from "../freshness/index.js";
import { dependencyText } from "../freshness/review.js";
import { META, type Bead } from "../integrations/beads/index.js";
import { commitBefore, resolveCommit, RevisionSource } from "../integrations/git/git-sources.js";
import { loadProject, type Project } from "../model/project.js";
import { formatTarget, resolveId, resolveSpecRef, specView, type ResolvedRelationship } from "../references/index.js";

/** What `review --bead` records under `openspec_arch.reviewed`. */
export interface ReviewedMetadata {
  normalizer: number;
  /** HEAD when the review was recorded, for the diff command. */
  commit?: string;
  /** The change whose proposed text the bead was reconciled with; absent for accepted architecture. */
  change?: string;
  /** Reference → governing fingerprint. */
  refs: Record<string, string>;
}

export interface BeadReference {
  ref: string;
  status: "current" | "changed" | "no-baseline";
  /** Where the baseline came from. */
  source?: "reviewed" | "created";
  /** The commit the baseline was taken at, when known: for `git diff <commit>`. */
  commit?: string;
  baseline?: string;
  current?: string;
  /** For `changed` or `no-baseline`: why, in words. */
  reason?: string;
  /** The file holding the reference's governing text now. */
  path?: string;
}

export function parseReviewed(bead: Bead): ReviewedMetadata | undefined {
  const raw = bead.metadata[META.reviewed];
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (value === null || typeof value !== "object") return undefined;
  const o = value as Record<string, unknown>;
  if (typeof o["normalizer"] !== "number" || o["refs"] === null || typeof o["refs"] !== "object") return undefined;
  const refs: Record<string, string> = {};
  for (const [k, v] of Object.entries(o["refs"] as Record<string, unknown>)) if (typeof v === "string") refs[k] = v;
  return { normalizer: o["normalizer"], ...(typeof o["commit"] === "string" ? { commit: o["commit"] } : {}), ...(typeof o["change"] === "string" ? { change: o["change"] } : {}), refs };
}

/** A bead citation resolved in a view: accepted architecture as indexed, or a change's view (its overlays and spec deltas). */
function resolveIn(project: Project, r: ResolvedRelationship, change: string | undefined): string | undefined {
  if (change === undefined) return r.resolved;
  if (r.target.kind === "id") {
    const x = resolveId(project.views.get(change).set.units, project.architecture.registry, r.target.id);
    return x.kind === "declared" ? x.unit.id : x.kind === "renamed" && x.unit !== undefined ? x.unit.id : undefined;
  }
  const x = resolveSpecRef(specView(project.specs, change), r.target.ref);
  if (x.kind === "capability") return `spec:${x.capability.path}`;
  if (x.kind === "requirement" || x.kind === "renamed") return `spec:${x.requirement.capability}/${x.requirement.slug}`;
  return undefined;
}

/** What a bead cites, in a view: the references that resolve (as dependency keys, in citation order) and the citations that don't. */
export function beadCitations(project: Project, beadId: string, change?: string): { refs: string[]; unresolved: string[] } {
  const refs: string[] = [];
  const unresolved: string[] = [];
  for (const r of project.references.relationships) {
    if (r.source.kind !== "bead" || r.source.id !== beadId) continue;
    const key = resolveIn(project, r, change);
    if (key === undefined) {
      const raw = formatTarget(r.target);
      if (!unresolved.includes(raw)) unresolved.push(raw);
    } else if (!refs.includes(key)) refs.push(key);
  }
  return { refs, unresolved };
}

/** The references a bead cites that resolve in a view. */
export const citedRefs = (project: Project, beadId: string, change?: string): string[] => beadCitations(project, beadId, change).refs;

/** Projects at past commits, loaded once each. */
export class RevisionProjects {
  private readonly loaded = new Map<string, Promise<Project>>();
  constructor(private readonly root: string) {}
  get(commit: string): Promise<Project> {
    let p = this.loaded.get(commit);
    if (p === undefined) this.loaded.set(commit, (p = loadProject(this.root, { source: new RevisionSource(this.root, commit), beads: false })));
    return p;
  }
}

/** The governing fingerprint of a reference in a view, under a normalizer. A change absent from the project gives accepted text. */
function fingerprintIn(project: Project, ref: string, normalizer: number, change?: string): string | undefined {
  const known = change !== undefined && (project.architecture.overlays.has(change) || project.specs.deltas.has(change));
  return new Fingerprinter(project, project.views.get(known ? change : undefined)).dependency(ref, normalizer)?.fingerprint;
}

/**
 * The state of each reference a bead cites, against its baseline, in a view: accepted architecture, or a
 * change's proposed text. Fingerprints are of content, so a review against a change's proposed text stays
 * current once exactly that text is accepted. `revisions` shares loaded past projects across beads.
 */
export async function beadReferences(project: Project, bead: Bead, revisions: RevisionProjects = new RevisionProjects(project.root), change?: string): Promise<BeadReference[]> {
  const refs = citedRefs(project, bead.id, change);
  if (refs.length === 0) return [];
  const reviewed = parseReviewed(bead);
  const fp = new Fingerprinter(project, project.views.get(change));
  const pathOf = (ref: string): string | undefined => (ref.startsWith("spec:") ? undefined : fp.unit(ref)?.path);
  const result: BeadReference[] = [];
  let created: { commit?: string; project?: Project } | undefined;
  for (const ref of refs) {
    const path = pathOf(ref);
    const at = path === undefined ? {} : { path };
    const recorded = reviewed?.refs[ref];
    if (reviewed !== undefined && recorded !== undefined && isSupportedNormalizer(reviewed.normalizer)) {
      const current = fp.dependency(ref, reviewed.normalizer)?.fingerprint;
      const commit = reviewed.commit === undefined ? {} : { commit: reviewed.commit };
      result.push(
        current === recorded
          ? { ref, status: "current", source: "reviewed", baseline: recorded, current, ...commit, ...at }
          : {
              ref,
              status: "changed",
              source: "reviewed",
              baseline: recorded,
              ...(current === undefined ? {} : { current }),
              ...commit,
              reason: `its governing text ${reviewed.change === change ? "changed since" : `here differs from the ${reviewed.change === undefined ? "accepted" : `proposed (change '${reviewed.change}')`} text`} the bead was reviewed against${reviewed.change === change ? " it" : ""}`,
              ...at,
            },
      );
      continue;
    }
    if (created === undefined) {
      created = {};
      const commit = bead.created_at === undefined ? undefined : commitBefore(project.root, bead.created_at);
      if (commit !== undefined) created = { commit, project: await revisions.get(commit) };
    }
    if (created.project === undefined || created.commit === undefined) {
      result.push({ ref, status: "no-baseline", reason: bead.created_at === undefined ? "bd gives no creation time for the bead" : "no commit precedes the bead's creation", ...at });
      continue;
    }
    // The reference as it was named then: an ID renamed since is found under its old name.
    const old = created.project;
    const current = fp.dependency(ref, CURRENT_NORMALIZER)?.fingerprint;
    const then = fingerprintIn(old, ref, CURRENT_NORMALIZER, change) ?? oldName(project, old, ref, change);
    if (then === undefined) {
      // Nothing to compare with: written before the text was committed, or citing what didn't exist yet.
      result.push({ ref, status: "no-baseline", source: "created", commit: created.commit, ...(current === undefined ? {} : { current }), reason: "it wasn't in the last commit before the bead was created", ...at });
    } else if (then === current) {
      result.push({ ref, status: "current", source: "created", commit: created.commit, baseline: then, current, ...at });
    } else {
      result.push({ ref, status: "changed", source: "created", commit: created.commit, baseline: then, ...(current === undefined ? {} : { current }), reason: "its governing text changed since the bead was created", ...at });
    }
  }
  return result;
}

/** A reference's fingerprint at a past commit under an earlier name that ids.yaml maps to it. */
function oldName(project: Project, old: Project, ref: string, change?: string): string | undefined {
  if (ref.startsWith("spec:")) return undefined;
  const canonical = canonicalizer(project, change);
  for (const id of old.views.get().set.units.keys()) if (id !== ref && canonical.id(id) === ref) return fingerprintIn(old, id, CURRENT_NORMALIZER, change);
  return undefined;
}

/** What `review --bead` shows before recording, and the token that recording must name. */
export interface BeadReviewPresentation {
  bead: string;
  change?: string;
  references: (BeadReference & { text?: string })[];
  /** Citations that resolve to nothing in the view: the bead can't be reconciled while they remain. */
  unresolved: string[];
  token: string;
}

export async function presentBeadReview(project: Project, bead: Bead, change?: string): Promise<BeadReviewPresentation> {
  const references = (await beadReferences(project, bead, undefined, change)).map((r) => {
    const text = dependencyText(project, change, r.ref);
    return text === undefined ? r : { ...r, text };
  });
  const { unresolved } = beadCitations(project, bead.id, change);
  const fp = new Fingerprinter(project, project.views.get(change));
  const state = references.map((r) => [r.ref, fp.dependency(r.ref, CURRENT_NORMALIZER)?.fingerprint ?? null]);
  const token = createHash("sha256").update(JSON.stringify([bead.id, change ?? null, state, unresolved])).digest("hex").slice(0, 16);
  return { bead: bead.id, ...(change === undefined ? {} : { change }), references, unresolved, token };
}

/** The metadata `review --bead` writes: every cited reference at its current fingerprint in the view reviewed. */
export function reviewedMetadata(project: Project, bead: Bead, change?: string): ReviewedMetadata {
  const fp = new Fingerprinter(project, project.views.get(change));
  const previous = parseReviewed(bead);
  const refs: Record<string, string> = {};
  // Entries for references the bead no longer cites are kept; current citations get current fingerprints.
  if (previous !== undefined && previous.normalizer === CURRENT_NORMALIZER) Object.assign(refs, previous.refs);
  for (const ref of citedRefs(project, bead.id, change)) {
    const f = fp.dependency(ref, CURRENT_NORMALIZER)?.fingerprint;
    if (f !== undefined) refs[ref] = f;
  }
  const commit = resolveCommit(project.root, "HEAD");
  return { normalizer: CURRENT_NORMALIZER, ...(commit === undefined ? {} : { commit }), ...(change === undefined ? {} : { change }), refs };
}
