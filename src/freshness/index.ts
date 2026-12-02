/**
 * Review records, computed suspicion, indirect impact and principle triage
 * (spec: architecture-freshness). Nothing here is stored except by the
 * explicit `review` and `triage` operations; every status is computed from
 * current fingerprints and the records.
 */
import { createHash } from "node:crypto";
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { unitsOf, type ParsedDocument, type Unit } from "../documents/parse.js";
import { ancestorsOf } from "../documents/tree.js";
import { canonicalize, CURRENT_NORMALIZER, definitionsOf, governingFingerprint, isSupportedNormalizer, requirementFingerprint } from "../fingerprints/index.js";
import { parseMarkdown } from "../documents/parse.js";
import type { Project } from "../model/project.js";
import type { ArchitectureView } from "../model/view.js";
import { resolveSpecRef, specView, type ResolvedRelationship } from "../references/index.js";
import { readRecords, type DependencyReview, type RecordSet, type SliceKind, type TriageRecord } from "./records.js";

export * from "./records.js";

export type Status = "current" | "suspect" | "unreviewed" | "deferred" | "escalated" | "unverifiable" | "broken";

export interface RelationshipStatus {
  /** The change whose view this is; absent for accepted architecture. */
  change?: string;
  consumer: string;
  /** Dependency key: a resolved ID, `spec:<capability>[/<slug>]`, or the citation as written when it does not resolve. */
  dependency: string;
  slice: SliceKind;
  status: Status;
  /** For `suspect`: which side changed since the review. */
  consumerChanged?: boolean;
  dependencyChanged?: boolean;
  /** The dependency is a principle: its changes go through triage. */
  principle: boolean;
  record?: DependencyReview;
  /** Where the consumer cites the dependency. */
  locations: { path: string; line: number }[];
  /** Current fingerprints under the record's normalizer (or the current one), for comparison. */
  consumerFingerprint?: string;
  dependencyFingerprint?: string;
  /** Current fingerprints under the current normalizer: what a new review records. */
  currentConsumerFingerprint?: string;
  currentDependencyFingerprint?: string;
}

export interface TriageObligation {
  principle: string;
  fingerprint: string;
  /** Consumers whose reviews predate the principle's current text. */
  consumers: string[];
  record?: TriageRecord;
}

export interface IndirectImpact {
  change?: string;
  consumer: string;
  /** From the consumer to the changed dependency: [consumer, …, changed]. */
  path: string[];
}

export interface FreshnessReport {
  relationships: RelationshipStatus[];
  triage: TriageObligation[];
  indirect: IndirectImpact[];
  cycles: string[][];
  records: RecordSet;
  diagnostics: Diagnostic[];
}

