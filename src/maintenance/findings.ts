/**
 * Findings about architecture, and what maintenance does with each kind
 * (spec: architecture-maintenance, finding handling). Detection is read-only;
 * only `maintain --apply` turns findings into beads.
 *
 * Every finding has a stable identity (stored in its bead's metadata, so the
 * same finding updates its bead instead of creating another) and a revision
 * that changes when its substance does (a dependency changing again).
 */
import { createHash } from "node:crypto";
import { computeFreshness, type FreshnessReport } from "../freshness/index.js";
import { isClosed, META, type Bead } from "../integrations/beads/index.js";
import type { Project } from "../model/project.js";
import { beadReferences, RevisionProjects, type BeadReference } from "./baselines.js";
import { readReported, type ReportedFinding } from "./reported.js";

export type FindingKind = "broken" | "conflict" | "review" | "triage" | "impact" | "outdated" | "violation" | "opportunity" | "contradiction";
export type FindingAction = "block" | "review" | "triage" | "backlog" | "corrective" | "optional" | "proposal";

export interface Finding {
  /** Stable across runs while the same relationship is at issue. */
  identity: string;
  /** Changes when the finding's substance changes. */
  revision: string;
  kind: FindingKind;
  action: FindingAction;
  title: string;
  description: string;
  type: "task" | "bug" | "chore";
  priority: number;
  /** Architecture IDs involved. */
  ids: string[];
  /** Open beads that must depend on this finding's bead (work blocked by it). */
  blocks: string[];
}

/** The finding-handling table: what each kind becomes. Documented in docs/maintenance.md. */
export const HANDLING: Record<FindingKind, { action: FindingAction; type: Finding["type"]; priority: number; what: string }> = {
  broken: { action: "block", type: "bug", priority: 1, what: "a required reference that doesn't resolve: a repair bead that the work citing the consumer depends on" },
  conflict: { action: "block", type: "task", priority: 1, what: "an unresolved governing conflict (an escalated review): a bead that the work citing the consumer depends on" },
  review: { action: "review", type: "task", priority: 2, what: "a direct suspect dependency: a review bead" },
  triage: { action: "triage", type: "task", priority: 2, what: "a principle changed: one triage bead per principle revision, listing its consumers" },
  impact: { action: "triage", type: "task", priority: 3, what: "indirect impact, including closed beads whose cited text changed: a triage bead per changed dependency" },
  outdated: { action: "backlog", type: "chore", priority: 3, what: "an outdated explanation (reported): a normal backlog bead" },
  violation: { action: "corrective", type: "bug", priority: 2, what: "an implementation violating governing text (reported): a corrective bead" },
  opportunity: { action: "optional", type: "chore", priority: 4, what: "a structural opportunity (reported): an optional bead" },
  contradiction: { action: "proposal", type: "task", priority: 3, what: "a contradiction between sections (reported): a proposal bead; it blocks nothing and changes no authority" },
};

const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const cite = (id: string): string => `§${id}`;

function finding(kind: FindingKind, identity: string, substance: unknown, title: string, description: string, ids: string[], blocks: string[] = []): Finding {
  const h = HANDLING[kind];
  // Prefixed so bd never stores it as a number (it coerces numeric-looking --set-metadata values).
  return { identity, revision: `r${digest(substance)}`, kind, action: h.action, title, description, type: h.type, priority: h.priority, ids, blocks };
}

/** Maintenance beads carry a finding identity; they are not work that findings block. */
const isMaintenanceBead = (b: Bead): boolean => typeof b.metadata[META.finding] === "string";

/** Open beads that cite an ID: the work depending on it. */
function openWorkCiting(project: Project, beads: Bead[], id: string): string[] {
  const open = new Set(beads.filter((b) => !isClosed(b) && !isMaintenanceBead(b)).map((b) => b.id));
  const result = new Set<string>();
  for (const r of project.references.byTarget.get(id) ?? []) if (r.source.kind === "bead" && open.has(r.source.id)) result.add(r.source.id);
  return [...result].sort();
}

export interface FindingsInput {
  project: Project;
  beads: Bead[];
  freshness?: FreshnessReport;
  /** Past projects for bead baselines, shared with other callers. */
  revisions?: RevisionProjects;
}

export interface Findings {
  findings: Finding[];
  /** Closed beads whose cited governing text changed since their baseline, by bead. */
  closedImpact: { bead: string; references: BeadReference[] }[];
}

