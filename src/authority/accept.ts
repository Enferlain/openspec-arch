/**
 * Planning `accept` (design D6, D7; spec: architecture-acceptance). Nothing
 * here writes: a plan holds every write, is validated as the tree it would
 * produce, and is applied by the caller only after confirmation.
 */
import { linesOf, unitsOf, type ParsedDocument, type Unit } from "../documents/parse.js";
import { readArchitecture } from "../documents/index.js";
import { CURRENT_NORMALIZER, governingFingerprint, isSupportedNormalizer } from "../fingerprints/index.js";
import {
  canonicalizer,
  computeFreshness,
  Fingerprinter,
  readRecords,
  reviewPath,
  serializeReview,
  serializeTriage,
  triagePath,
  type DependencyReview,
  type ReviewRecord,
} from "../freshness/index.js";
import { lineDiff, outstandingFor } from "../freshness/review.js";
import type { FileSource } from "../integrations/git/file-source.js";
import { RevisionSource } from "../integrations/git/git-sources.js";
import { loadProject, type Project } from "../model/project.js";
import { resolveId } from "../references/index.js";
import { validateProject, type Finding } from "../validation/index.js";
import { computeAuthority, hasGoverning, type AuthorityReport } from "./index.js";
import { setArchBase } from "./overlay.js";
import { acceptancePath, serializeAcceptance, type AcceptanceRecord } from "./records.js";
import { PlannedSource, SnapshotSource, type PlannedWrite } from "./transaction.js";

export interface AcceptRequest {
  ids: string[];
  /** Promote this change's overlays; without it, accept accepted-tree text in place. */
  change?: string;
  decision: string;
  approver: string;
  /** HEAD, recorded so later commands can show what was accepted. */
  commit?: string;
  now?: Date;
  method?: "terminal" | "imported-baseline";
  provenance?: Record<string, string>;
}

export interface IdChange {
  id: string;
  kind: "added" | "changed" | "removed" | "unchanged";
  /** For `changed`: the governing diff against the accepted text, when that text is known. */
  diff?: string[];
  /** For `added`, and `changed` without a known previous text: the governing text. */
  text?: string;
}

export interface DocumentPlan {
  /** The overlay promoted; absent when accepting in place. */
  overlay?: string;
  target: string;
  ids: IdChange[];
}

export interface AcceptPlan {
  change?: string;
  documents: DocumentPlan[];
  /** Consumers of changed or removed IDs, which will need review. */
  consumers: { consumer: string; dependency: string }[];
  /** Review entries moved from the change into accepted records, and those dropped because they no longer match. */
  carried: string[];
  discarded: string[];
  /** Removed IDs still cited, allowed because ids.yaml records their removal or rename. */
  stillCited: string[];
  /** Principle triage: made in the change and carried over, made against other text and dropped, and opened by this acceptance. */
  triage: { carried: string[]; dropped: string[]; opened: { principle: string; consumers: string[] }[] };
  writes: PlannedWrite[];
  /** What each written file was when planned; `applyWrites` refuses if any changed since. */
  expected: Map<string, string>;
}

export type PlanResult = { kind: "planned"; plan: AcceptPlan } | { kind: "refused"; reasons: string[] } | { kind: "invalid"; plan: AcceptPlan; errors: Finding[] };

/** A unit's governing text, as review and acceptance show it. */
export function governingText(doc: ParsedDocument, unit: Unit): string {
  const parts = unit.governing.map((g) => linesOf(doc, g.range));
  if (unit.requires.length > 0) parts.push(`requires: ${[...unit.requires].sort().join(", ")}`);
  return parts.join("\n\n");
}

const docOf = (docs: ParsedDocument[], id: string): ParsedDocument | undefined => docs.find((d) => unitsOf(d).some((u) => u.id === id));

/** What the accepted text said at the commit it was accepted at, if that is still readable and matches the record. */
function acceptedText(project: Project, record: AcceptanceRecord, id: string): string | undefined {
  if (record.accepted.commit === undefined || !isSupportedNormalizer(record.accepted.normalizer)) return undefined;
  try {
    const snapshot = readArchitecture(new RevisionSource(project.root, record.accepted.commit));
    const doc = docOf(snapshot.accepted.documents, id);
    const unit = doc === undefined ? undefined : unitsOf(doc).find((u) => u.id === id);
    if (doc === undefined || unit === undefined) return undefined;
    return governingFingerprint(doc, unit, record.accepted.normalizer).value === record.accepted.fingerprint ? governingText(doc, unit) : undefined;
  } catch {
    return undefined;
  }
}