const hash = (value: unknown): string => `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;

/** Fingerprints of consumers and dependencies within one view. */
class Fingerprinter {
  private readonly docOf = new Map<string, ParsedDocument>();

  constructor(
    private readonly project: Project,
    private readonly view: ArchitectureView,
  ) {
    for (const doc of view.set.documents) for (const unit of unitsOf(doc)) if (!this.docOf.has(unit.id)) this.docOf.set(unit.id, doc);
  }

  unit(id: string): Unit | undefined {
    return this.view.set.units.get(id);
  }

  /** The governing fingerprint of a unit, under a normalizer version. */
  private governing(id: string, normalizer: number): string | undefined {
    const unit = this.view.set.units.get(id);
    const doc = this.docOf.get(id);
    return unit === undefined || doc === undefined ? undefined : governingFingerprint(doc, unit, normalizer).value;
  }

  consumer(consumer: string, normalizer: number): string | undefined {
    if (!consumer.startsWith("file:")) return this.governing(consumer, normalizer);
    const text = this.project.code.instructionTexts.get(consumer.slice(5));
    if (text === undefined) return undefined;
    const root = parseMarkdown(text);
    return hash(["instruction", canonicalize(root.children, normalizer, definitionsOf(root))]);
  }

  dependency(key: string, normalizer: number): { fingerprint: string; slice: SliceKind } | undefined {
    if (!key.startsWith("spec:")) {
      const fp = this.governing(key, normalizer);
      return fp === undefined ? undefined : { fingerprint: fp, slice: "contract" };
    }
    const r = resolveSpecRef(specView(this.project.specs, this.view.change), key.slice(5));
    if (r.kind === "requirement" || r.kind === "renamed" || (r.kind === "pending" && r.requirement !== undefined)) {
      return { fingerprint: requirementFingerprint(r.requirement!, normalizer).value, slice: "spec" };
    }
    const capability = r.kind === "capability" ? r.capability : r.kind === "pending" ? r.capability : undefined;
    if (capability === undefined) return undefined;
    const fps = [...capability.requirements.values()].map((req) => [req.name, requirementFingerprint(req, normalizer).value]).sort();
    return { fingerprint: hash(["capability", fps]), slice: "spec" };
  }
}

/** Every ID configured as a principle, or below one, in a view. */
function principlesIn(project: Project, view: ArchitectureView): Set<string> {
  const roots = new Set(project.config.principles);
  const result = new Set<string>();
  for (const id of view.set.units.keys()) {
    if (roots.has(id) || ancestorsOf(view.set, id).some((a) => roots.has(a))) result.add(id);
  }
  return result;
}

/** A consumer's key: its unit ID, or `file:<path>` for an instruction file. */
const consumerOf = (r: ResolvedRelationship): string | undefined =>
  r.source.kind === "unit" ? r.source.id : r.source.kind === "file" && r.kind === "instruction" ? `file:${r.path}` : undefined;

const isFreshnessRelationship = (r: ResolvedRelationship): boolean => r.kind === "governing" || r.kind === "requires" || r.kind === "instruction";

/**
 * The freshness of every governing relationship: in accepted architecture,
 * and for each change's own overlay units. Records come from the same
 * snapshot as everything else.
 */
export function computeFreshness(project: Project, records?: RecordSet): FreshnessReport {
  const changes = [...project.architecture.overlays.keys()].sort();
  const recordSet = records ?? readRecords(project.source, changes);
  const relationships: RelationshipStatus[] = [];
  const triage: TriageObligation[] = [];
  const diagnostics: Diagnostic[] = [...recordSet.diagnostics];

  for (const change of [undefined, ...changes]) {
    const view = project.views.get(change);
    const fp = new Fingerprinter(project, view);
    const principles = principlesIn(project, view);
    const own = recordSet.reviews.get(change ?? "") ?? new Map();
    const accepted = recordSet.reviews.get("") ?? new Map();
    const inView = project.references.relationshipsIn(change).filter(isFreshnessRelationship);
    // Accepted view: every consumer outside overlays. A change: only its own overlay units.
    const relevant = change === undefined ? inView : inView.filter((r) => r.source.kind === "unit" && r.source.change === change);

    const grouped = new Map<string, { consumer: string; dependency: string; resolved: boolean; locations: { path: string; line: number }[] }>();
    for (const r of relevant) {
      const consumer = consumerOf(r);
      if (consumer === undefined) continue;
      const dependency = r.resolved ?? (r.target.kind === "id" ? r.target.id : `spec:${r.target.ref}`);
      const key = `${consumer}\0${dependency}`;
      const entry = grouped.get(key) ?? { consumer, dependency, resolved: r.resolved !== undefined, locations: [] };
      entry.locations.push({ path: r.path, line: r.line });
      grouped.set(key, entry);
    }

    for (const g of [...grouped.values()].sort((a, b) => (a.consumer < b.consumer ? -1 : a.consumer > b.consumer ? 1 : a.dependency < b.dependency ? -1 : 1))) {
      const base = { ...(change === undefined ? {} : { change }), consumer: g.consumer, dependency: g.dependency, principle: principles.has(g.dependency), locations: g.locations };
      if (!g.resolved) {
        relationships.push({ ...base, slice: g.dependency.startsWith("spec:") ? "spec" : "contract", status: "broken" });
        continue;
      }
      const record = own.get(g.consumer)?.dependencies.get(g.dependency) ?? (change === undefined ? undefined : accepted.get(g.consumer)?.dependencies.get(g.dependency));
      const normalizer = record?.normalizer ?? CURRENT_NORMALIZER;
      const slice: SliceKind = g.dependency.startsWith("spec:") ? "spec" : "contract";
      if (!isSupportedNormalizer(normalizer)) {
        // The record cannot be compared, but a new review can re-take it under the current normalizer.
        const c = fp.consumer(g.consumer, CURRENT_NORMALIZER);
        const d = fp.dependency(g.dependency, CURRENT_NORMALIZER)?.fingerprint;
        relationships.push({
          ...base,
          slice,
          status: "unverifiable",
          ...(record === undefined ? {} : { record }),
          ...(c === undefined ? {} : { currentConsumerFingerprint: c }),
          ...(d === undefined ? {} : { currentDependencyFingerprint: d }),
        });
        continue;
      }
      const consumerFp = fp.consumer(g.consumer, normalizer);
      const dep = fp.dependency(g.dependency, normalizer);
      const currentConsumer = normalizer === CURRENT_NORMALIZER ? consumerFp : fp.consumer(g.consumer, CURRENT_NORMALIZER);
      const currentDep = normalizer === CURRENT_NORMALIZER ? dep?.fingerprint : fp.dependency(g.dependency, CURRENT_NORMALIZER)?.fingerprint;
      const fingerprints = {
        ...(consumerFp === undefined ? {} : { consumerFingerprint: consumerFp }),
        ...(dep === undefined ? {} : { dependencyFingerprint: dep.fingerprint }),
        ...(currentConsumer === undefined ? {} : { currentConsumerFingerprint: currentConsumer }),
        ...(currentDep === undefined ? {} : { currentDependencyFingerprint: currentDep }),
      };
      if (record === undefined) {
        relationships.push({ ...base, slice, status: "unreviewed", ...fingerprints });
        continue;
      }
      const consumerChanged = consumerFp !== record.consumerFingerprint;
      let dependencyChanged = dep?.fingerprint !== record.fingerprint;
      if (dependencyChanged && base.principle) {
        // A principle's change makes a consumer suspect only once triage names it.
        const t = recordSet.triage.get(g.dependency);
        dependencyChanged = t !== undefined && t.fingerprint === dep?.fingerprint && t.affected.includes(g.consumer);
      }
      const status: Status = consumerChanged || dependencyChanged ? "suspect" : record.outcome === "deferred" ? "deferred" : record.outcome === "escalated" ? "escalated" : "current";
      relationships.push({
        ...base,
        slice,
        status,
        ...(status === "suspect" ? { consumerChanged, dependencyChanged } : {}),
        record,
        ...fingerprints,
      });
    }

    // One triage obligation per principle whose text moved past what its consumers were reviewed against.
    if (change === undefined) {
      const byPrinciple = new Map<string, string[]>();
      for (const s of relationships.filter((r) => r.change === undefined && r.principle && r.record !== undefined)) {
        const current = fp.dependency(s.dependency, s.record!.normalizer)?.fingerprint;
        if (current !== undefined && current !== s.record!.fingerprint) byPrinciple.set(s.dependency, [...(byPrinciple.get(s.dependency) ?? []), s.consumer]);
      }
      for (const [principle, consumers] of [...byPrinciple].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const current = fp.dependency(principle, CURRENT_NORMALIZER)!.fingerprint;
        const record = recordSet.triage.get(principle);
        if (record !== undefined && record.fingerprint === current) continue;
        triage.push({ principle, fingerprint: current, consumers: [...new Set(consumers)].sort(), ...(record === undefined ? {} : { record }) });
      }
    }
  }

  const { indirect, cycles } = indirectImpact(relationships);
  for (const cycle of cycles) {
    diagnostics.push(diagnostic("dependency-cycle", "warning", `governing dependencies form a cycle: ${[...cycle, cycle[0]].join(" → ")}`, "openspec/architecture", { ids: cycle }));
  }
  return { relationships, triage, indirect, cycles, records: recordSet, diagnostics };
}

/**
 * Consumers reached through unchanged contracts (spec: architecture-freshness,
 * indirect impact). When B's dependency on A is suspect because A changed, C
 * (which depends on B) is an indirect impact via B, unless C's own
 * relationship is suspect already. Cycles are reported, never looped.
 */
export function indirectImpact(relationships: RelationshipStatus[]): { indirect: IndirectImpact[]; cycles: string[][] } {
  const indirect: IndirectImpact[] = [];
  const cycles = new Map<string, string[]>();
  for (const change of [...new Set(relationships.map((r) => r.change ?? ""))]) {
    const inView = relationships.filter((r) => (r.change ?? "") === change);
    const consumersOf = new Map<string, string[]>();
    for (const r of inView) consumersOf.set(r.dependency, [...(consumersOf.get(r.dependency) ?? []), r.consumer]);
    const directlySuspect = new Set(inView.filter((r) => r.status === "suspect").map((r) => r.consumer));
    const seen = new Set<string>();
    for (const start of inView.filter((r) => r.status === "suspect" && r.dependencyChanged === true)) {
      const walk = (node: string, path: string[]): void => {
        for (const next of consumersOf.get(node) ?? []) {
          if (path.includes(next)) {
            // Paths are built newest first: the cycle runs from here back to `next`.
            const cycle = path.slice(0, path.indexOf(next) + 1);
            const min = [...cycle].sort()[0]!;
            const rotated = [...cycle.slice(cycle.indexOf(min)), ...cycle.slice(0, cycle.indexOf(min))];
            cycles.set(rotated.join(","), rotated);
            continue;
          }
          const key = `${next}\0${path.join(",")}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!directlySuspect.has(next)) indirect.push({ ...(change === "" ? {} : { change }), consumer: next, path: [next, ...path] });
          walk(next, [next, ...path]);
        }
      };
      walk(start.consumer, [start.consumer, start.dependency]);
    }
  }
  // One entry per (view, consumer, path); shortest paths first.
  const unique = new Map<string, IndirectImpact>();
  for (const i of indirect.sort((a, b) => a.path.length - b.path.length)) unique.set(`${i.change ?? ""}\0${i.path.join(",")}`, i);
  return { indirect: [...unique.values()], cycles: [...cycles.values()] };
}
