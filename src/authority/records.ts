/**
 * Acceptance records (design D8; spec: architecture-acceptance, acceptance
 * records, editorial entries). One file per ID, latest acceptance only, plus
 * the editorial chain that leads from it to the current text.
 */
import { parse as parseYaml, stringify } from "yaml";
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { contentState, parseReviewer, RECORD_VERSION, reviewerOut, type Fail, type Reviewer } from "../freshness/records.js";
import type { FileSource } from "../integrations/git/file-source.js";

export type AcceptanceMethod = "terminal" | "imported-baseline";

export interface Acceptance {
  /** The governing fingerprint accepted. */
  fingerprint: string;
  normalizer: number;
  /** Where the decision is recorded: a bead, a document, a meeting. */
  decision: string;
  approver: string;
  method: AcceptanceMethod;
  at: string;
  /** HEAD when accepted; lets later commands show what the accepted text said. */
  commit?: string;
  provenance?: Record<string, string>;
}

export interface EditorialEntry {
  /** The fingerprint this entry rewords: the accepted one, or the previous entry's `to`. */
  from: string;
  to: string;
  reason: string;
  by: Reviewer;
  at: string;
  commit?: string;
  /** Set once the maintainer has seen the entry. */
  seen?: { by: string; at: string };
}

export interface AcceptanceRecord {
  id: string;
  accepted: Acceptance;
  editorial: EditorialEntry[];
}

export const ACCEPTANCE_DIR = "openspec/.arch/acceptance";
export const acceptancePath = (id: string): string => `${ACCEPTANCE_DIR}/${id}.yaml`;

export function serializeAcceptance(record: AcceptanceRecord): string {
  const a = record.accepted;
  const accepted: Record<string, unknown> = {
    fingerprint: a.fingerprint,
    normalizer: a.normalizer,
    decision: a.decision,
    approver: a.approver,
    method: a.method,
    at: a.at,
  };
  if (a.commit !== undefined) accepted["commit"] = a.commit;
  if (a.provenance !== undefined && Object.keys(a.provenance).length > 0) {
    accepted["provenance"] = Object.fromEntries(Object.keys(a.provenance).sort().map((k) => [k, a.provenance![k]]));
  }
  const out: Record<string, unknown> = { version: RECORD_VERSION, id: record.id, accepted };
  if (record.editorial.length > 0) {
    out["editorial"] = record.editorial.map((e) => {
      const entry: Record<string, unknown> = { from: e.from, to: e.to, reason: e.reason, by: reviewerOut(e.by), at: e.at };
      if (e.commit !== undefined) entry["commit"] = e.commit;
      if (e.seen !== undefined) entry["seen"] = { by: e.seen.by, at: e.seen.at };
      return entry;
    });
  }
  return stringify(out, { lineWidth: 0 });
}

const str = (v: unknown): v is string => typeof v === "string" && v !== "";

