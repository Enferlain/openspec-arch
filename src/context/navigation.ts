/**
 * Navigation (spec: architecture-context, index, search, prime): finding
 * your way around architecture without loading it. Nothing here changes an
 * item's authority, whatever its rank.
 */
import { computeAuthority } from "../authority/index.js";
import { unseenEditorial } from "../authority/editorial.js";
import { computeFreshness, type FreshnessReport } from "../freshness/index.js";
import type { Project } from "../model/project.js";
import { estimateTokens } from "../validation/index.js";
import { assembleContext, navigationEntry, principleIds, renderItem, unitsAt } from "./index.js";

export interface IndexEntry {
  id: string;
  title: string;
  path: string;
  tokens: number;
  authority: string;
  /** Review status of the ID's governing dependencies, as counts by status. */
  review: Record<string, number>;
  children: string[];
}

function reviewSummary(freshness: FreshnessReport, id: string, change: string | undefined): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of freshness.relationships) {
    if (r.consumer !== id || (r.change ?? "") !== (change ?? "")) continue;
    counts[r.status] = (counts[r.status] ?? 0) + 1;
  }
  return counts;
}

/**
 * The index: without an area, the top-level units; with one, that unit and
 * its direct children only, never their descendants.
 */
export function indexOf(project: Project, area?: string, change?: string): { area?: string; entries: IndexEntry[] } | { notFound: string } {
  const view = project.views.get(change);
  const a = { project, view, authority: computeAuthority(project), change };
  const freshness = computeFreshness(project);
  let ids: string[];
  if (area === undefined) {
    ids = [...view.set.units.keys()].filter((id) => !view.set.parents.has(id)).sort();
  } else {
    if (!view.set.units.has(area)) return { notFound: area };
    ids = [area, ...[...view.set.parents].filter(([, p]) => p === area).map(([c]) => c).sort()];
  }
  const entries = ids.map((id) => ({ ...navigationEntry(a, id), review: reviewSummary(freshness, id, change) }));
  return { ...(area === undefined ? {} : { area }), entries };
}

export function renderIndex(result: { area?: string; entries: IndexEntry[] }): string {
  const review = (r: Record<string, number>): string => {
    const parts = Object.entries(r).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => `${v} ${k}`);
    return parts.length === 0 ? "no governing dependencies" : parts.join(", ");
  };
  const lines = [result.area === undefined ? `Top-level areas (${result.entries.length}):` : `${result.area} and its direct children:`, ""];
  for (const e of result.entries) {
    lines.push(`${e.id}  ${e.title}  ${e.path}  ~${e.tokens} tokens  ${e.authority}  reviews: ${review(e.review)}${e.children.length === 0 ? "" : `  (${e.children.length} children)`}`);
  }
  lines.push("", "More: openspec-arch index <id> lists an ID's children; openspec-arch context <id> gives its governing text.");
  return `${lines.join("\n")}\n`;
}

export interface SearchHit {
  id: string;
  path: string;
  line: number;
  authority: string;
  /** Whether any match is in governing text; the rest are in explanatory text. */
  inGoverning: boolean;
  matches: number;
}

/** Lexical search: case-insensitive, every word of the query on one line. Rank never confers authority. */
export function searchArchitecture(project: Project, query: string, change?: string): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return [];
  const view = project.views.get(change);
  const a = { project, view, authority: computeAuthority(project), change };
  const hits = new Map<string, SearchHit>();
  for (const doc of [...view.set.documents].sort((x, y) => (x.path < y.path ? -1 : 1))) {
    const lines = doc.source.split("\n");
    lines.forEach((text, i) => {
      const lower = text.toLowerCase();
      if (!words.every((w) => lower.includes(w))) return;
      const line = i + 1;
      for (const unit of unitsAt(doc, line)) {
        const governing = unit.governing.some((g) => line >= g.headingLine && line <= g.range.end);
        const hit = hits.get(unit.id) ?? { id: unit.id, path: doc.path, line, authority: navigationEntry(a, unit.id).authority, inGoverning: false, matches: 0 };
        hit.matches++;
        hit.inGoverning ||= governing;
        hits.set(unit.id, hit);
      }
    });
  }
  return [...hits.values()].sort((x, y) => y.matches - x.matches || (x.id < y.id ? -1 : 1));
}

export function renderSearch(query: string, hits: SearchHit[]): string {
  if (hits.length === 0) return `No architecture matches '${query}'.\n`;
  const lines = [`${hits.length} IDs match '${query}' (authority is the ID's own; rank changes nothing):`, ""];
  for (const h of hits) lines.push(`${h.id}  ${h.path}:${h.line}  ${h.authority}  ${h.matches} match${h.matches === 1 ? "" : "es"}${h.inGoverning ? ", in governing text" : ", in explanatory text"}`);
  lines.push("", "Governing text: openspec-arch context <id>");
  return `${lines.join("\n")}\n`;
}

export interface Prime {
  areas: { id: string; title: string; path: string; children: number }[];
  moreAreas: number;
  change?: string;
  obligations: { type: string; count: number; examples: string[]; command: string }[];
  editorial: { id: string; reason: string }[];
  principles: ReturnType<typeof renderItem>[];
  principlesOmitted: { id: string; tokens: number; command: string }[];
  budget: { limit: number; used: number };
}

const MAX_AREAS = 25;
const EXAMPLES = 3;

