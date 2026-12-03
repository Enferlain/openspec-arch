import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readArchitecture } from "../documents/index.js";
import { linesOf, unitsOf } from "../documents/parse.js";
import { CURRENT_NORMALIZER, governingFingerprint, requirementFingerprint } from "../fingerprints/index.js";
import { RevisionSource } from "../integrations/git/git-sources.js";
import { readSpecs } from "../integrations/openspec/specs.js";
import type { Project } from "../model/project.js";
import { resolveSpecRef, specView } from "../references/index.js";
import { readAcceptance, type AcceptanceRecord, type EditorialEntry } from "../authority/records.js";
import { canonicalizer, computeFreshness, type FreshnessReport, type RelationshipStatus, type TriageObligation } from "./index.js";
import {
  fileState,
  readState,
  reviewPath,
  serializeReview,
  serializeTriage,
  triagePath,
  writeRecord,
  type WriteResult,
  type DependencyReview,
  type Outcome,
  type ReviewRecord,
  type Reviewer,
} from "./records.js";

/** The text a dependency's fingerprint covers, in a view. */
export function dependencyText(project: Project, change: string | undefined, key: string): string | undefined {
  if (key.startsWith("spec:")) {
    const r = resolveSpecRef(specView(project.specs, change), key.slice(5));
    if (r.kind === "requirement" || r.kind === "renamed") return r.requirement.block;
    if (r.kind === "capability") return [...r.capability.requirements.values()].map((q) => q.block).join("\n\n");
    return undefined;
  }
  const view = project.views.get(change);
  const unit = view.set.units.get(key);
  const doc = unit === undefined ? undefined : view.set.documents.find((d) => d.path === unit.path);
  if (unit === undefined || doc === undefined) return undefined;
  const parts = unit.governing.map((g) => linesOf(doc, g.range));
  if (unit.requires.length > 0) parts.push(`requires: ${[...unit.requires].sort().join(", ")}`);
  return parts.join("\n\n");
}

/**
 * What the dependency said when the review was recorded: read at the
 * recorded commit, and shown only if its fingerprint there matches the
 * record. Otherwise the review happened on uncommitted text and the old text
 * is not available; it is never guessed.
 */
