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
import { resolveRename } from "../documents/registry.js";
import { readRecords, reviewPath, triagePath, type DependencyReview, type RecordSet, type ReviewRecord, type SliceKind, type TriageRecord } from "./records.js";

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
  /** The change whose view rewords the principle; absent for accepted architecture. */
  change?: string;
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

/**
 * Fingerprints by parsed unit or requirement and normalizer. Views share the
 * accepted units they inherit, so each is fingerprinted once however many
 * changes are evaluated.
 */
const memo = new WeakMap<object, Map<number, string>>();
function memoized(key: object, normalizer: number, compute: () => string): string {
  let byNormalizer = memo.get(key);
  if (byNormalizer === undefined) memo.set(key, (byNormalizer = new Map()));
  let value = byNormalizer.get(normalizer);
  if (value === undefined) byNormalizer.set(normalizer, (value = compute()));
  return value;
}

/** Fingerprints of consumers and dependencies within one view. */
export class Fingerprinter {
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
    return unit === undefined || doc === undefined ? undefined : memoized(unit, normalizer, () => governingFingerprint(doc, unit, normalizer).value);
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
      const requirement = r.requirement!;
      return { fingerprint: memoized(requirement, normalizer, () => requirementFingerprint(requirement, normalizer).value), slice: "spec" };
    }
    const capability = r.kind === "capability" ? r.capability : r.kind === "pending" ? r.capability : undefined;
    if (capability === undefined) return undefined;
    const fps = [...capability.requirements.values()].map((req) => [req.name, memoized(req, normalizer, () => requirementFingerprint(req, normalizer).value)]).sort();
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
  // Every active change: with architecture overlays, spec deltas, or both.
  const changes = [...new Set([...project.architecture.overlays.keys(), ...project.specs.deltas.keys()])].sort();
  const recordSet = records ?? readRecords(project.source, changes);
  const relationships: RelationshipStatus[] = [];
  /** Positions in `relationships` of accepted consumers evaluated in a change's view. */
  const inherited = new Set<number>();
  const triage: TriageObligation[] = [];
  const diagnostics: Diagnostic[] = [...recordSet.diagnostics];

  const acceptedFp = new Fingerprinter(project, project.views.get());
  for (const change of [undefined, ...changes]) {
    const view = project.views.get(change);
    const fp = change === undefined ? acceptedFp : new Fingerprinter(project, view);
    const principles = principlesIn(project, view);
    // The triage that applies in this view: the change's own, else the accepted one (as for reviews).
    const ownTriage = recordSet.triage.get(change ?? "");
    const triageFor = (principle: string): TriageRecord | undefined => ownTriage?.get(principle) ?? (change === undefined ? undefined : recordSet.triage.get("")?.get(principle));
    const canonical = canonicalizer(project, change);
    // Records by canonical consumer and dependency: a review kept under an ID
    // since renamed in ids.yaml, or a requirement since renamed, still counts.
    // An exact key wins over one reached through a rename.
    const index = (records: Map<string, ReviewRecord> | undefined): Map<string, Map<string, DependencyReview>> => {
      const result = new Map<string, Map<string, DependencyReview>>();
      const entries = [...(records ?? new Map<string, ReviewRecord>()).values()].flatMap((r) => [...r.dependencies].map(([dep, review]) => ({ consumer: r.consumer, dep, review })));
      const exact = (e: { consumer: string; dep: string }): boolean => canonical.id(e.consumer) === e.consumer && canonical.dependency(e.dep) === e.dep;
      for (const e of [...entries.filter((x) => !exact(x)), ...entries.filter(exact)]) {
        const c = canonical.id(e.consumer);
        const deps = result.get(c) ?? new Map<string, DependencyReview>();
        deps.set(canonical.dependency(e.dep), e.review);
        result.set(c, deps);
      }
      return result;
    };
    const own = index(recordSet.reviews.get(change ?? ""));
    const accepted = index(recordSet.reviews.get(""));
    // Every relationship in effect in the view: in a change, its own overlay
    // units and the accepted consumers it inherits, which a proposed change to
    // what they depend on can make suspect.
    const inView = project.references.relationshipsIn(change).filter(isFreshnessRelationship);

    const grouped = new Map<string, { consumer: string; dependency: string; resolved: boolean; own: boolean; locations: { path: string; line: number }[] }>();
    for (const r of inView) {
      const consumer = consumerOf(r);
      if (consumer === undefined) continue;
      const dependency = r.resolved ?? (r.target.kind === "id" ? r.target.id : `spec:${r.target.ref}`);
      const key = `${consumer}\0${dependency}`;
      const own = change !== undefined && r.source.kind === "unit" && r.source.change === change;
      const entry = grouped.get(key) ?? { consumer, dependency, resolved: r.resolved !== undefined, own, locations: [] };
      entry.locations.push({ path: r.path, line: r.line });
      grouped.set(key, entry);
    }

    for (const g of [...grouped.values()].sort((a, b) => (a.consumer < b.consumer ? -1 : a.consumer > b.consumer ? 1 : a.dependency < b.dependency ? -1 : 1))) {
      const base = { ...(change === undefined ? {} : { change }), consumer: g.consumer, dependency: g.dependency, principle: principles.has(g.dependency), locations: g.locations };
      if (change !== undefined && !g.own) inherited.add(relationships.length);
      if (!g.resolved) {
        relationships.push({ ...base, slice: g.dependency.startsWith("spec:") ? "spec" : "contract", status: "broken" });
        continue;
      }
      const record = own.get(g.consumer)?.get(g.dependency) ?? (change === undefined ? undefined : accepted.get(g.consumer)?.get(g.dependency));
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
        // A principle's change makes a consumer suspect only once a triage
        // names it, and it stays suspect until it is reviewed against the
        // triaged text or later, even if the principle changes again meanwhile.
        const t = triageFor(g.dependency);
        dependencyChanged = t !== undefined && (t.affected.includes(g.consumer) || t.outstanding.includes(g.consumer)) && record.fingerprint !== t.fingerprint;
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

    // One triage obligation per principle whose text moved past what its consumers were reviewed against:
    // in accepted architecture, and in each change whose view rewords the principle. A change that leaves
    // the principle as accepted has the accepted obligation, reported once.
    const byPrinciple = new Map<string, string[]>();
    for (const s of relationships.filter((r) => (r.change ?? "") === (change ?? "") && r.principle && r.record !== undefined && isSupportedNormalizer(r.record.normalizer))) {
      const current = fp.dependency(s.dependency, s.record!.normalizer)?.fingerprint;
      if (current !== undefined && current !== s.record!.fingerprint) byPrinciple.set(s.dependency, [...(byPrinciple.get(s.dependency) ?? []), s.consumer]);
    }
    for (const [principle, consumers] of [...byPrinciple].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const current = fp.dependency(principle, CURRENT_NORMALIZER)!.fingerprint;
      if (change !== undefined && acceptedFp.dependency(principle, CURRENT_NORMALIZER)?.fingerprint === current) continue;
      const record = triageFor(principle);
      if (record !== undefined && record.fingerprint === current) continue;
      // Consumers already named by an earlier triage stay suspect; the obligation is about the rest.
      triage.push({ ...(change === undefined ? {} : { change }), principle, fingerprint: current, consumers: [...new Set(consumers)].sort(), ...(record === undefined ? {} : { record }) });
    }
  }

  // Reviews that no longer match anything: the consumer or the dependency is gone.
  for (const change of [undefined, ...changes]) {
    const canonical = canonicalizer(project, change);
    const live = new Set(relationships.filter((r) => (r.change ?? "") === (change ?? "")).map((r) => `${r.consumer}\0${r.dependency}`));
    for (const record of (recordSet.reviews.get(change ?? "") ?? new Map<string, ReviewRecord>()).values()) {
      for (const dep of record.dependencies.keys()) {
        if (live.has(`${canonical.id(record.consumer)}\0${canonical.dependency(dep)}`)) continue;
        const path = reviewPath(record.consumer, change);
        diagnostics.push(
          diagnostic("orphaned-review", "advisory", `the review of '${record.consumer}' → '${dep}' matches no current governing relationship; remove it, or it will be ignored`, path, {
            ids: [record.consumer, dep],
          }),
        );
      }
    }
  }

  // Triage records that no longer apply: the principle is gone, or no longer a principle, in their view;
  // or, in a change, the change no longer rewords it (the accepted triage applies there instead).
  for (const [key, byPrinciple] of recordSet.triage) {
    const change = key === "" ? undefined : key;
    const view = project.views.get(change);
    const principles = principlesIn(project, view);
    for (const t of byPrinciple.values()) {
      const reason = !view.set.units.has(t.principle)
        ? "it is not declared"
        : !principles.has(t.principle)
          ? "it is not a principle"
          : change !== undefined && new Fingerprinter(project, view).dependency(t.principle, CURRENT_NORMALIZER)?.fingerprint === acceptedFp.dependency(t.principle, CURRENT_NORMALIZER)?.fingerprint
            ? "the change no longer rewords it"
            : undefined;
      if (reason === undefined) continue;
      diagnostics.push(
        diagnostic("orphaned-triage", "advisory", `${change === undefined ? "" : `in change '${change}': `}the triage of '${t.principle}' no longer applies: ${reason}; remove it`, triagePath(t.principle, change), {
          ids: [t.principle],
        }),
      );
    }
  }

  // Impact and cycles over each view's whole graph; then what a change's view
  // shows exactly as accepted architecture does is reported once, as accepted.
  const { indirect, cycles } = indirectImpact(relationships);
  for (const cycle of cycles) {
    diagnostics.push(diagnostic("dependency-cycle", "warning", `governing dependencies form a cycle: ${[...cycle, cycle[0]].join(" → ")}`, "openspec/architecture", { ids: cycle }));
  }
  const state = (r: RelationshipStatus): string =>
    JSON.stringify([r.status, r.consumerChanged, r.dependencyChanged, r.consumerFingerprint, r.dependencyFingerprint, r.currentConsumerFingerprint, r.currentDependencyFingerprint, r.record]);
  const acceptedState = new Map(relationships.filter((r) => r.change === undefined).map((r) => [`${r.consumer}\0${r.dependency}`, state(r)]));
  const shown = relationships.filter((r, i) => !inherited.has(i) || acceptedState.get(`${r.consumer}\0${r.dependency}`) !== state(r));
  const acceptedImpact = new Set(indirect.filter((x) => x.change === undefined).map((x) => x.path.join("\0")));
  return {
    relationships: shown,
    triage,
    indirect: indirect.filter((x) => x.change === undefined || !acceptedImpact.has(x.path.join("\0"))),
    cycles,
    records: recordSet,
    diagnostics,
  };
}