/** Every finding in accepted architecture, from the current snapshot and the beads read live. */
export async function detectFindings(input: FindingsInput): Promise<Findings> {
  const { project, beads } = input;
  const freshness = input.freshness ?? computeFreshness(project);
  const accepted = freshness.relationships.filter((r) => r.change === undefined);
  const findings: Finding[] = [];

  for (const r of accepted.filter((x) => x.status === "broken")) {
    const where = r.locations.map((l) => `${l.path}:${l.line}`).join(", ");
    findings.push(
      finding(
        "broken",
        `broken:${r.consumer}->${r.dependency}`,
        [r.consumer, r.dependency],
        `Repair broken reference: ${r.consumer} → ${r.dependency}`,
        `${cite(r.consumer)} depends on \`${r.dependency}\`, which doesn't resolve (${where}). Restore the target, cite its replacement, or record the removal in ids.yaml. Work citing ${r.consumer} is blocked until then.\n\nRun: openspec-arch validate`,
        [r.consumer],
        openWorkCiting(project, beads, r.consumer),
      ),
    );
  }

  for (const r of accepted.filter((x) => x.status === "escalated")) {
    findings.push(
      finding(
        "conflict",
        `conflict:${r.consumer}->${r.dependency}`,
        [r.record?.fingerprint, r.record?.consumerFingerprint, r.record?.reason],
        `Resolve governing conflict: ${r.consumer} ↔ ${r.dependency}`,
        `The review of ${cite(r.consumer)} against ${cite(r.dependency)} was escalated: ${r.record?.reason ?? "(no reason recorded)"}. Decide which governs, revise through an overlay, and record the review. Work citing ${r.consumer} is blocked until then.\n\nRun: openspec-arch review ${r.consumer}`,
        [r.consumer, r.dependency],
        openWorkCiting(project, beads, r.consumer),
      ),
    );
  }

  for (const r of accepted.filter((x) => x.status === "suspect")) {
    const side = r.dependencyChanged === true && r.consumerChanged === true ? "both changed" : r.dependencyChanged === true ? `${r.dependency} changed` : `${r.consumer} changed`;
    findings.push(
      finding(
        "review",
        `review:${r.consumer}->${r.dependency}`,
        [r.consumerFingerprint, r.dependencyFingerprint],
        `Review ${r.consumer} against ${r.dependency}`,
        `${cite(r.consumer)} depends on ${r.dependency.startsWith("spec:") ? `§${r.dependency}` : cite(r.dependency)}, and ${side} since the last review. Check that ${r.consumer} still holds, revise it through an overlay if not, and record the review.\n\nRun: openspec-arch review ${r.consumer}`,
        [r.consumer, r.dependency],
      ),
    );
  }

  for (const t of freshness.triage.filter((x) => x.change === undefined)) {
    findings.push(
      finding(
        "triage",
        `triage:${t.principle}`,
        [t.fingerprint],
        `Triage principle change: ${t.principle}`,
        `Principle ${cite(t.principle)} changed. Decide which of its ${t.consumers.length} consumers it affects; only those become reviews:\n${t.consumers.map((c) => `- ${c}`).join("\n")}\n\nRun: openspec-arch triage ${t.principle}`,
        [t.principle],
      ),
    );
  }

  // Indirect impact and closed beads, grouped by the dependency that changed.
  const impact = new Map<string, { consumers: Set<string>; beads: Set<string> }>();
  const entry = (dep: string) => {
    let e = impact.get(dep);
    if (e === undefined) impact.set(dep, (e = { consumers: new Set(), beads: new Set() }));
    return e;
  };
  for (const i of freshness.indirect.filter((x) => x.change === undefined)) entry(i.path[i.path.length - 1]!).consumers.add(i.path.join(" → "));
  const revisions = input.revisions ?? new RevisionProjects(project.root);
  const closedImpact: Findings["closedImpact"] = [];
  for (const bead of beads.filter((b) => isClosed(b) && !isMaintenanceBead(b))) {
    const refs = (await beadReferences(project, bead, revisions)).filter((r) => r.status === "changed");
    if (refs.length === 0) continue;
    closedImpact.push({ bead: bead.id, references: refs });
    for (const r of refs) entry(r.ref).beads.add(bead.id);
  }
  const fingerprintOf = (dep: string): string | undefined =>
    accepted.find((r) => r.dependency === dep)?.currentDependencyFingerprint ?? closedImpact.flatMap((c) => c.references).find((r) => r.ref === dep)?.current;
  for (const [dep, e] of [...impact].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const consumers = [...e.consumers].sort();
    const closed = [...e.beads].sort();
    const lines = [
      `${dep.startsWith("spec:") ? `§${dep}` : cite(dep)} changed. Decide whether these are affected; nothing was reopened or made suspect.`,
      ...(consumers.length === 0 ? [] : ["", "Indirect consumers:", ...consumers.map((c) => `- ${c}`)]),
      ...(closed.length === 0 ? [] : ["", "Closed beads citing it (they stay closed):", ...closed.map((b) => `- ${b}`)]),
      "",
      `Run: openspec-arch impact ${dep}`,
    ];
    findings.push(finding("impact", `impact:${dep}`, [fingerprintOf(dep), consumers, closed], `Triage impact of ${dep}`, lines.join("\n"), [dep]));
  }

  for (const r of readReported(project.source).findings) findings.push(reportedFinding(r));

  return { findings, closedImpact };
}

function reportedFinding(r: ReportedFinding): Finding {
  const line = r.summary.replace(/\s+/g, " ").trim();
  const ids = r.ids.map((id) => `- ${id}`).join("\n");
  const title = `${r.type === "contradiction" ? "Proposed: contradiction" : r.type === "violation" ? "Fix violation" : r.type === "outdated" ? "Update outdated explanation" : "Consider"}: ${line.length > 120 ? `${line.slice(0, 117)}…` : line}`;
  const description = `${r.summary}\n\nInvolves:\n${ids}${r.evidence === undefined ? "" : `\n\nEvidence:\n${r.evidence}`}\n\nReported ${r.reporter === undefined ? "" : `by ${r.reporter} `}from a review package${r.package === undefined ? "" : ` for ${r.package}`} (${r.path}). This is a proposal: it changes no architecture and blocks nothing until a maintainer acts on it.`;
  return finding(r.type, `reported:${r.key}`, [r.summary, r.ids, r.evidence], title, description, r.ids);
}
