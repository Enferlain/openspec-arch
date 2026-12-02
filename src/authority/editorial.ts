/**
 * Editorial entries, marking them seen, and withdrawing overlays (spec:
 * architecture-acceptance, editorial entries, unseen editorial entries are
 * surfaced, archive gate).
 */
import { unitsOf, type ParsedDocument } from "../documents/parse.js";
import { canonicalizer, readRecords, reviewPath, serializeReview, triagePath, writeRecord, type Reviewer, type ReviewRecord } from "../freshness/index.js";
import type { Project } from "../model/project.js";
import { resolveId } from "../references/index.js";
import { computeAuthority, hasGoverning, type AuthorityReport } from "./index.js";
import { acceptancePath, chainEnd, serializeAcceptance, type AcceptanceRecord } from "./records.js";
import type { PlannedWrite } from "./transaction.js";

export type EditorialResult = { kind: "recorded"; path: string; from: string; to: string } | { kind: "refused"; reason: string } | { kind: "stale" };

const timestamp = (now?: Date): string => (now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * Record that an accepted ID's governing text was reworded without changing
 * its meaning: an entry from the end of its chain to the current text. Review
 * records are never touched; consumers become suspect as for any change.
 */
export function recordEditorial(project: Project, request: { id: string; reason: string; by: Reviewer; commit?: string; now?: Date; lockHeld?: boolean }): EditorialResult {
  if (request.reason.trim() === "") return { kind: "refused", reason: "an editorial entry needs a reason" };
  const authority = computeAuthority(project);
  const r = resolveId(project.architecture.accepted.units, project.architecture.registry, request.id);
  const id = r.kind === "declared" ? r.unit.id : r.kind === "renamed" && r.unit !== undefined ? r.id : undefined;
  const u = id === undefined ? undefined : authority.units.get(id);
  if (u === undefined) return { kind: "refused", reason: `'${request.id}' is not declared in accepted architecture` };
  if (u.authority.kind === "none") return { kind: "refused", reason: `'${u.id}' has no governing text` };
  if (u.authority.kind === "accepted") return { kind: "refused", reason: `'${u.id}' already matches its accepted text; there is nothing to record` };
  if (u.authority.kind === "unverifiable") return { kind: "refused", reason: `the acceptance of '${u.id}' used a normalizer this version cannot run; it needs accepting again` };
  const record = u.authority.record;
  if (record !== undefined && !hasGoverning(u.unit)) return { kind: "refused", reason: `'${u.id}' no longer has governing text; removing a guarantee changes its meaning, so the maintainer has to accept it` };
  if (record === undefined) return { kind: "refused", reason: `'${u.id}' has never been accepted; an editorial entry records rewording of accepted text, so the maintainer has to accept it` };
  const path = acceptancePath(record.id);
  const from = chainEnd(record);
  const to = u.fingerprint!;
  const entry = { from, to, reason: request.reason, by: request.by, at: timestamp(request.now), ...(request.commit === undefined ? {} : { commit: request.commit }) };
  const updated: AcceptanceRecord = { ...record, editorial: [...record.editorial, entry] };
  const written = writeRecord(project.root, path, serializeAcceptance(updated), authority.acceptance.states.get(path) ?? "absent", { held: request.lockHeld === true });
  if (written === "stale") return { kind: "stale" };
  if (written !== "written") return { kind: "refused", reason: `another write holds '${written.locked}'; try again` };
  return { kind: "recorded", path, from, to };
}

/** Editorial entries the maintainer hasn't marked seen, by ID. */
export function unseenEditorial(authority: AuthorityReport): { id: string; record: AcceptanceRecord; entries: AcceptanceRecord["editorial"] }[] {
  return [...authority.acceptance.records.values()]
    .map((record) => ({ id: record.id, record, entries: record.editorial.filter((e) => e.seen === undefined) }))
    .filter((x) => x.entries.length > 0)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Mark editorial entries seen: of the given IDs, or all. */
export function markSeen(project: Project, request: { ids: string[]; by: string; now?: Date }): { kind: "marked"; ids: string[] } | { kind: "refused"; reason: string } {
  const authority = computeAuthority(project);
  const pending = unseenEditorial(authority);
  const unknown = request.ids.filter((id) => !pending.some((p) => p.id === id));
  if (unknown.length > 0) return { kind: "refused", reason: `no unseen editorial entries for: ${unknown.join(", ")}` };
  const chosen = request.ids.length === 0 ? pending : pending.filter((p) => request.ids.includes(p.id));
  const at = timestamp(request.now);
  for (const p of chosen) {
    const path = acceptancePath(p.id);
    const updated: AcceptanceRecord = { ...p.record, editorial: p.record.editorial.map((e) => (e.seen === undefined ? { ...e, seen: { by: request.by, at } } : e)) };
    const written = writeRecord(project.root, path, serializeAcceptance(updated), authority.acceptance.states.get(path) ?? "absent");
    if (written !== "written") return { kind: "refused", reason: `'${path}' changed or is locked by another write; run seen again` };
  }
  return { kind: "marked", ids: chosen.map((p) => p.id) };
}

/** The overlay documents of a change selected by IDs: each declaring one, or replacing the accepted document declaring one. */
export function selectOverlays(project: Project, change: string, ids: string[]): { documents: ParsedDocument[]; unknown: string[] } {
  const overlays = project.architecture.overlays.get(change)?.documents ?? [];
  const acceptedByRel = new Map(project.architecture.accepted.documents.map((d) => [d.relPath, d]));
  const documents = new Map<string, ParsedDocument>();
  const unknown: string[] = [];
  for (const id of ids) {
    const doc =
      overlays.find((d) => unitsOf(d).some((u) => u.id === id)) ??
      overlays.find((d) => {
        const replaced = acceptedByRel.get(d.relPath);
        return replaced !== undefined && unitsOf(replaced).some((u) => u.id === id);
      });
    if (doc === undefined) unknown.push(id);
    else documents.set(doc.path, doc);
  }
  return { documents: [...documents.values()].sort((a, b) => (a.path < b.path ? -1 : 1)), unknown };
}

/**
 * Plan withdrawing overlay documents from a change: the files go, and so do
 * the change's review entries about their IDs, which were made against text
 * that is no longer proposed.
 */
export function planWithdraw(project: Project, change: string, ids: string[]): { kind: "planned"; documents: string[]; writes: PlannedWrite[]; dropped: string[] } | { kind: "refused"; reason: string } {
  const { documents, unknown } = selectOverlays(project, change, ids);
  if (unknown.length > 0) return { kind: "refused", reason: `no overlay in change '${change}' declares or replaces: ${unknown.join(", ")}` };
  const acceptedByRel = new Map(project.architecture.accepted.documents.map((d) => [d.relPath, d]));
  const concerned = new Set(documents.flatMap((d) => [...unitsOf(d), ...unitsOf(acceptedByRel.get(d.relPath) ?? d)].map((u) => u.id)));
  const writes: PlannedWrite[] = documents.map((d) => ({ path: d.path, content: null }));
  const dropped: string[] = [];
  const canonical = canonicalizer(project, change);
  for (const record of readRecords(project.source, [change]).reviews.get(change)?.values() ?? []) {
    const remaining: ReviewRecord = { consumer: record.consumer, dependencies: new Map() };
    for (const [dep, entry] of record.dependencies) {
      if (concerned.has(canonical.id(record.consumer)) || concerned.has(canonical.dependency(dep))) dropped.push(`${record.consumer} → ${dep}`);
      else remaining.dependencies.set(dep, entry);
    }
    if (remaining.dependencies.size !== record.dependencies.size) {
      writes.push({ path: reviewPath(record.consumer, change), content: remaining.dependencies.size === 0 ? null : serializeReview(remaining) });
    }
  }
  // A triage made in the change of a principle it no longer proposes to reword goes too.
  for (const t of readRecords(project.source, [change]).triage.get(change)?.values() ?? []) {
    if (!concerned.has(canonical.id(t.principle))) continue;
    writes.push({ path: triagePath(t.principle, change), content: null });
    dropped.push(`triage of ${t.principle}`);
  }
  return { kind: "planned", documents: documents.map((d) => d.path), writes, dropped };
}
