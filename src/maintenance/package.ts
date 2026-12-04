/**
 * Semantic review packages (spec: architecture-maintenance): everything an
 * agent needs to review an area or a section for contradictions, outdated
 * explanations, violations and structural opportunities, within a budget,
 * saying what was left out. openspec-arch runs no model; the agent reports
 * back through `maintain --report`, which records proposals only.
 */
import { assembleContext, renderContext } from "../context/index.js";
import { computeFreshness } from "../freshness/index.js";
import { presentReview } from "../freshness/review.js";
import { ancestorsOf } from "../documents/tree.js";
import type { Project } from "../model/project.js";
import { resolveId } from "../references/index.js";
import { estimateTokens } from "../validation/index.js";
import { REPORTED_TYPES } from "./reported.js";

export interface ReviewPackage {
  subject: string;
  ids: string[];
  text: string;
  budget: { limit: number; used: number };
  /** What didn't fit, by part, with how to get it. */
  omitted: { part: string; count: number; command: string }[];
  complete: boolean;
}

export type PackageResult = { kind: "ok"; package: ReviewPackage } | { kind: "not-found"; reason: string };

const INSTRUCTIONS = (subject: string): string[] => [
  "## How to report",
  "",
  `Review the governing text above for problems, and report each one. Use only what this package shows; fetch what it omits with the commands given. Report:`,
  "- contradiction: two sections whose governing text can't both hold;",
  "- outdated: an explanation (design, rationale) that no longer matches its governing text or the code;",
  "- violation: code, tests or beads that break governing text;",
  "- opportunity: a structural improvement (a split, a merge, a missing principle).",
  "",
  "Write the findings as JSON and pass them to `openspec-arch maintain --report <file>` (or `-` for stdin):",
  "",
  "```json",
  `{"package": ${JSON.stringify(subject)}, "findings": [`,
  `  {"type": "contradiction", "ids": ["<id>", "<id>"], "summary": "<one sentence>", "evidence": "<quotes, paths and lines>"}`,
  "]}",
  "```",
  "",
  `Types: ${REPORTED_TYPES.join(", ")}. Findings are recorded as proposals: they change no architecture and block no work until a maintainer acts on them. Report nothing if you find nothing.`,
];

/**
 * The IDs of an area: a unit and every unit it contains, in the accepted view, by the document tree (sections
 * in their documents, documents under their area's index.md), never by dotted names.
 */
function areaIds(project: Project, id: string): string[] {
  const set = project.views.get().set;
  return [...set.units.keys()].filter((u) => u === id || ancestorsOf(set, u).includes(id)).sort();
}