export function previousText(project: Project, status: RelationshipStatus): string | undefined {
  const record = status.record;
  if (record?.commit === undefined) return undefined;
  try {
    const source = new RevisionSource(project.root, record.commit);
    if (status.dependency.startsWith("spec:")) {
      const r = resolveSpecRef(specView(readSpecs(source)), status.dependency.slice(5));
      if ((r.kind === "requirement" || r.kind === "renamed") && requirementFingerprint(r.requirement, record.normalizer).value === record.fingerprint) {
        return r.requirement.block;
      }
      return undefined;
    }
    const snapshot = readArchitecture(source);
    for (const doc of snapshot.accepted.documents) {
      const unit = unitsOf(doc).find((u) => u.id === status.dependency);
      if (unit === undefined) continue;
      if (governingFingerprint(doc, unit, record.normalizer).value !== record.fingerprint) return undefined;
      const parts = unit.governing.map((g) => linesOf(doc, g.range));
      if (unit.requires.length > 0) parts.push(`requires: ${[...unit.requires].sort().join(", ")}`);
      return parts.join("\n\n");
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** A line diff: `  ` unchanged, `- ` removed, `+ ` added. */
export function lineDiff(before: string, after: string): string[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push(`- ${a[i++]}`);
    else out.push(`+ ${b[j++]}`);
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out;
}

/** Who is recording: set explicitly, a person at a terminal, or an agent harness. */
export function detectReviewer(env: NodeJS.ProcessEnv, root: string, interactive: boolean): Reviewer {
  const explicit = env["OPENSPEC_ARCH_REVIEWER"];
  if (explicit !== undefined && explicit !== "") {
    const [kind, ...rest] = explicit.split(":");
    const name = rest.join(":");
    if (kind === "human" && name !== "") return { kind: "human", name };
    if (kind === "agent" && name !== "") return { kind: "agent", harness: name };
  }
  if (env["CLAUDECODE"] === "1" || env["CLAUDE_CODE_ENTRYPOINT"] !== undefined) return { kind: "agent", harness: "claude-code" };
  if (env["CODEX_SANDBOX"] !== undefined || env["CODEX_HOME"] !== undefined) return { kind: "agent", harness: "codex" };
  if (interactive) {
    try {
      const name = execFileSync("git", ["config", "user.name"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (name !== "") return { kind: "human", name };
    } catch {
      // Fall through.
    }
    return { kind: "human", name: env["USER"] ?? "unknown" };
  }
  return { kind: "agent", harness: "unknown" };
}

export function headCommit(root: string): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * A token for the state a review was presented in: the record file, and for
 * every relationship shown its status and every fingerprint involved, both
 * those compared and those a recording would write. Any change between
 * presenting and recording changes the token.
 */
function stateToken(project: Project, recordPath: string, shown: RelationshipStatus[]): string {
  const parts = [
    fileState(project.root, recordPath),
    ...shown
      .map((s) => [s.dependency, s.status, s.consumerFingerprint, s.dependencyFingerprint, s.currentConsumerFingerprint, s.currentDependencyFingerprint].map((x) => x ?? "-").join("|"))
      .sort(),
  ];
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}

const OPEN: ReadonlySet<string> = new Set(["suspect", "unreviewed", "deferred", "escalated", "unverifiable"]);

export interface ReviewPresentation {
  consumer: string;
  change?: string;
  recordPath: string;
  items: (RelationshipStatus & { previous?: string; current?: string; diff?: string[]; beads: string[]; editorial?: EditorialEntry[] })[];
  /** Pass to `--expect` when recording, so a change in between is caught. */
  token: string;
}

/**
 * Editorial entries that reworded a dependency since it was reviewed: the
 * chain from the reviewed fingerprint on, or without a review, the entries
 * leading to the current text.
 */
function editorialSince(records: Map<string, AcceptanceRecord>, project: Project, r: RelationshipStatus): EditorialEntry[] {
  if (r.dependency.startsWith("spec:")) return [];
  const record = [...records.values()].find((x) => canonicalizer(project, undefined).id(x.id) === r.dependency);
  if (record === undefined || record.editorial.length === 0) return [];
  const out: EditorialEntry[] = [];
  let at = r.record?.fingerprint;
  for (let next = record.editorial.find((e) => e.from === at); next !== undefined && !out.includes(next); next = record.editorial.find((e) => e.from === at)) {
    out.push(next);
    at = next.to;
  }
  if (out.length > 0 || r.record !== undefined) return out;
  const last = record.editorial.at(-1)!;
  return last.to === r.currentDependencyFingerprint ? [last] : [];
}

export function presentReview(project: Project, report: FreshnessReport, consumer: string, change?: string): ReviewPresentation {
  const acceptance = readAcceptance(project.source).records;
  const items = report.relationships
    .filter((r) => r.consumer === consumer && (r.change ?? "") === (change ?? ""))
    .map((r) => {
      const current = dependencyText(project, change, r.dependency);
      const previous = r.status === "suspect" && r.dependencyChanged === true ? previousText(project, r) : undefined;
      const editorial = r.status === "suspect" && r.dependencyChanged === true ? editorialSince(acceptance, project, r) : [];
      const beads = [
        ...new Set(
          [...(project.references.byTarget.get(consumer) ?? []), ...(project.references.byTarget.get(r.dependency) ?? [])].flatMap((x) =>
            x.source.kind === "bead" ? [x.source.id] : [],
          ),
        ),
      ].sort();
      return {
        ...r,
        ...(current === undefined ? {} : { current }),
        ...(previous === undefined ? {} : { previous }),
        ...(previous !== undefined && current !== undefined ? { diff: lineDiff(previous, current) } : {}),
        ...(editorial.length === 0 ? {} : { editorial }),
        beads,
      };
    });
  const recordPath = reviewPath(consumer, change);
  return { consumer, ...(change === undefined ? {} : { change }), recordPath, items, token: stateToken(project, recordPath, items) };
}

export interface RecordRequest {
  consumer: string;
  change?: string;
  /** Dependencies to record; all open ones (suspect, unreviewed, deferred, escalated) when empty. */
  dependencies: string[];
  outcome: Outcome;
  reason: string;
  obligation?: string;
  reviewer: Reviewer;
  expect: string;
  now?: Date;
  /** The caller holds the record's lock (see `lockRecord`), taken before the project was loaded. */
  lockHeld?: boolean;
}

export type RecordResult = { kind: "recorded"; path: string; dependencies: string[] } | { kind: "stale" } | { kind: "refused"; reason: string };

/**
 * Record a review. The state is recomputed from the current files and
 * compared with the token the review was presented with; anything that
 * changed in between (a fingerprint, the record file) refuses the write
 * (spec: architecture-freshness, stale-write protection).
 */
export function recordReview(project: Project, request: RecordRequest): RecordResult {
  if (request.outcome === "deferred" && (request.obligation === undefined || request.obligation === "")) return { kind: "refused", reason: "a deferred review needs --obligation <bead>" };
  if (request.outcome !== "deferred" && request.obligation !== undefined) return { kind: "refused", reason: "--obligation goes only with --outcome deferred" };
  const path = reviewPath(request.consumer, request.change);
  const report = computeFreshness(project);
  // The record file as it was read for this report: the write is refused if it changed since.
  const state = readState(report.records, path);
  const presented = presentReview(project, report, request.consumer, request.change);
  if (presented.items.length === 0) return { kind: "refused", reason: `'${request.consumer}' has no governing dependencies${request.change === undefined ? "" : ` in change '${request.change}'`}` };
  if (presented.token !== request.expect) return { kind: "stale" };

  const chosen =
    request.dependencies.length === 0 ? presented.items.filter((i) => OPEN.has(i.status)) : presented.items.filter((i) => request.dependencies.includes(i.dependency));
  const unknown = request.dependencies.filter((d) => !presented.items.some((i) => i.dependency === d));
  if (unknown.length > 0) return { kind: "refused", reason: `not a governing dependency of '${request.consumer}': ${unknown.join(", ")}` };
  if (chosen.length === 0) return { kind: "refused", reason: "nothing to record: every dependency is current" };
  const unusable = chosen.filter((i) => i.status === "broken" || i.currentConsumerFingerprint === undefined || i.currentDependencyFingerprint === undefined);
  if (unusable.length > 0) return { kind: "refused", reason: `cannot record reviews of unresolved or unverifiable dependencies: ${unusable.map((i) => i.dependency).join(", ")}` };

  // Start from this consumer's existing record, including one still kept
  // under an ID since renamed; entries for renamed dependencies are replaced.
  const canonical = canonicalizer(project, request.change);
  const existing = [...(report.records.reviews.get(request.change ?? "")?.values() ?? [])].filter((r) => canonical.id(r.consumer) === request.consumer);
  const record: ReviewRecord = { consumer: request.consumer, dependencies: new Map() };
  const exactLast = (r: ReviewRecord): number => (r.consumer === request.consumer ? 1 : 0);
  for (const r of existing.sort((a, b) => exactLast(a) - exactLast(b))) for (const [k, v] of r.dependencies) record.dependencies.set(k, v);
  for (const k of [...record.dependencies.keys()]) {
    if (chosen.some((c) => c.dependency === canonical.dependency(k)) && !chosen.some((c) => c.dependency === k)) record.dependencies.delete(k);
  }
  const at = (request.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const commit = headCommit(project.root);
  for (const item of chosen) {
    // A review is always recorded under the current normalizer.
    const entry: DependencyReview = {
      slice: item.slice,
      consumerFingerprint: item.currentConsumerFingerprint!,
      fingerprint: item.currentDependencyFingerprint!,
      normalizer: CURRENT_NORMALIZER,
      outcome: request.outcome,
      reason: request.reason,
      reviewer: request.reviewer,
      at,
    };
    if (commit !== undefined) entry.commit = commit;
    if (request.outcome === "deferred") entry.obligation = request.obligation!;
    record.dependencies.set(item.dependency, entry);
  }
  const written = writeRecord(project.root, path, serializeReview(record), state, { held: request.lockHeld === true });
  return written === "written" ? { kind: "recorded", path, dependencies: chosen.map((c) => c.dependency) } : notWritten(written);
}

function notWritten(result: Exclude<WriteResult, "written">): RecordResult {
  if (result === "stale") return { kind: "stale" };
  return { kind: "refused", reason: `another write holds '${result.locked}'; try again, or remove the file if no openspec-arch is running` };
}

/**
 * Consumers an earlier triage of the principle named that have not been
 * reviewed since: still suspect, and carried into the next triage record.
 */
export function outstandingFor(report: FreshnessReport, principle: string, change?: string): string[] {
  return [
    ...new Set(
      report.relationships.filter((r) => (r.change ?? "") === (change ?? "") && r.dependency === principle && r.status === "suspect" && r.dependencyChanged === true).map((r) => r.consumer),
    ),
  ].sort();
}

export interface TriagePresentation {
  obligation?: TriageObligation;
  principle: string;
  /** The change whose view is triaged; absent for accepted architecture. */
  change?: string;
  /** Changes with an open triage of the principle, when this view has none. */
  elsewhere: string[];
  consumers: string[];
  /** Consumers named by an earlier triage and not reviewed since; they stay affected whatever this triage says. */
  outstanding: string[];
  current?: string;
  token: string;
}

export function presentTriage(project: Project, report: FreshnessReport, principle: string, change?: string): TriagePresentation {
  const inView = (r: { change?: string }): boolean => (r.change ?? "") === (change ?? "");
  const obligation = report.triage.find((t) => t.principle === principle && inView(t));
  const elsewhere = obligation === undefined ? report.triage.filter((t) => t.principle === principle && !inView(t)).map((t) => t.change ?? "") : [];
  const consumers = [...new Set(report.relationships.filter((r) => inView(r) && r.dependency === principle).map((r) => r.consumer))].sort();
  const current = dependencyText(project, change, principle);
  const fp = obligation?.fingerprint ?? "-";
  const outstanding = outstandingFor(report, principle, change);
  // The token covers what recording would write: the record file, the fingerprint, the consumers, and those carried as still owed.
  const token = createHash("sha256").update([fileState(project.root, triagePath(principle, change)), fp, ...consumers, "outstanding", ...outstanding].join("\n")).digest("hex").slice(0, 16);
  return {
    ...(obligation === undefined ? {} : { obligation }),
    principle,
    ...(change === undefined ? {} : { change }),
    elsewhere,
    consumers,
    outstanding,
    ...(current === undefined ? {} : { current }),
    token,
  };
}

/** Why there is nothing to triage, pointing to the view that has something when there is one. */
export function noObligation(principle: string, change: string | undefined, elsewhere: string[]): string {
  const where = change === undefined ? "" : ` in change '${change}'`;
  if (elsewhere.length === 0) return `'${principle}' has no open triage obligation${where}`;
  const views = elsewhere.map((c) => (c === "" ? "accepted architecture (without --change)" : `change '${c}' (--change ${c})`));
  return `'${principle}' has no open triage obligation${where}; it has one in ${views.join(" and ")}`;
}

export function recordTriage(
  project: Project,
  request: { principle: string; change?: string; affected: string[]; reason: string; reviewer: Reviewer; expect: string; now?: Date; lockHeld?: boolean },
): RecordResult {
  const path = triagePath(request.principle, request.change);
  const report = computeFreshness(project);
  const state = readState(report.records, path);
  const presented = presentTriage(project, report, request.principle, request.change);
  if (presented.obligation === undefined) return { kind: "refused", reason: noObligation(request.principle, request.change, presented.elsewhere) };
  if (presented.token !== request.expect) return { kind: "stale" };
  const unknown = request.affected.filter((a) => !presented.consumers.includes(a));
  if (unknown.length > 0) return { kind: "refused", reason: `not consumers of '${request.principle}': ${unknown.join(", ")}` };
  const commit = headCommit(project.root);
  const content = serializeTriage({
    principle: request.principle,
    fingerprint: presented.obligation.fingerprint,
    normalizer: CURRENT_NORMALIZER,
    affected: request.affected,
    // An obligation an earlier triage created is cleared only by reviewing it.
    outstanding: presented.outstanding.filter((c) => !request.affected.includes(c)),
    reason: request.reason,
    reviewer: request.reviewer,
    at: (request.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    ...(commit === undefined ? {} : { commit }),
  });
  const written = writeRecord(project.root, path, content, state, { held: request.lockHeld === true });
  return written === "written" ? { kind: "recorded", path, dependencies: request.affected } : notWritten(written);
}