export function parseAcceptance(path: string, text: string): { record?: AcceptanceRecord; diagnostics: Diagnostic[] } {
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
  const a = v !== null && typeof v === "object" ? (v["accepted"] as Record<string, unknown> | null | undefined) : undefined;
  if (
    v === null ||
    typeof v !== "object" ||
    v["version"] !== RECORD_VERSION ||
    !str(v["id"]) ||
    a === null ||
    typeof a !== "object" ||
    !str(a["fingerprint"]) ||
    typeof a["normalizer"] !== "number" ||
    !str(a["decision"]) ||
    !str(a["approver"]) ||
    (a["method"] !== "terminal" && a["method"] !== "imported-baseline") ||
    !str(a["at"])
  ) {
    fail("an acceptance record needs version, id and accepted {fingerprint, normalizer, decision, approver, method (terminal or imported-baseline), at}");
    return { diagnostics };
  }
  const accepted: Acceptance = {
    fingerprint: a["fingerprint"],
    normalizer: a["normalizer"],
    decision: a["decision"],
    approver: a["approver"],
    method: a["method"],
    at: a["at"],
  };
  if (str(a["commit"])) accepted.commit = a["commit"];
  const provenance = a["provenance"];
  if (provenance !== undefined) {
    if (provenance === null || typeof provenance !== "object" || Array.isArray(provenance) || !Object.values(provenance).every(str)) {
      fail("'provenance' must map names to text");
      return { diagnostics };
    }
    accepted.provenance = provenance as Record<string, string>;
  }
  const editorial: EditorialEntry[] = [];
  const raw = v["editorial"];
  if (raw !== undefined && !Array.isArray(raw)) {
    fail("'editorial' must be a list");
    return { diagnostics };
  }
  for (const [i, item] of (raw ?? []).entries()) {
    const e = item as Record<string, unknown> | null;
    const by = e === null || typeof e !== "object" ? undefined : parseReviewer(e["by"], fail);
    if (e === null || typeof e !== "object" || !str(e["from"]) || !str(e["to"]) || typeof e["reason"] !== "string" || !str(e["at"]) || by === undefined) {
      fail(`editorial entry ${i + 1} needs from, to, reason, by and at`);
      return { diagnostics };
    }
    const entry: EditorialEntry = { from: e["from"], to: e["to"], reason: e["reason"], by, at: e["at"] };
    if (str(e["commit"])) entry.commit = e["commit"];
    const seen = e["seen"] as Record<string, unknown> | undefined;
    if (seen !== undefined) {
      if (seen === null || typeof seen !== "object" || !str(seen["by"]) || !str(seen["at"])) {
        fail(`editorial entry ${i + 1}: 'seen' needs by and at`);
        return { diagnostics };
      }
      entry.seen = { by: seen["by"], at: seen["at"] };
    }
    editorial.push(entry);
  }
  return { record: { id: v["id"], accepted, editorial }, diagnostics };
}

export interface AcceptanceSet {
  records: Map<string, AcceptanceRecord>;
  /** The state of each record file as read (see `fileState`). */
  states: Map<string, string>;
  diagnostics: Diagnostic[];
}

/** Every acceptance record in a snapshot. */
export function readAcceptance(source: FileSource): AcceptanceSet {
  const set: AcceptanceSet = { records: new Map(), states: new Map(), diagnostics: [] };
  const listed = source.list(ACCEPTANCE_DIR);
  for (const f of listed.failures) set.diagnostics.push(diagnostic("unreadable", "error", `could not list '${f.path}': ${f.message}`, f.path));
  for (const path of listed.files.filter((p) => p.endsWith(".yaml"))) {
    const r = source.read(path);
    if (r.kind === "error") set.diagnostics.push(diagnostic("unreadable", "error", `could not read '${path}': ${r.message}; its record was not checked`, path));
    if (r.kind !== "ok") continue;
    set.states.set(path, contentState(r.text));
    const parsed = parseAcceptance(path, r.text);
    set.diagnostics.push(...parsed.diagnostics);
    if (parsed.record === undefined) continue;
    if (acceptancePath(parsed.record.id) !== path) {
      set.diagnostics.push(diagnostic("misplaced-record", "error", `the acceptance record for '${parsed.record.id}' belongs at '${acceptancePath(parsed.record.id)}'`, path));
      continue;
    }
    set.records.set(parsed.record.id, parsed.record);
  }
  return set;
}

/** The fingerprints a record vouches for: the accepted one, and every one its editorial chain reaches from it. */
export function vouchedFingerprints(record: AcceptanceRecord): Set<string> {
  const reached = new Set([record.accepted.fingerprint]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of record.editorial) {
      if (reached.has(e.from) && !reached.has(e.to)) {
        reached.add(e.to);
        grew = true;
      }
    }
  }
  return reached;
}

/** The fingerprint the chain currently ends at: the last editorial entry's `to`, or the accepted one. */
export const chainEnd = (record: AcceptanceRecord): string => record.editorial.at(-1)?.to ?? record.accepted.fingerprint;