export function buildPackage(project: Project, target: string, options: { budget?: number } = {}): PackageResult {
  const raw = target.replace(/^§/, "");
  const r = resolveId(project.architecture.accepted.units, project.architecture.registry, raw);
  const id = r.kind === "declared" ? r.unit.id : r.kind === "renamed" && r.unit !== undefined ? r.unit.id : undefined;
  if (id === undefined) return { kind: "not-found", reason: `'${raw}' is not an accepted ID` };
  const ids = areaIds(project, id);
  const limit = options.budget ?? project.config.budgets.context;
  const header = [`# Review package: ${id}`, "", `${ids.length} section${ids.length === 1 ? "" : "s"}: ${ids.join(", ")}`, ""];
  const instructions = ["", ...INSTRUCTIONS(id)];

  // Changes since review: the diffs of suspect relationships in the area.
  const freshness = computeFreshness(project);
  // Both ways: the area's sections against what they depend on, and what depends on the area against its changed text.
  const diffs: string[] = [];
  const consumers = new Set(ids);
  for (const r of freshness.relationships) if (r.change === undefined && r.status === "suspect" && ids.includes(r.dependency)) consumers.add(r.consumer);
  for (const consumer of [...consumers].sort()) {
    for (const item of presentReview(project, freshness, consumer).items) {
      if (item.status !== "suspect" || item.diff === undefined || (!ids.includes(consumer) && !ids.includes(item.dependency))) continue;
      diffs.push([`${consumer} → ${item.dependency} (changed since its review):`, ...item.diff.map((l: string) => `    ${l}`)].join("\n"));
    }
  }
  // What cites the area: related documents and requirements, code, tests and beads.
  const docs = new Set<string>();
  const code = new Set<string>();
  const beads = new Map<string, string>();
  const requirements = new Set<string>();
  const titles = new Map(project.beads.kind === "ok" ? project.beads.beads.map((b) => [b.id, `${b.title} (${b.status})`]) : []);
  for (const a of ids) {
    for (const rel of project.references.byTarget.get(a) ?? []) {
      if (rel.source.kind === "unit" && !ids.includes(rel.source.id)) docs.add(`${rel.source.id} (${rel.kind})  ${rel.path}:${rel.line}`);
      else if (rel.source.kind === "bead") beads.set(rel.source.id, `${rel.source.id}  ${titles.get(rel.source.id) ?? ""} → ${a}`);
      else if (rel.source.kind === "file") code.add(`${rel.path}:${rel.line}  ${rel.kind} → ${a}`);
    }
  }
  for (const rel of project.references.relationships) {
    if (rel.source.kind === "unit" && ids.includes(rel.source.id) && rel.resolved?.startsWith("spec:") === true) requirements.add(`${rel.resolved}  (cited by ${rel.source.id}, ${rel.kind})`);
  }
  const impact = `openspec-arch impact ${id}`;
  const lists: { heading: string; part: string; command: string; lines: string[]; note?: string; kept: number }[] = [
    { heading: "## Changes since the last review", part: "diffs", command: "openspec-arch review <consumer>", lines: diffs, kept: 0 },
    { heading: "## Related documents", part: "related documents", command: impact, lines: [...docs].sort(), kept: 0 },
    { heading: "## Requirements cited", part: "requirements", command: impact, lines: [...requirements].sort(), kept: 0 },
    { heading: "## Citing code and tests", part: "code citations", command: impact, lines: [...code].sort(), kept: 0 },
    { heading: "## Citing beads", part: "beads", command: impact, lines: [...beads.values()].sort(), kept: 0, ...(project.beads.kind === "ok" ? {} : { note: `(beads not read: ${project.beads.reason})` }) },
  ];

  let contextText = "";
  let contextOmitted = 0;
  const omittedOf = (): ReviewPackage["omitted"] => [
    ...(contextOmitted > 0 ? [{ part: "governing content", count: contextOmitted, command: `openspec-arch context ${ids.join(" ")} --budget <more>` }] : []),
    ...lists.filter((l) => l.kept < l.lines.length).map((l) => ({ part: l.part, count: l.lines.length - l.kept, command: l.command })),
  ];
  let overBudget = "";
  const render = (): string => {
    const omitted = omittedOf();
    const body = lists.flatMap((l) => [l.heading, "", ...(l.kept > 0 ? l.lines.slice(0, l.kept) : [l.note ?? (l.lines.length === 0 ? "(none)" : "(none shown)")]), ""]);
    const omittedLines = omitted.length === 0 ? ["Nothing was omitted."] : ["Omitted to stay within the budget:", ...omitted.map((o) => `- ${o.count} ${o.part}: ${o.command}`)];
    return [...header, "## Governing content and dependencies", "", contextText, "", ...body, "## Omitted", "", ...omittedLines, ...(overBudget === "" ? [] : ["", overBudget]), ...instructions].join("\n");
  };

  // Everything but the governing content and the list entries, with every part reported omitted: the worst case.
  for (const l of lists) l.kept = 0;
  contextOmitted = 1;
  const fixed = estimateTokens(render());
  // Governing content and dependencies: the context engine, with most of what is left.
  const context = assembleContext(project, { ids, level: "contract", budget: Math.max(1, Math.floor((limit - fixed) * 0.6)) });
  contextText = renderContext(context);
  contextOmitted = context.omitted.length;
  // Then the lists, in order, entry by entry, while the whole fits (counting characters, as estimateTokens does),
  // then exactly: drop entries from the last list until the rendered package fits.
  let size = render().length;
  for (const l of lists) {
    while (l.kept < l.lines.length && Math.ceil((size + l.lines[l.kept]!.length + 1) / 4) <= limit) {
      size += l.lines[l.kept]!.length + 1;
      l.kept += 1;
    }
  }
  for (;;) {
    if (estimateTokens(render()) <= limit) break;
    const last = [...lists].reverse().find((l) => l.kept > 0);
    if (last === undefined) break;
    last.kept -= 1;
  }
  // What can't be left out (the header, instructions and the governing text the context engine always keeps) may
  // still exceed a small budget: say so rather than report a package within it.
  if (estimateTokens(render()) > limit) {
    overBudget = `Over budget: the parts that can't be left out need more than the budget of ${limit} tokens; rerun with a larger --budget.`;
    overBudget = overBudget.replace("more than the budget", `~${estimateTokens(render())} tokens, more than the budget`);
  }
  const text = render();
  const omitted = omittedOf();
  const over = estimateTokens(text) > limit;
  return { kind: "ok", package: { subject: id, ids, text, budget: { limit, used: estimateTokens(text) }, omitted, complete: omitted.length === 0 && !over } };
}
