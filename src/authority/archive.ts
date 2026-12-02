/**
 * The archive check (spec: architecture-acceptance, archive gate;
 * openspec-integration, archive check): before a change is archived, none of
 * its overlays may remain, surviving architecture must still resolve once
 * its spec deltas are synchronized, and no blocking obligation may be open.
 * When it passes, the change's reviews that match the synchronized state move
 * to accepted records, so they outlive the change.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { applyDeltas, type ArchivedRename, type SpecSnapshot } from "../integrations/openspec/specs.js";
import { Fingerprinter } from "../freshness/index.js";
import { loadProject, type Project } from "../model/project.js";
import { buildReferenceIndex } from "../references/index.js";
import { validateProject, type Finding } from "../validation/index.js";
import { computeAuthority, type OverlayStatus } from "./index.js";
import { promoteReviews, type Promotion } from "./accept.js";
import { SnapshotSource, type PlannedWrite } from "./transaction.js";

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
  /** Review entries recorded in the change that move to accepted records, matching the synchronized state. */
  carried: string[];
  /** Removal of reconciled overlays, and the carried reviews. */
  writes: PlannedWrite[];
  /** What each written file was when checked; `applyWrites` refuses if any changed since. */
  expected: Map<string, string>;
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
  const snapshot = new SnapshotSource(root);
  const project = await loadProject(root, { source: snapshot, beads: false });
  const authority = computeAuthority(project);
  const mine = authority.overlays.filter((o) => o.change === change);
  const reconciled = mine.filter((o) => o.reconciled);
  const pending = mine.filter((o) => !o.reconciled);

  // Every spec citation in accepted architecture, code and tests, resolved against the specs as they
  // will be once the change is synchronized: whether OpenSpec synchronized it already or not.
  const synced = syncedSpecs(project.specs, change);
  const index = buildReferenceIndex({ architecture: project.architecture, specs: synced, code: project.code, beads: { kind: "unavailable", reason: "not used" }, views: project.views });
  const brokenBySync = index.diagnostics
    .filter((d) => d.severity === "error" && d.code.includes("spec-reference") && !d.message.startsWith("in change '"))
    .map((d) => ({ path: d.path, ...(d.line === undefined ? {} : { line: d.line }), message: d.message }));

  const blocking = new Set(project.config.blocking);
  const findings = blocking.size === 0 ? [] : validateProject(project, { snapshot: { kind: "working-tree" } }).findings.filter((f) => blocking.has(f.type));
  const passed = pending.length === 0 && brokenBySync.length === 0 && findings.length === 0;
  const writes: PlannedWrite[] = reconciled.map((o) => ({ path: o.path, content: null }));

  // Once the change can be archived, its reviews that match the synchronized state outlive it.
  let promotion: Promotion = { writes: [], carried: [], discarded: [] };
  if (passed) {
    const accepted = new Fingerprinter(project, project.views.get());
    const syncedProject: Project = { ...project, specs: synced };
    const afterSync = new Fingerprinter(syncedProject, syncedProject.views.get());
    promotion = promoteReviews(snapshot, project, change, { consumers: accepted, dependencies: (dep) => (dep.startsWith("spec:") ? afterSync : accepted) });
    // The change's own records go to the archive with it, unchanged.
    writes.push(...promotion.writes.filter((w) => !w.path.startsWith(`openspec/changes/${change}/`)));
  }
  return {
    change,
    pending,
    reconciled,
    brokenBySync,
    blocking: findings,
    carried: promotion.carried,
    writes,
    expected: snapshot.expected(writes),
    passed,
  };
}