/** Canonical names in a view: IDs through ids.yaml renames, spec keys through requirement renames. */
export function canonicalizer(project: Project, change: string | undefined): { id(id: string): string; dependency(key: string): string } {
  const id = (x: string): string => {
    if (x.startsWith("file:")) return x;
    const r = resolveRename(project.architecture.registry, x);
    return r.kind === "renamed" ? r.id : x;
  };
  const view = specView(project.specs, change);
  return {
    id,
    dependency(key: string): string {
      if (!key.startsWith("spec:")) return id(key);
      const r = resolveSpecRef(view, key.slice(5));
      if (r.kind === "requirement" || r.kind === "renamed") return `spec:${r.requirement.capability}/${r.requirement.slug}`;
      if (r.kind === "capability") return `spec:${r.capability.path}`;
      return key;
    },
  };
}

/**
 * Consumers reached through unchanged contracts (spec: architecture-freshness,
 * indirect impact). When B's dependency on A is suspect because A changed, C
 * (which depends on B) is an indirect impact via B, unless C's own
 * relationship to B is suspect already. Each consumer is listed once, with
 * its shortest path: a breadth-first search, linear in the graph's size.
 * Cycles in the governing graph are found separately, once per view.
 */
export function indirectImpact(relationships: RelationshipStatus[]): { indirect: IndirectImpact[]; cycles: string[][] } {
  const indirect: IndirectImpact[] = [];
  const cycles = new Map<string, string[]>();
  for (const change of [...new Set(relationships.map((r) => r.change ?? ""))].sort()) {
    const inView = relationships.filter((r) => (r.change ?? "") === change);
    const consumersOf = new Map<string, string[]>();
    const statusOf = new Map<string, RelationshipStatus>();
    for (const r of inView) {
      consumersOf.set(r.dependency, [...(consumersOf.get(r.dependency) ?? []), r.consumer]);
      statusOf.set(`${r.consumer}\0${r.dependency}`, r);
    }
    const starts = inView.filter((r) => r.status === "suspect" && r.dependencyChanged === true);
    // Traversal and listing are tracked apart: a consumer that is itself a
    // starting point (suspect on another dependency) is still listed when
    // reached through a relationship of its own that is not suspect.
    const reached = new Map<string, string[]>();
    const listed = new Set<string>();
    for (const s of starts) if (!reached.has(s.consumer)) reached.set(s.consumer, [s.consumer, s.dependency]);
    const queue = [...reached.keys()];
    for (let i = 0; i < queue.length; i++) {
      const node = queue[i]!;
      const path = reached.get(node)!;
      for (const next of consumersOf.get(node) ?? []) {
        const p = [next, ...path];
        if (!listed.has(next) && !path.includes(next) && statusOf.get(`${next}\0${node}`)?.status !== "suspect") {
          listed.add(next);
          indirect.push({ ...(change === "" ? {} : { change }), consumer: next, path: p });
        }
        if (reached.has(next)) continue;
        reached.set(next, p);
        queue.push(next);
      }
    }
    // A cycle is reported once, whichever views it appears in.
    for (const cycle of findCycles(inView.map((r) => [r.consumer, r.dependency] as const))) if (!cycles.has(cycle.join(","))) cycles.set(cycle.join(","), cycle);
  }
  return { indirect: indirect.sort((a, b) => a.path.length - b.path.length || (a.consumer < b.consumer ? -1 : a.consumer > b.consumer ? 1 : 0)), cycles: [...cycles.values()] };
}