function newRecord(id: string, fingerprint: string, request: AcceptRequest, at: string): AcceptanceRecord {
  return {
    id,
    accepted: {
      fingerprint,
      normalizer: CURRENT_NORMALIZER,
      decision: request.decision,
      approver: request.approver,
      method: request.method ?? "terminal",
      at,
      ...(request.commit === undefined ? {} : { commit: request.commit }),
      ...(request.provenance === undefined ? {} : { provenance: request.provenance }),
    },
    editorial: [],
  };
}

/** Plan an acceptance against the working tree of `root`. */
export async function planAccept(root: string, request: AcceptRequest): Promise<PlanResult> {
  const snapshot = new SnapshotSource(root);
  const project = await loadProject(root, { source: snapshot, beads: false });
  const authority = computeAuthority(project);
  const at = (request.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const result = request.change === undefined ? planInPlace(project, authority, request, at) : planPromotion(project, authority, request, request.change, at);
  if ("reasons" in result) return { kind: "refused", reasons: result.reasons };
  const plan = result;

  // Carry the change's reviews over (spec: change-scoped reviews carried over).
  if (request.change !== undefined) {
    const interim = await loadProject(root, { source: new PlannedSource(project.source, plan.writes), beads: false });
    plan.writes.push(...carryReviews(project, interim, request.change, plan));
    plan.writes.push(...carryTriage(project, interim, request.change, plan));
  }

  // One write per file: a later one supersedes an earlier one.
  plan.writes = [...new Map(plan.writes.map((w) => [w.path, w])).values()];
  plan.expected = snapshot.expected(plan.writes);

  // Validate the tree the plan would produce: anything it breaks aborts the acceptance.
  const after = await loadProject(root, { source: new PlannedSource(project.source, plan.writes), beads: false });
  const label = { kind: "working-tree" as const };
  const before = new Set(validateProject(project, { snapshot: label }).findings.filter((f) => f.severity === "error").map((f) => f.id));
  const introduced = validateProject(after, { snapshot: label }).findings.filter((f) => f.severity === "error" && !before.has(f.id));
  // A citation of an ID whose removal ids.yaml records is reported by validate, but doesn't stop the acceptance.
  const removedIds = new Set(plan.documents.flatMap((d) => d.ids.filter((i) => i.kind === "removed").map((i) => i.id)));
  plan.stillCited = [...new Set(introduced.filter((f) => f.type === "removed-reference" && f.ids.every((id) => removedIds.has(id))).flatMap((f) => f.ids))].sort();
  const errors = introduced.filter((f) => !(f.type === "removed-reference" && f.ids.every((id) => removedIds.has(id))));
  // Principles this acceptance rewords whose consumers will need triage afterwards.
  const touched = new Set(plan.documents.flatMap((d) => d.ids.filter((i) => i.kind !== "unchanged").map((i) => i.id)));
  plan.triage.opened = computeFreshness(after)
    .triage.filter((t) => t.change === undefined && touched.has(t.principle))
    .map((t) => ({ principle: t.principle, consumers: t.consumers }));
  return errors.length > 0 ? { kind: "invalid", plan, errors } : { kind: "planned", plan };
}

function consumersOf(project: Project, ids: Set<string>): AcceptPlan["consumers"] {
  const out = new Map<string, { consumer: string; dependency: string }>();
  for (const r of project.references.relationshipsIn()) {
    if (r.resolved === undefined || !ids.has(r.resolved) || (r.kind !== "governing" && r.kind !== "requires" && r.kind !== "instruction")) continue;
    const consumer = r.source.kind === "unit" ? r.source.id : r.source.kind === "file" ? `file:${r.path}` : undefined;
    if (consumer === undefined || ids.has(consumer)) continue;
    out.set(`${consumer}\0${r.resolved}`, { consumer, dependency: r.resolved });
  }
  return [...out.values()].sort((a, b) => (a.consumer < b.consumer ? -1 : a.consumer > b.consumer ? 1 : a.dependency < b.dependency ? -1 : 1));
}

function planInPlace(project: Project, authority: AuthorityReport, request: AcceptRequest, at: string): AcceptPlan | { reasons: string[] } {
  const reasons: string[] = [];
  const byDoc = new Map<string, DocumentPlan>();
  const writes: PlannedWrite[] = [];
  for (const raw of request.ids) {
    const r = resolveId(project.architecture.accepted.units, project.architecture.registry, raw);
    const id = r.kind === "declared" ? r.unit.id : r.kind === "renamed" && r.unit !== undefined ? r.id : undefined;
    const u = id === undefined ? undefined : authority.units.get(id);
    // An accepted ID no longer declared: accepting its removal deletes its record.
    const gone = u === undefined ? authority.removed.find((r) => r.id === raw) : undefined;
    if (gone !== undefined) {
      const plan = byDoc.get("") ?? { target: "(removed from openspec/architecture/)", ids: [] };
      plan.ids.push({ id: gone.id, kind: "removed" });
      byDoc.set("", plan);
      writes.push({ path: acceptancePath(gone.id), content: null });
      continue;
    }
    if (u === undefined) {
      const proposed = [...project.architecture.overlays].filter(([, set]) => set.units.has(raw)).map(([c]) => c);
      reasons.push(proposed.length > 0 ? `'${raw}' is proposed in ${proposed.join(", ")}; accept it with --change` : `'${raw}' is not declared in accepted architecture`);
      continue;
    }
    if (u.authority.kind === "none") {
      reasons.push(`'${u.id}' has no governing text, so there is nothing to accept`);
      continue;
    }
    if (u.authority.kind === "accepted") {
      reasons.push(`'${u.id}' is already accepted (decision '${u.authority.record.accepted.decision}')`);
      continue;
    }
    const plan = byDoc.get(u.doc.path) ?? { target: u.doc.path, ids: [] };
    const text = governingText(u.doc, u.unit);
    const record = u.authority.kind === "unaccepted" ? u.authority.record : u.authority.record;
    const previous = record === undefined ? undefined : acceptedText(project, record, u.id);
    plan.ids.push(previous === undefined ? { id: u.id, kind: record === undefined ? "added" : "changed", text } : { id: u.id, kind: "changed", diff: lineDiff(previous, text) });
    byDoc.set(u.doc.path, plan);
    if (record !== undefined && record.id !== u.id) writes.push({ path: acceptancePath(record.id), content: null });
    // Accepting the removal of all governing text leaves nothing to record.
    if (!hasGoverning(u.unit)) writes.push({ path: acceptancePath(u.id), content: null });
    else writes.push({ path: acceptancePath(u.id), content: serializeAcceptance(newRecord(u.id, governingFingerprint(u.doc, u.unit).value, request, at)) });
  }
  if (reasons.length > 0) return { reasons };
  const changed = new Set([...byDoc.values()].flatMap((d) => d.ids.map((i) => i.id)));
  return { documents: [...byDoc.values()], consumers: consumersOf(project, changed), carried: [], discarded: [], stillCited: [], triage: { carried: [], dropped: [], opened: [] }, writes, expected: new Map() };
}

function planPromotion(project: Project, authority: AuthorityReport, request: AcceptRequest, change: string, at: string): AcceptPlan | { reasons: string[] } {
  const overlays = project.architecture.overlays.get(change)?.documents ?? [];
  if (overlays.length === 0) return { reasons: [`change '${change}' has no architecture overlays`] };
  const acceptedByRel = new Map(project.architecture.accepted.documents.map((d) => [d.relPath, d]));
  const reasons: string[] = [];
  // Each ID selects the overlay document declaring it, or the one replacing the accepted document that declares it.
  const selected = new Map<string, ParsedDocument>();
  for (const id of request.ids) {
    const doc =
      overlays.find((d) => unitsOf(d).some((u) => u.id === id)) ??
      overlays.find((d) => {
        const replaced = acceptedByRel.get(d.relPath);
        return replaced !== undefined && unitsOf(replaced).some((u) => u.id === id);
      });
    if (doc === undefined) reasons.push(`no overlay in change '${change}' declares or replaces '${id}'`);
    else selected.set(doc.path, doc);
  }
  for (const doc of selected.values()) {
    const status = authority.overlays.find((o) => o.path === doc.path)!;
    if (status.base === "stale") reasons.push(`the overlay '${doc.path}' needs a rebase: the accepted text it replaces changed since it was written`);
    if (status.base === "missing") reasons.push(`the overlay '${doc.path}' records no 'arch-base', so edits made to '${status.acceptedPath}' since can't be ruled out; rebase it`);
  }
  if (reasons.length > 0) return { reasons };

  const promoted = [...selected.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  const promotedIds = new Set(promoted.flatMap((d) => unitsOf(d).map((u) => u.id)));
  const writes: PlannedWrite[] = [];
  const documents: DocumentPlan[] = [];
  const acceptedUnits = project.architecture.accepted.units;
  for (const doc of promoted) {
    const target = `openspec/architecture/${doc.relPath}`;
    const ids: IdChange[] = [];
    for (const unit of unitsOf(doc)) {
      const before = authority.units.get(unit.id);
      const text = governingText(doc, unit);
      const fingerprint = hasGoverning(unit) ? governingFingerprint(doc, unit).value : undefined;
      if (!acceptedUnits.has(unit.id) || before === undefined) {
        ids.push({ id: unit.id, kind: "added", ...(fingerprint === undefined ? {} : { text }) });
      } else {
        const same = before.authority.kind === "accepted" && fingerprint !== undefined && before.fingerprint === fingerprint && before.authority.record.accepted.normalizer === CURRENT_NORMALIZER;
        const neither = before.authority.kind === "none" && fingerprint === undefined;
        ids.push(same || neither ? { id: unit.id, kind: "unchanged" } : { id: unit.id, kind: "changed", diff: lineDiff(governingText(before.doc, before.unit), text) });
      }
      const existing = before?.authority.kind === "accepted" || before?.authority.kind === "unaccepted" || before?.authority.kind === "unverifiable" ? before.authority.record : undefined;
      const entry = ids.at(-1)!;
      if (fingerprint === undefined) {
        if (existing !== undefined) writes.push({ path: acceptancePath(existing.id), content: null });
      } else if (entry.kind !== "unchanged") {
        if (existing !== undefined && existing.id !== unit.id) writes.push({ path: acceptancePath(existing.id), content: null });
        writes.push({ path: acceptancePath(unit.id), content: serializeAcceptance(newRecord(unit.id, fingerprint, { ...request, provenance: { change, ...request.provenance } }, at)) });
      }
    }
    // IDs the replaced document declared that no promoted overlay declares are removed.
    const replaced = acceptedByRel.get(doc.relPath);
    for (const unit of replaced === undefined ? [] : unitsOf(replaced)) {
      if (promotedIds.has(unit.id)) continue;
      ids.push({ id: unit.id, kind: "removed" });
      const record = authority.units.get(unit.id);
      const existing = record !== undefined && "record" in record.authority ? record.authority.record : undefined;
      if (existing !== undefined) writes.push({ path: acceptancePath(existing.id), content: null });
      writes.push({ path: reviewPath(unit.id), content: null });
    }
    writes.push({ path: target, content: setArchBase(doc.source, undefined) });
    writes.push({ path: doc.path, content: null });
    documents.push({ overlay: doc.path, target, ids });
  }
  // Records of removed IDs that do not exist are no-ops; drop them so the journal only holds real files.
  const existing = new Set([...project.source.list("openspec/.arch").files]);
  const filtered = writes.filter((w) => w.content !== null || existing.has(w.path) || !w.path.startsWith("openspec/.arch/"));
  const touched = new Set(documents.flatMap((d) => d.ids.filter((i) => i.kind === "changed" || i.kind === "removed").map((i) => i.id)));
  return { change, documents, consumers: consumersOf(project, touched), carried: [], discarded: [], stillCited: [], triage: { carried: [], dropped: [], opened: [] }, writes: filtered, expected: new Map() };
}

/**
 * Review entries recorded in the change that concern promoted IDs (as
 * consumer or dependency) move to accepted records where both fingerprints
 * match the promoted result, and are dropped otherwise. Spec dependencies
 * are compared as the change's deltas leave them, which is what the main
 * specs will say once the change is synchronized.
 */
function carryReviews(project: Project, after: Project, change: string, plan: AcceptPlan): PlannedWrite[] {
  const concerned = new Set(plan.documents.flatMap((d) => d.ids.map((i) => i.id)));
  const accepted = new Fingerprinter(after, after.views.get());
  const proposed = new Fingerprinter(after, after.views.get(change));
  const result = promoteReviews(project.source, after, change, { concerned, consumers: accepted, dependencies: (dep) => (dep.startsWith("spec:") ? proposed : accepted) });
  plan.carried.push(...result.carried);
  plan.discarded.push(...result.discarded);
  return result.writes;
}

/**
 * A triage made in the change of a principle being promoted moves to the
 * accepted triage when it was made against the promoted text; otherwise it is
 * dropped, and accepting opens the usual triage. Consumers still owing a
 * review under the accepted triage stay owed: a triage never clears another's
 * obligation.
 */
function carryTriage(project: Project, after: Project, change: string, plan: AcceptPlan): PlannedWrite[] {
  const records = readRecords(project.source, [change]).triage.get(change);
  if (records === undefined || records.size === 0) return [];
  const concerned = new Set(plan.documents.flatMap((d) => d.ids.map((i) => i.id)));
  const accepted = new Fingerprinter(after, after.views.get());
  const before = computeFreshness(project);
  const writes: PlannedWrite[] = [];
  for (const t of [...records.values()].sort((a, b) => (a.principle < b.principle ? -1 : 1))) {
    if (!concerned.has(t.principle)) continue;
    writes.push({ path: triagePath(t.principle, change), content: null });
    if (!isSupportedNormalizer(t.normalizer) || accepted.dependency(t.principle, t.normalizer)?.fingerprint !== t.fingerprint) {
      plan.triage.dropped.push(t.principle);
      continue;
    }
    const outstanding = [...new Set([...t.outstanding, ...outstandingFor(before, t.principle)])].filter((c) => !t.affected.includes(c)).sort();
    writes.push({ path: triagePath(t.principle), content: serializeTriage({ ...t, outstanding }) });
    plan.triage.carried.push(t.principle);
  }
  return writes;
}

export interface Promotion {
  writes: PlannedWrite[];
  carried: string[];
  discarded: string[];
}

/**
 * Move a change's review entries into accepted records where both
 * fingerprints still match: shared by `accept` (for the promoted IDs) and
 * the archive check (for everything, against the synchronized specs). An
 * entry that is considered but doesn't match is dropped; one not considered
 * stays in the change. `project` supplies the canonical names.
 */
export function promoteReviews(
  source: FileSource,
  project: Project,
  change: string,
  options: { concerned?: Set<string>; consumers: Fingerprinter; dependencies: (dependency: string) => Fingerprinter },
): Promotion {
  const records = readRecords(source, [change]);
  const fromChange = records.reviews.get(change) ?? new Map<string, ReviewRecord>();
  const result: Promotion = { writes: [], carried: [], discarded: [] };
  if (fromChange.size === 0) return result;
  const canonical = canonicalizer(project, undefined);
  // Accepted records by current consumer ID; one kept under a renamed ID moves to the current one when written.
  const acceptedRecords = new Map<string, ReviewRecord>();
  const formerPaths = new Map<string, string[]>();
  for (const r of records.reviews.get("")?.values() ?? []) {
    const consumer = canonical.id(r.consumer);
    const merged = acceptedRecords.get(consumer) ?? { consumer, dependencies: new Map<string, DependencyReview>() };
    for (const [dep, entry] of r.dependencies) if (r.consumer === consumer || !merged.dependencies.has(dep)) merged.dependencies.set(dep, entry);
    acceptedRecords.set(consumer, merged);
    if (r.consumer !== consumer) formerPaths.set(consumer, [...(formerPaths.get(consumer) ?? []), reviewPath(r.consumer)]);
  }
  for (const record of [...fromChange.values()].sort((a, b) => (a.consumer < b.consumer ? -1 : 1))) {
    const remaining: ReviewRecord = { consumer: record.consumer, dependencies: new Map() };
    for (const [dep, entry] of record.dependencies) {
      const consumer = canonical.id(record.consumer);
      const dependency = canonical.dependency(dep);
      if (options.concerned !== undefined && !options.concerned.has(consumer) && !options.concerned.has(dependency)) {
        remaining.dependencies.set(dep, entry);
        continue;
      }
      const label = `${consumer} → ${dependency}`;
      if (matches(entry, () => options.consumers.consumer(consumer, entry.normalizer), () => options.dependencies(dependency).dependency(dependency, entry.normalizer)?.fingerprint)) {
        const target = acceptedRecords.get(consumer) ?? { consumer, dependencies: new Map<string, DependencyReview>() };
        target.dependencies.set(dependency, entry);
        acceptedRecords.set(consumer, target);
        result.writes.push({ path: reviewPath(consumer), content: serializeReview(target) });
        for (const former of formerPaths.get(consumer) ?? []) result.writes.push({ path: former, content: null });
        result.carried.push(label);
      } else {
        result.discarded.push(label);
      }
    }
    if (remaining.dependencies.size !== record.dependencies.size) {
      result.writes.push({ path: reviewPath(record.consumer, change), content: remaining.dependencies.size === 0 ? null : serializeReview(remaining) });
    }
  }
  // Later writes of one accepted record supersede earlier ones.
  result.writes = [...new Map(result.writes.map((w) => [w.path, w])).values()];
  return result;
}

/** Both fingerprints match, computed only once the entry's normalizer is known to be runnable. */
const matches = (entry: DependencyReview, consumer: () => string | undefined, dependency: () => string | undefined): boolean =>
  isSupportedNormalizer(entry.normalizer) && consumer() === entry.consumerFingerprint && dependency() === entry.fingerprint;
