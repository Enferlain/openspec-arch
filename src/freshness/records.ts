import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { lockProject, LOCK_WAIT_MS } from "../model/lock.js";
import { parse as parseYaml, stringify } from "yaml";
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import type { FileSource } from "../integrations/git/file-source.js";

/**
 * Review and triage records (design D8; spec: architecture-freshness,
 * per-relationship review records, deterministic record serialization).
 * Records hold the latest state only; history is in Git.
 */
export const RECORD_VERSION = 1;

export type Outcome = "revised" | "unchanged" | "deferred" | "escalated";
export const OUTCOMES: readonly Outcome[] = ["revised", "unchanged", "deferred", "escalated"];

export type SliceKind = "contract" | "spec";

export type Reviewer = { kind: "human"; name: string } | { kind: "agent"; harness: string; session?: string };

export interface DependencyReview {
  slice: SliceKind;
  /** The consumer's fingerprint when this relationship was reviewed. */
  consumerFingerprint: string;
  /** The dependency's fingerprint when this relationship was reviewed. */
  fingerprint: string;
  normalizer: number;
  outcome: Outcome;
  reason: string;
  reviewer: Reviewer;
  at: string;
  /** HEAD when the review was recorded; lets `review` show what the dependency said then. */
  commit?: string;
  /** For `deferred`: the bead that carries the remaining work. */
  obligation?: string;
}

export interface ReviewRecord {
  consumer: string;
  /** By dependency key: an architecture ID or `spec:<capability>[/<slug>]`. */
  dependencies: Map<string, DependencyReview>;
}

export interface TriageRecord {
  principle: string;
  /** The principle's governing fingerprint the triage was made against. */
  fingerprint: string;
  normalizer: number;
  /** Consumers judged affected; their relationships to the principle become suspect. */
  affected: string[];
  /**
   * Consumers an earlier triage named that were not reviewed since. They
   * stay affected: a later triage never clears an obligation, only a review does.
   */
  outstanding: string[];
  reason: string;
  reviewer: Reviewer;
  at: string;
  commit?: string;
}

/** Where records live: accepted architecture, or one change's proposed content. */
export const recordsDir = (change?: string): string => (change === undefined ? "openspec/.arch" : `openspec/changes/${change}/.arch`);

/** Consumer IDs are architecture IDs or `file:<path>` for enrolled instruction files. */
export function reviewPath(consumer: string, change?: string): string {
  const base = `${recordsDir(change)}/reviews`;
  return consumer.startsWith("file:") ? `${base}/files/${consumer.slice(5)}.yaml` : `${base}/${consumer}.yaml`;
}

/** Triage of a principle: in accepted architecture, or in one change's view of a principle it rewords. */
export const triagePath = (principle: string, change?: string): string => `${recordsDir(change)}/triage/${principle}.yaml`;

// ---------------------------------------------------------------------------
// Serialization: fixed key order, dependencies sorted, `version` first.

export function reviewerOut(r: Reviewer): Record<string, string> {
  if (r.kind === "human") return { kind: "human", name: r.name };
  return r.session === undefined ? { kind: "agent", harness: r.harness } : { kind: "agent", harness: r.harness, session: r.session };
}

export function serializeReview(record: ReviewRecord): string {
  const dependencies: Record<string, unknown> = {};
  for (const key of [...record.dependencies.keys()].sort()) {
    const d = record.dependencies.get(key)!;
    const entry: Record<string, unknown> = {
      slice: d.slice,
      "consumer-fingerprint": d.consumerFingerprint,
      fingerprint: d.fingerprint,
      normalizer: d.normalizer,
      outcome: d.outcome,
      reason: d.reason,
      reviewer: reviewerOut(d.reviewer),
      at: d.at,
    };
    if (d.commit !== undefined) entry["commit"] = d.commit;
    if (d.obligation !== undefined) entry["obligation"] = d.obligation;
    dependencies[key] = entry;
  }
  return stringify({ version: RECORD_VERSION, consumer: record.consumer, dependencies }, { lineWidth: 0 });
}

export function serializeTriage(record: TriageRecord): string {
  const out: Record<string, unknown> = {
    version: RECORD_VERSION,
    principle: record.principle,
    fingerprint: record.fingerprint,
    normalizer: record.normalizer,
    affected: [...new Set(record.affected)].sort(),
    ...(record.outstanding.length === 0 ? {} : { outstanding: [...new Set(record.outstanding)].sort() }),
    reason: record.reason,
    reviewer: reviewerOut(record.reviewer),
    at: record.at,
  };
  if (record.commit !== undefined) out["commit"] = record.commit;
  return stringify(out, { lineWidth: 0 });
}

// ---------------------------------------------------------------------------
// Parsing

export type Fail = (message: string) => void;

