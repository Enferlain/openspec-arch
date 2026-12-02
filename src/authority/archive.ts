/**
 * The archive check (spec: architecture-acceptance, archive gate;
 * openspec-integration, archive check): before a change is archived, none of
 * its overlays may remain, surviving architecture must still resolve once
 * its spec deltas are synchronized, and no blocking obligation may be open.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { applyDeltas, type ArchivedRename, type SpecSnapshot } from "../integrations/openspec/specs.js";
import { loadProject } from "../model/project.js";
import { buildReferenceIndex } from "../references/index.js";
import { validateProject, type Finding } from "../validation/index.js";
import { computeAuthority, type OverlayStatus } from "./index.js";
import type { PlannedWrite } from "./transaction.js";

export interface ArchiveCheck {
  change: string;
  /** Overlays still proposing something: each must be accepted, withdrawn or reconciled. */
  pending: OverlayStatus[];
  /** Overlays identical to the accepted text: removed by the check. */
  reconciled: OverlayStatus[];
  /** Citations in surviving architecture, code and tests that break once the change's spec deltas are synchronized. */
  brokenBySync: { path: string; line?: number; message: string }[];
  /** Open findings the project configured as blocking. */
  blocking: Finding[];
  /** Removal of reconciled overlays. */
  writes: PlannedWrite[];
  passed: boolean;
}

/** The specs as they will be once `change` is synchronized and archived. */
export function syncedSpecs(specs: SpecSnapshot, change: string): SpecSnapshot {
  const deltas = specs.deltas.get(change) ?? [];
  const applied = applyDeltas(specs.main, deltas);
  const renames: ArchivedRename[] = deltas.flatMap((d) => d.renamed.map((p) => ({ ...p, capability: d.capability, archive: `~pending-${change}` })));
  const remaining = new Map([...specs.deltas].filter(([name]) => name !== change));
  return { ...specs, main: applied.specs, deltas: remaining, archivedRenames: [...specs.archivedRenames, ...renames] };
}

export async function checkArchive(root: string, change: string): Promise<ArchiveCheck | { refused: string }> {
  if (change === "archive" || change.includes("/") || !existsSync(join(root, "openspec/changes", change))) return { refused: `'${change}' is not an active change` };
  const project = await loadProject(root, { beads: false });
  const authority = computeAuthority(project);
  const mine = authority.overlays.filter((o) => o.change === change);
  const reconciled = mine.filter((o) => o.reconciled);
  const pending = mine.filter((o) => !o.reconciled);

  // References in accepted architecture, code and tests, resolved against the synchronized specs.
  const synced = buildReferenceIndex({ architecture: project.architecture, specs: syncedSpecs(project.specs, change), code: project.code, beads: { kind: "unavailable", reason: "not used" }, views: project.views });
  const key = (d: { code: string; path: string; line?: number; message: string }): string => `${d.code}\0${d.path}\0${d.line ?? ""}\0${d.message}`;
  const now = new Set(project.references.diagnostics.map(key));
  const brokenBySync = synced.diagnostics
    .filter((d) => d.severity === "error" && !d.message.startsWith("in change '") && !now.has(key(d)))
    .map((d) => ({ path: d.path, ...(d.line === undefined ? {} : { line: d.line }), message: d.message }));

  const blocking = new Set(project.config.blocking);
  const findings = blocking.size === 0 ? [] : validateProject(project, { snapshot: { kind: "working-tree" } }).findings.filter((f) => blocking.has(f.type));
  const writes = reconciled.map((o) => ({ path: o.path, content: null }));
  return { change, pending, reconciled, brokenBySync, blocking: findings, writes, passed: pending.length === 0 && brokenBySync.length === 0 && findings.length === 0 };
}