/**
 * Cycles in a dependency graph (edges consumer → dependency), each once,
 * rotated to start at its smallest node and listed in dependency direction.
 * A depth-first search: every back edge closes one cycle. Iterative, so a
 * long dependency chain cannot exhaust the call stack; linear in the graph.
 */
export function findCycles(edges: readonly (readonly [string, string])[]): string[][] {
  const out = new Map<string, string[]>();
  for (const [from, to] of edges) out.set(from, [...(out.get(from) ?? []), to]);
  const state = new Map<string, "open" | "done">();
  const cycles = new Map<string, string[]>();
  for (const root of [...out.keys()].sort()) {
    if (state.has(root)) continue;
    const stack: string[] = [root];
    const position = new Map<string, number>([[root, 0]]);
    const next = [0];
    state.set(root, "open");
    while (stack.length > 0) {
      const node = stack[stack.length - 1]!;
      const targets = out.get(node) ?? [];
      const i = next[next.length - 1]!;
      if (i === targets.length) {
        stack.pop();
        next.pop();
        position.delete(node);
        state.set(node, "done");
        continue;
      }
      next[next.length - 1] = i + 1;
      const target = targets[i]!;
      const s = state.get(target);
      if (s === "open") {
        const cycle = stack.slice(position.get(target)!);
        const min = [...cycle].sort()[0]!;
        const rotated = [...cycle.slice(cycle.indexOf(min)), ...cycle.slice(0, cycle.indexOf(min))];
        cycles.set(rotated.join(","), rotated);
      } else if (s === undefined) {
        state.set(target, "open");
        position.set(target, stack.length);
        stack.push(target);
        next.push(0);
      }
    }
  }
  return [...cycles.values()];
}