export function parseReviewer(value: unknown, fail: Fail): Reviewer | undefined {
  if (value === null || typeof value !== "object") return void fail("'reviewer' must be a mapping");
  const v = value as Record<string, unknown>;
  if (v["kind"] === "human" && typeof v["name"] === "string") return { kind: "human", name: v["name"] };
  if (v["kind"] === "agent" && typeof v["harness"] === "string") {
    return typeof v["session"] === "string" ? { kind: "agent", harness: v["harness"], session: v["session"] } : { kind: "agent", harness: v["harness"] };
  }
  return void fail("'reviewer' must be {kind: human, name} or {kind: agent, harness[, session]}");
}

const str = (v: unknown): v is string => typeof v === "string" && v !== "";

export function parseReview(path: string, text: string): { record?: ReviewRecord; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const fail: Fail = (m) => void diagnostics.push(diagnostic("malformed-record", "error", m, path));
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (error) {
    fail(`not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    return { diagnostics };
  }
  const top = data as Record<string, unknown> | null;
  if (top === null || typeof top !== "object" || top["version"] !== RECORD_VERSION || !str(top["consumer"])) {
    fail(`a review record needs 'version: ${RECORD_VERSION}' and 'consumer'`);
    return { diagnostics };
  }
  const deps = top["dependencies"];
  const record: ReviewRecord = { consumer: top["consumer"], dependencies: new Map() };
  if (deps !== undefined && deps !== null && (typeof deps !== "object" || Array.isArray(deps))) fail("'dependencies' must be a mapping");
  for (const [key, value] of Object.entries((deps ?? {}) as Record<string, unknown>)) {
    const v = value as Record<string, unknown> | null;
    const entryFail: Fail = (m) => fail(`dependency '${key}': ${m}`);
    if (v === null || typeof v !== "object") {
      entryFail("must be a mapping");
      continue;
    }
    const reviewer = parseReviewer(v["reviewer"], entryFail);
    if (
      (v["slice"] !== "contract" && v["slice"] !== "spec") ||
      !str(v["consumer-fingerprint"]) ||
      !str(v["fingerprint"]) ||
      typeof v["normalizer"] !== "number" ||
      !OUTCOMES.includes(v["outcome"] as Outcome) ||
      typeof v["reason"] !== "string" ||
      !str(v["at"]) ||
      reviewer === undefined
    ) {
      entryFail("needs slice, consumer-fingerprint, fingerprint, normalizer, outcome, reason, reviewer and at");
      continue;
    }
    const review: DependencyReview = {
      slice: v["slice"],
      consumerFingerprint: v["consumer-fingerprint"],
      fingerprint: v["fingerprint"],
      normalizer: v["normalizer"],
      outcome: v["outcome"] as Outcome,
      reason: v["reason"],
      reviewer,
      at: v["at"],
    };
    if (str(v["commit"])) review.commit = v["commit"];
    if (str(v["obligation"])) review.obligation = v["obligation"];
    if (review.outcome === "deferred" && review.obligation === undefined) {
      entryFail("a deferred review needs an 'obligation' bead; the entry is ignored");
      continue;
    }
    record.dependencies.set(key, review);
  }
  return { record, diagnostics };
}

export function parseTriage(path: string, text: string): { record?: TriageRecord; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const fail: Fail = (m) => void diagnostics.push(diagnostic("malformed-record", "error", m, path));
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (error) {
    fail(`not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    return { diagnostics };
  }
  const v = data as Record<string, unknown> | null;
  const reviewer = v === null || typeof v !== "object" ? undefined : parseReviewer(v["reviewer"], fail);
  if (
    v === null ||
    typeof v !== "object" ||
    v["version"] !== RECORD_VERSION ||
    !str(v["principle"]) ||
    !str(v["fingerprint"]) ||
    typeof v["normalizer"] !== "number" ||
    !Array.isArray(v["affected"]) ||
    !v["affected"].every(str) ||
    (v["outstanding"] !== undefined && (!Array.isArray(v["outstanding"]) || !v["outstanding"].every(str))) ||
    typeof v["reason"] !== "string" ||
    !str(v["at"]) ||
    reviewer === undefined
  ) {
    fail("a triage record needs version, principle, fingerprint, normalizer, affected, reason, reviewer and at");
    return { diagnostics };
  }
  const record: TriageRecord = {
    principle: v["principle"],
    fingerprint: v["fingerprint"],
    normalizer: v["normalizer"],
    affected: v["affected"] as string[],
    outstanding: (v["outstanding"] as string[] | undefined) ?? [],
    reason: v["reason"],
    reviewer,
    at: v["at"],
  };
  if (str(v["commit"])) record.commit = v["commit"];
  return { record, diagnostics };
}

// ---------------------------------------------------------------------------
// Reading from a snapshot

export interface RecordSet {
  /** By records directory key (`""` for accepted, else change name), then consumer. */
  reviews: Map<string, Map<string, ReviewRecord>>;
  /** Triage records the same way: by records directory key, then principle. */
  triage: Map<string, Map<string, TriageRecord>>;
  /**
   * The state (see `fileState`) of each record file as read: a write based on
   * what was read is refused if the file changed since.
   */
  states: Map<string, string>;
  diagnostics: Diagnostic[];
}

/** Read every review and triage record of the snapshot: accepted, and each named change's. */
export function readRecords(source: FileSource, changes: string[]): RecordSet {
  const set: RecordSet = { reviews: new Map(), triage: new Map(), states: new Map(), diagnostics: [] };
  const read = (path: string): string | undefined => {
    const r = source.read(path);
    if (r.kind === "ok") set.states.set(path, contentState(r.text));
    if (r.kind === "error") set.diagnostics.push(diagnostic("unreadable", "error", `could not read '${path}': ${r.message}; its records were not checked`, path));
    return r.kind === "ok" ? r.text : undefined;
  };
  for (const change of [undefined, ...changes]) {
    const dir = `${recordsDir(change)}/reviews`;
    const listed = source.list(dir);
    for (const f of listed.failures) set.diagnostics.push(diagnostic("unreadable", "error", `could not list '${f.path}': ${f.message}`, f.path));
    const records = new Map<string, ReviewRecord>();
    for (const path of listed.files.filter((p) => p.endsWith(".yaml"))) {
      const text = read(path);
      if (text === undefined) continue;
      const parsed = parseReview(path, text);
      set.diagnostics.push(...parsed.diagnostics);
      if (parsed.record === undefined) continue;
      if (reviewPath(parsed.record.consumer, change) !== path) {
        set.diagnostics.push(diagnostic("misplaced-record", "error", `the record for '${parsed.record.consumer}' belongs at '${reviewPath(parsed.record.consumer, change)}'`, path));
        continue;
      }
      records.set(parsed.record.consumer, parsed.record);
    }
    set.reviews.set(change ?? "", records);

    const triage = new Map<string, TriageRecord>();
    const triageListed = source.list(`${recordsDir(change)}/triage`);
    for (const f of triageListed.failures) set.diagnostics.push(diagnostic("unreadable", "error", `could not list '${f.path}': ${f.message}`, f.path));
    for (const path of triageListed.files.filter((p) => p.endsWith(".yaml"))) {
      const text = read(path);
      if (text === undefined) continue;
      const parsed = parseTriage(path, text);
      set.diagnostics.push(...parsed.diagnostics);
      if (parsed.record === undefined) continue;
      if (triagePath(parsed.record.principle, change) !== path) {
        set.diagnostics.push(diagnostic("misplaced-record", "error", `the triage of '${parsed.record.principle}' belongs at '${triagePath(parsed.record.principle, change)}'`, path));
        continue;
      }
      triage.set(parsed.record.principle, parsed.record);
    }
    set.triage.set(change ?? "", triage);
  }
  return set;
}

// ---------------------------------------------------------------------------
// Writing, with stale-write protection

export const contentState = (content: string | Buffer): string => createHash("sha256").update(content).digest("hex");

/** A hash of a file's current bytes, or `absent`. */
export function fileState(root: string, path: string): string {
  try {
    return contentState(readFileSync(join(root, path)));
  } catch {
    return "absent";
  }
}

/** The state a record file had when `records` were read. */
export const readState = (records: RecordSet, path: string): string => records.states.get(path) ?? "absent";

export type WriteResult = "written" | "stale" | { locked: string };

/**
 * Lock the project for a record write. Held across loading, checking and
 * writing, it makes recording one step: nothing another writer does (another
 * review, or a transaction such as `accept` or `mv`) can fall between what the
 * check read and what is written. It is the same lock transactions take.
 */
export function lockRecord(root: string, _path: string, waitMs = LOCK_WAIT_MS): { release(): void } | { locked: string } {
  return lockProject(root, waitMs);
}

/**
 * Write a record atomically, refusing if the file is no longer in the state
 * the caller based its content on. Takes the record's lock unless the caller
 * holds it already, so the check and the replacement happen as one step and a
 * concurrent review can never be overwritten by one built from older data.
 */
export function writeRecord(root: string, path: string, content: string, expectedState: string, options: { waitMs?: number; held?: boolean } = {}): WriteResult {
  const full = join(root, path);
  const lock = options.held === true ? { release: () => undefined } : lockRecord(root, path, options.waitMs);
  mkdirSync(dirname(full), { recursive: true });
  if ("locked" in lock) return lock;
  try {
    if (fileState(root, path) !== expectedState) return "stale";
    const temp = `${full}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, content);
      renameSync(temp, full);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
    return "written";
  } finally {
    lock.release();
  }
}
