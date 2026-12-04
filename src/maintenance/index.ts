/**
 * Maintenance: findings to beads (spec: architecture-maintenance).
 *
 * `planMaintenance` is read-only: it says, per finding, whether a bead would
 * be created or updated, or is already up to date. `applyMaintenance` carries
 * out a plan through bd. The finding's identity in bead metadata
 * (`openspec_arch.finding`) maps a finding to its bead, so running again
 * updates rather than duplicates; a closed bead is never reopened.
 */
import { addDependency, createBead, isClosed, META, metaString, showBead, updateBead, type Bead, type BeadsOptions } from "../integrations/beads/index.js";
import type { Finding } from "./findings.js";

export * from "./baselines.js";
export * from "./findings.js";
export * from "./reported.js";

export type PlanAction =
  /**
   * No open bead has this finding: create one. For a blocking finding whose bead was closed while it still
   * holds, this is a successor (`supersedes`): closing a repair bead never waives what it blocks.
   */
  | { kind: "create"; finding: Finding; supersedes?: string }
  /** An open bead has it at an older revision: update its generated text and revision. */
  | { kind: "update"; finding: Finding; bead: string }
  /** An open bead has it at this revision. */
  | { kind: "unchanged"; finding: Finding; bead: string }
  /** Only a closed bead has it, at this revision: it stays closed, and the finding still holds. */
  | { kind: "closed"; finding: Finding; bead: string };

export interface MaintenancePlan {
  actions: (PlanAction & { dependencies: string[] })[];
  /** Open maintenance beads whose finding no longer holds: candidates to close (never closed automatically). */
  resolved: { bead: string; finding: string }[];
}

export function planMaintenance(findings: Finding[], beads: Bead[]): MaintenancePlan {
  const byIdentity = new Map<string, Bead[]>();
  for (const b of beads) {
    const identity = metaString(b, META.finding);
    if (identity !== undefined) byIdentity.set(identity, [...(byIdentity.get(identity) ?? []), b]);
  }
  const actions: MaintenancePlan["actions"] = [];
  for (const f of findings) {
    const existing = byIdentity.get(f.identity) ?? [];
    const open = existing.find((b) => !isClosed(b));
    if (open !== undefined) {
      // Dependencies still missing: blocked work not yet depending on this bead.
      const dependencies = f.blocks.filter((id) => !(beads.find((b) => b.id === id)?.dependsOn.includes(open.id) ?? false));
      if (metaString(open, META.revision) === f.revision) actions.push({ kind: "unchanged", finding: f, bead: open.id, dependencies });
      else actions.push({ kind: "update", finding: f, bead: open.id, dependencies });
      continue;
    }
    const closed = existing.find((b) => metaString(b, META.revision) === f.revision);
    if (closed !== undefined && f.action === "block") {
      actions.push({ kind: "create", finding: f, supersedes: closed.id, dependencies: f.blocks });
      continue;
    }
    if (closed !== undefined) {
      actions.push({ kind: "closed", finding: f, bead: closed.id, dependencies: [] });
      continue;
    }
    actions.push({ kind: "create", finding: f, dependencies: f.blocks });
  }
  const live = new Set(findings.map((f) => f.identity));
  const resolved = beads
    .filter((b) => !isClosed(b))
    .flatMap((b) => {
      const identity = metaString(b, META.finding);
      return identity === undefined || live.has(identity) ? [] : [{ bead: b.id, finding: identity }];
    });
  return { actions, resolved };
}

export interface ApplyOutcome {
  created: { bead: string; identity: string }[];
  updated: { bead: string; identity: string }[];
  dependencies: { issue: string; dependsOn: string }[];
  failures: { identity: string; reason: string }[];
}

const metadataOf = (f: Finding): Record<string, string> => ({ [META.finding]: f.identity, [META.revision]: f.revision });

/** Markers around the text maintenance generates in a bead's description; an update replaces only what is between them. */
export const GENERATED_START = "<!-- openspec-arch: generated from the finding; replaced when it changes -->";
export const GENERATED_END = "<!-- openspec-arch: end of generated text -->";
const generated = (f: Finding, supersedes?: string): string =>
  `${GENERATED_START}\n${f.description}${supersedes === undefined ? "" : `\n\nSucceeds ${supersedes}, which was closed while this still held; the work it blocks stays blocked.`}\n${GENERATED_END}`;

/** The description with its generated part replaced, keeping everything a person or agent added around it. */
export function updatedDescription(current: string, f: Finding): string {
  const start = current.indexOf(GENERATED_START);
  const end = current.indexOf(GENERATED_END, start);
  if (start >= 0 && end > start) return `${current.slice(0, start)}${generated(f)}${current.slice(end + GENERATED_END.length)}`;
  // No markers (removed by hand): keep the text and add the current finding after it.
  return current.trim() === "" ? generated(f) : `${current.trimEnd()}\n\n${generated(f)}`;
}

/** Carry out a plan through bd. Stops nothing on one failure: each is reported. */
export async function applyMaintenance(plan: MaintenancePlan, options: BeadsOptions): Promise<ApplyOutcome> {
  const outcome: ApplyOutcome = { created: [], updated: [], dependencies: [], failures: [] };
  for (const a of plan.actions) {
    let bead: string | undefined;
    if (a.kind === "create") {
      const r = await createBead(options, { title: a.finding.title, description: generated(a.finding, a.supersedes), type: a.finding.type, priority: a.finding.priority, metadata: metadataOf(a.finding) });
      if (!r.ok) {
        outcome.failures.push({ identity: a.finding.identity, reason: r.reason });
        continue;
      }
      bead = r.value;
      outcome.created.push({ bead, identity: a.finding.identity });
    } else if (a.kind === "update") {
      // Read the bead again just before writing, so an edit made since the plan was read is kept. The title is
      // left alone: it may have been edited, and a finding's title doesn't change with its revision.
      // If the bead can't be read again, don't write from the planning copy: that could overwrite an edit.
      const fresh = await showBead(options, a.bead);
      if (!fresh.ok) {
        outcome.failures.push({ identity: a.finding.identity, reason: `${a.bead} could not be read again before updating it, so it was left as it is: ${fresh.reason}` });
        continue;
      }
      if (isClosed(fresh.value)) continue;
      const r = await updateBead(options, a.bead, { description: updatedDescription(fresh.value.description, a.finding), metadata: metadataOf(a.finding) });
      if (!r.ok) {
        outcome.failures.push({ identity: a.finding.identity, reason: r.reason });
        continue;
      }
      bead = a.bead;
      outcome.updated.push({ bead, identity: a.finding.identity });
    } else if (a.kind === "unchanged") {
      bead = a.bead;
    }
    if (bead === undefined) continue;
    for (const issue of a.dependencies) {
      const r = await addDependency(options, issue, bead);
      if (r.ok) outcome.dependencies.push({ issue, dependsOn: bead });
      else outcome.failures.push({ identity: a.finding.identity, reason: `${issue} could not be made to depend on ${bead}: ${r.reason}` });
    }
  }
  return outcome;
}
