/**
 * Computed authority (design D6; spec: architecture-acceptance, computed
 * authority, overlays, stale overlay base). Nothing here is read from
 * document metadata: an ID is proposed when a change's overlay declares it,
 * accepted when its governing fingerprint is the one its acceptance record
 * vouches for (directly or through editorial entries), unaccepted otherwise.
 */
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { unitsOf, type ParsedDocument, type Unit } from "../documents/parse.js";
import { resolveRename } from "../documents/registry.js";
import { documentFingerprint, governingFingerprint, isSupportedNormalizer } from "../fingerprints/index.js";
import type { Project } from "../model/project.js";
import { acceptancePath, readAcceptance, vouchedFingerprints, type AcceptanceRecord, type AcceptanceSet, type EditorialEntry } from "./records.js";

export * from "./records.js";

export type Authority =
  /** Accepted: directly, or through editorial entries (`unseen` lists those the maintainer hasn't marked seen). */
  | { kind: "accepted"; record: AcceptanceRecord; via: "acceptance" | "editorial"; unseen: EditorialEntry[] }
  | { kind: "unaccepted"; reason: "no-record" | "changed"; record?: AcceptanceRecord }
  /** The record's normalizer can't be run by this version. */
  | { kind: "unverifiable"; record: AcceptanceRecord }
  /** The unit has no governing text, so there is nothing to accept. */
  | { kind: "none" };

export interface UnitAuthority {
  id: string;
  unit: Unit;
  doc: ParsedDocument;
  authority: Authority;
  /** The current governing fingerprint, under the record's normalizer when there is a record. */
  fingerprint?: string;
}

export type BaseStatus =
  /** `arch-base` matches the accepted document it replaces. */
  | "current"
  /** The accepted document changed since the overlay was written, or is gone. */
  | "stale"
  /** It replaces an accepted document but records no `arch-base`. */
  | "missing"
  /** It adds a new document: there is nothing to base it on. */
  | "new";

export interface OverlayStatus {
  change: string;
  /** The overlay file. */
  path: string;
  relPath: string;
  /** The accepted document at the same relative path, if any. */
  acceptedPath?: string;
  base: BaseStatus;
  /** The overlay's text is the accepted text (apart from `arch-base`): nothing is proposed. */
  reconciled: boolean;
  /** IDs the overlay declares. */
  ids: string[];
}

export interface AuthorityReport {
  units: Map<string, UnitAuthority>;
  /** Acceptance records of IDs no longer declared: removals not yet accepted. */
  removed: AcceptanceRecord[];
  overlays: OverlayStatus[];
  acceptance: AcceptanceSet;
  diagnostics: Diagnostic[];
}

/** Whether a unit has governing text to accept: a `What holds`, or `requires`. */
export const hasGoverning = (unit: Unit): boolean => unit.governing.length > 0 || unit.requires.length > 0;

/** The `arch-base` an overlay records, if it records a well-formed one. */
export function archBase(doc: ParsedDocument): string | undefined {
  const v = doc.frontmatter?.["arch-base"];
  return typeof v === "string" && /^sha256:[0-9a-f]{64}$/.test(v) ? v : undefined;
}

function docOfUnit(project: Project): Map<string, ParsedDocument> {
  const map = new Map<string, ParsedDocument>();
  for (const doc of project.views.get().set.documents) for (const unit of unitsOf(doc)) if (!map.has(unit.id)) map.set(unit.id, doc);
  return map;
}

