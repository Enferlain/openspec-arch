/**
 * Findings agents report back from review packages, recorded as proposals
 * (spec: architecture-maintenance, semantic review packages). A reported
 * finding is a file under `openspec/.arch/findings/`; it never touches an
 * architecture document, an acceptance record or a review record, so it
 * changes no section's authority and blocks no work. `maintain --apply`
 * turns it into a bead by the finding-handling table.
 */
import { createHash } from "node:crypto";
import { parse as parseYaml, stringify } from "yaml";
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { fileState, parseReviewer, recordsDir, reviewerOut, writeRecord, type Reviewer } from "../freshness/records.js";
import type { FileSource } from "../integrations/git/file-source.js";

export const REPORTED_TYPES = ["contradiction", "outdated", "violation", "opportunity"] as const;
export type ReportedType = (typeof REPORTED_TYPES)[number];

export const findingsDir = (): string => `${recordsDir()}/findings`;
export const reportedPath = (key: string): string => `${findingsDir()}/${key}.yaml`;

export interface ReportedFinding {
  /** Stable key: from the type, the IDs and the summary. */
  key: string;
  path: string;
  type: ReportedType;
  ids: string[];
  summary: string;
  evidence?: string;
  package?: string;
  reporter?: string;
  at?: string;
}

/** The key of a finding: the same report twice is the same finding. */
export function reportedKey(type: string, ids: string[], summary: string): string {
  const normalized = summary.trim().replace(/\s+/g, " ").toLowerCase();
  return createHash("sha256").update(JSON.stringify([type, [...ids].sort(), normalized])).digest("hex").slice(0, 12);
}

const describeReporter = (r: Reviewer): string => (r.kind === "human" ? r.name : `${r.harness} agent`);

export function readReported(source: FileSource): { findings: ReportedFinding[]; diagnostics: Diagnostic[] } {
  const findings: ReportedFinding[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const path of source.list(findingsDir()).files.filter((p) => p.endsWith(".yaml"))) {
    const r = source.read(path);
    if (r.kind !== "ok") continue;
    const fail = (m: string): void => void diagnostics.push(diagnostic("malformed-record", "error", m, path));
    let data: unknown;
    try {
      data = parseYaml(r.text);
    } catch (error) {
      fail(`not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const o = (data ?? {}) as Record<string, unknown>;
    const type = o["type"];
    const ids = Array.isArray(o["ids"]) ? (o["ids"] as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const summary = typeof o["summary"] === "string" ? o["summary"] : "";
    if (!REPORTED_TYPES.includes(type as ReportedType) || summary === "") {
      fail(`a reported finding needs 'type' (${REPORTED_TYPES.join(", ")}) and 'summary'`);
      continue;
    }
    // A maintainer dismisses a proposal by setting `status: dismissed` (or deleting the file).
    if (o["status"] === "dismissed") continue;
    const reporter = o["reporter"] === undefined ? undefined : parseReviewer(o["reporter"], fail);
    findings.push({
      key: path.slice(findingsDir().length + 1, -".yaml".length),
      path,
      type: type as ReportedType,
      ids,
      summary,
      ...(typeof o["evidence"] === "string" ? { evidence: o["evidence"] } : {}),
      ...(typeof o["package"] === "string" ? { package: o["package"] } : {}),
      ...(reporter === undefined ? {} : { reporter: describeReporter(reporter) }),
      ...(typeof o["at"] === "string" ? { at: o["at"] } : {}),
    });
  }
  return { findings, diagnostics };
}

export interface Report {
  type: ReportedType;
  ids: string[];
  summary: string;
  evidence?: string;
}

/** Parse what an agent sends back: `{findings: [...]}` or a bare list, as JSON or YAML. */
export function parseReport(text: string): { kind: "ok"; package?: string; findings: Report[] } | { kind: "invalid"; reason: string } {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (error) {
    return { kind: "invalid", reason: `not valid JSON or YAML: ${error instanceof Error ? error.message : String(error)}` };
  }
  const o = Array.isArray(data) ? { findings: data } : ((data ?? {}) as Record<string, unknown>);
  if (!Array.isArray(o["findings"])) return { kind: "invalid", reason: "expected {findings: [...]} or a list of findings" };
  const findings: Report[] = [];
  for (const [i, item] of (o["findings"] as unknown[]).entries()) {
    const f = (item ?? {}) as Record<string, unknown>;
    if (!REPORTED_TYPES.includes(f["type"] as ReportedType)) return { kind: "invalid", reason: `finding ${i + 1}: 'type' must be one of ${REPORTED_TYPES.join(", ")}` };
    if (typeof f["summary"] !== "string" || f["summary"].trim() === "") return { kind: "invalid", reason: `finding ${i + 1}: 'summary' is required` };
    const ids = Array.isArray(f["ids"]) ? (f["ids"] as unknown[]).filter((x): x is string => typeof x === "string").map((x) => x.replace(/^§/, "")) : [];
    if (ids.length === 0) return { kind: "invalid", reason: `finding ${i + 1}: 'ids' must name the sections involved` };
    findings.push({ type: f["type"] as ReportedType, ids, summary: f["summary"].trim(), ...(typeof f["evidence"] === "string" ? { evidence: f["evidence"] } : {}) });
  }
  return { kind: "ok", ...(typeof o["package"] === "string" ? { package: o["package"] } : {}), findings };
}

/** Record reported findings as proposals; one already recorded is left as it is. */
export function recordReported(root: string, reports: Report[], context: { package?: string; reporter: Reviewer; at?: string }): { recorded: string[]; existing: string[]; locked?: string } {
  const recorded: string[] = [];
  const existing: string[] = [];
  for (const r of reports) {
    const key = reportedKey(r.type, r.ids, r.summary);
    const path = reportedPath(key);
    if (fileState(root, path) !== "absent") {
      existing.push(path);
      continue;
    }
    const content = stringify({
      version: 1,
      status: "proposed",
      type: r.type,
      ids: r.ids,
      summary: r.summary,
      ...(r.evidence === undefined ? {} : { evidence: r.evidence }),
      ...(context.package === undefined ? {} : { package: context.package }),
      reporter: reviewerOut(context.reporter),
      at: context.at ?? new Date().toISOString(),
    });
    const result = writeRecord(root, path, content, "absent");
    if (typeof result === "object") return { recorded, existing, locked: result.locked };
    if (result === "stale") existing.push(path);
    else recorded.push(path);
  }
  return { recorded, existing };
}