/**
 * Session-start orientation within the prime budget: top-level areas,
 * principles' governing text, the active change, the most important open
 * obligations, unseen editorial entries, and the commands for more. Never
 * all architecture.
 */
export function prime(project: Project, options: { change?: string; budget?: number } = {}): { data: Prime; text: string } {
  const change = options.change;
  const limit = options.budget ?? project.config.budgets.prime;
  const view = project.views.get(change);
  const authority = computeAuthority(project);
  const freshness = computeFreshness(project);
  const a = { project, view, authority, change };

  const roots = [...view.set.units.keys()].filter((id) => !view.set.parents.has(id)).sort();
  const areas = roots.slice(0, MAX_AREAS).map((id) => {
    const n = navigationEntry(a, id);
    return { id, title: n.title, path: n.path, children: n.children.length };
  });

  const inView = (r: { change?: string }): boolean => (r.change ?? "") === (change ?? "");
  const unaccepted = [...authority.units.values()].filter((u) => u.authority.kind === "unaccepted" || u.authority.kind === "unverifiable").map((u) => u.id);
  const obligations = [
    { type: "unaccepted governing text", items: [...unaccepted, ...authority.removed.map((r) => `${r.id} (removed)`)], command: "openspec-arch status" },
    { type: "principle triage", items: freshness.triage.filter(inView).map((t) => t.principle), command: "openspec-arch status" },
    { type: "escalated reviews", items: freshness.relationships.filter((r) => inView(r) && r.status === "escalated").map((r) => `${r.consumer} → ${r.dependency}`), command: "openspec-arch status" },
    { type: "suspect relationships", items: freshness.relationships.filter((r) => inView(r) && r.status === "suspect").map((r) => `${r.consumer} → ${r.dependency}`), command: "openspec-arch status" },
    {
      type: "overlays needing a rebase",
      items: authority.overlays.filter((o) => (change === undefined || o.change === change) && (o.base === "stale" || o.base === "missing")).map((o) => o.path),
      command: "openspec-arch status",
    },
  ]
    .filter((o) => o.items.length > 0)
    .map((o) => ({ type: o.type, count: o.items.length, examples: o.items.slice(0, EXAMPLES), command: o.command }));
  const editorial = unseenEditorial(authority).flatMap((e) => e.entries.map((x) => ({ id: e.id, reason: x.reason })));

  const head: string[] = [`Architecture: ${view.set.documents.length} documents, ${view.set.units.size} IDs.`, "", `Top-level areas (${roots.length}):`];
  head.push(...areas.map((x) => `  ${x.id}  ${x.title}  ${x.path}${x.children === 0 ? "" : `  (${x.children} children)`}`));
  if (roots.length > MAX_AREAS) head.push(`  … ${roots.length - MAX_AREAS} more: openspec-arch index`);
  head.push("", change === undefined ? "No active change. Select one with: openspec-arch use <change> --session <id>" : `Active change: ${change} → openspec-arch context --change ${change}`);
  if (obligations.length > 0) {
    head.push("", "Open obligations:");
    for (const o of obligations) head.push(`  ${o.count} ${o.type}: ${o.examples.join(", ")}${o.count > o.examples.length ? ", …" : ""} → ${o.command}`);
  }
  if (editorial.length > 0) head.push("", `Editorial entries not yet seen (${editorial.length}):`, ...editorial.slice(0, EXAMPLES).map((e) => `  ${e.id}: ${e.reason}`));
  const tail = [
    "Commands:",
    "  openspec-arch index [<id>]          navigate areas",
    "  openspec-arch search <words>        find IDs",
    "  openspec-arch context <id>…         governing text and what it depends on",
    "  openspec-arch status                open obligations",
  ];

  // Principles' governing text fills what is left, whole slices only.
  const principles = principleIds(project, view);
  const context = principles.length === 0 ? undefined : assembleContext(project, { ids: principles, ...(change === undefined ? {} : { change }), budget: Number.MAX_SAFE_INTEGER });
  let used = estimateTokens([...head, ...tail].join("\n"));
  const rendered: string[][] = [];
  const omitted: Prime["principlesOmitted"] = [];
  let stop = false;
  for (const it of (context?.items ?? []).filter((x) => x.role === "target" && x.text !== "")) {
    const lines = renderItem({ ...it, why: "principle" });
    const tokens = estimateTokens(lines.join("\n"));
    if (!stop && used + tokens <= limit) {
      rendered.push(lines);
      used += tokens;
    } else {
      stop = true;
      omitted.push({ id: it.id, tokens, command: `openspec-arch context --ids ${it.id}` });
    }
  }
  const body = [...head, ""];
  if (rendered.length > 0 || omitted.length > 0) {
    body.push(`Principles (${rendered.length + omitted.length}):`, "");
    for (const r of rendered) body.push(...r);
    if (omitted.length > 0) body.push(`Principles not shown (budget): ${omitted.map((o) => `${o.id} (~${o.tokens} tokens) → ${o.command}`).join("; ")}`, "");
  }
  body.push(...tail);
  const data: Prime = {
    areas,
    moreAreas: Math.max(0, roots.length - MAX_AREAS),
    ...(change === undefined ? {} : { change }),
    obligations,
    editorial,
    principles: rendered,
    principlesOmitted: omitted,
    budget: { limit, used },
  };
  return { data, text: `${body.join("\n")}\n` };
}