export function computeAuthority(project: Project, acceptance: AcceptanceSet = readAcceptance(project.source)): AuthorityReport {
  const diagnostics: Diagnostic[] = [...acceptance.diagnostics];
  const view = project.views.get();
  const docs = docOfUnit(project);
  // Records by current ID: one kept under an ID since renamed in ids.yaml still counts; an exact one wins.
  const byId = new Map<string, AcceptanceRecord>();
  const canonical = (id: string): string => {
    const r = resolveRename(project.architecture.registry, id);
    return r.kind === "renamed" ? r.id : id;
  };
  const records = [...acceptance.records.values()];
  for (const r of [...records.filter((x) => canonical(x.id) !== x.id), ...records.filter((x) => canonical(x.id) === x.id)]) byId.set(canonical(r.id), r);

  const units = new Map<string, UnitAuthority>();
  for (const [id, unit] of view.set.units) {
    const doc = docs.get(id);
    if (doc === undefined) continue;
    const record = byId.get(id);
    // Without governing text there is nothing to accept, unless some was accepted: removing it is a change too.
    if (!hasGoverning(unit) && record === undefined) {
      units.set(id, { id, unit, doc, authority: { kind: "none" } });
      continue;
    }
    if (record === undefined) {
      units.set(id, { id, unit, doc, authority: { kind: "unaccepted", reason: "no-record" }, fingerprint: governingFingerprint(doc, unit).value });
      continue;
    }
    if (!isSupportedNormalizer(record.accepted.normalizer)) {
      units.set(id, { id, unit, doc, authority: { kind: "unverifiable", record } });
      continue;
    }
    const fingerprint = governingFingerprint(doc, unit, record.accepted.normalizer).value;
    if (fingerprint === record.accepted.fingerprint) {
      units.set(id, { id, unit, doc, authority: { kind: "accepted", record, via: "acceptance", unseen: record.editorial.filter((e) => e.seen === undefined) }, fingerprint });
    } else if (vouchedFingerprints(record).has(fingerprint)) {
      units.set(id, { id, unit, doc, authority: { kind: "accepted", record, via: "editorial", unseen: record.editorial.filter((e) => e.seen === undefined) }, fingerprint });
    } else {
      units.set(id, { id, unit, doc, authority: { kind: "unaccepted", reason: "changed", record }, fingerprint });
    }
  }

  for (const u of units.values()) {
    const at = { line: u.unit.governing[0]?.headingLine ?? u.unit.heading?.line, ids: [u.id], key: "authority" };
    if (u.authority.kind === "unaccepted") {
      const message =
        u.authority.reason === "no-record"
          ? `the governing text of '${u.id}' has never been accepted`
          : !hasGoverning(u.unit)
            ? `the governing text of '${u.id}' was removed since it was accepted (decision '${u.authority.record!.accepted.decision}')`
            : `the governing text of '${u.id}' changed since it was accepted (decision '${u.authority.record!.accepted.decision}')`;
      diagnostics.push(diagnostic("unaccepted-governing", "error", message, u.doc.path, at));
    } else if (u.authority.kind === "unverifiable") {
      diagnostics.push(
        diagnostic("unverifiable-acceptance", "warning", `the acceptance of '${u.id}' used normalizer ${u.authority.record.accepted.normalizer}, which this version cannot run`, u.doc.path, at),
      );
    }
  }
  // An accepted ID that is no longer declared was removed, and removing a guarantee needs acceptance
  // like changing it. Accepting the removal deletes the record.
  const removed: AcceptanceRecord[] = [];
  for (const record of acceptance.records.values()) {
    const id = canonical(record.id);
    if (units.has(id) && byId.get(id) === record) continue;
    if (units.has(id)) {
      diagnostics.push(diagnostic("orphaned-acceptance", "advisory", `the acceptance record of '${record.id}' is not used: another record covers its ID`, acceptancePath(record.id), { ids: [record.id] }));
      continue;
    }
    removed.push(record);
    diagnostics.push(
      diagnostic("unaccepted-removal", "error", `'${record.id}' was accepted (decision '${record.accepted.decision}') but is no longer declared; its removal has not been accepted`, acceptancePath(record.id), {
        ids: [record.id],
        key: "authority",
      }),
    );
  }

  // Overlays: their base against the accepted document they replace.
  const accepted = new Map(project.architecture.accepted.documents.map((d) => [d.relPath, d]));
  const overlays: OverlayStatus[] = [];
  for (const [change, set] of project.architecture.overlays) {
    for (const doc of set.documents) {
      const replaced = accepted.get(doc.relPath);
      const recorded = archBase(doc);
      const raw = doc.frontmatter?.["arch-base"];
      let base: BaseStatus;
      if (replaced === undefined) base = raw === undefined ? "new" : "stale";
      else if (recorded === undefined) base = "missing";
      else base = recorded === documentFingerprint(replaced).value ? "current" : "stale";
      const reconciled = replaced !== undefined && documentFingerprint(replaced).value === documentFingerprint(doc).value;
      overlays.push({ change, path: doc.path, relPath: doc.relPath, ...(replaced === undefined ? {} : { acceptedPath: replaced.path }), base, reconciled, ids: unitsOf(doc).map((u) => u.id) });
      const ids = unitsOf(doc).map((u) => u.id);
      const opts = { ids, key: `overlay:${change}` };
      const first = ids[0] ?? doc.relPath;
      if (raw !== undefined && recorded === undefined) {
        diagnostics.push(diagnostic("overlay-missing-base", "warning", `in change '${change}': 'arch-base' must be 'sha256:' and 64 hex digits; recreate it with \`openspec-arch overlay ${first} --change ${change} --rebase\``, doc.path, opts));
      } else if (base === "missing") {
        diagnostics.push(
          diagnostic("overlay-missing-base", "warning", `in change '${change}': the overlay replaces '${replaced!.path}' but records no 'arch-base', so edits made there since can't be detected`, doc.path, opts),
        );
      } else if (base === "stale") {
        const why = replaced === undefined ? "the accepted document it replaced no longer exists" : `'${replaced.path}' changed since the overlay was based on it`;
        diagnostics.push(diagnostic("overlay-stale-base", "warning", `in change '${change}': the overlay needs a rebase: ${why}`, doc.path, opts));
      }
    }
  }
  overlays.sort((a, b) => (a.change < b.change ? -1 : a.change > b.change ? 1 : a.path < b.path ? -1 : 1));
  return { units, removed, overlays, acceptance, diagnostics };
}
