/**
 * Context assembly (design D9; spec: architecture-context). Context gives an
 * agent the governing text its work depends on: the target, applicable
 * principles, ancestors' governing text and the governing-dependency
 * closure, with notices first, filled whole slice by whole slice within a
 * budget, and an explicit list of anything mandatory left out.
 */
import { computeAuthority, type AuthorityReport } from "../authority/index.js";
import { ancestorsOf } from "../documents/tree.js";
import { linesOf, unitsOf, type ParsedDocument, type Unit } from "../documents/parse.js";
import { CURRENT_NORMALIZER } from "../fingerprints/index.js";
import { computeFreshness, findCycles, Fingerprinter, type FreshnessReport } from "../freshness/index.js";
import { dependencyText } from "../freshness/review.js";
import type { Project } from "../model/project.js";
import type { ArchitectureView } from "../model/view.js";
import { citationsInText, resolveId, resolveSpecRef, specView, type ResolvedRelationship } from "../references/index.js";
import { estimateTokens } from "../validation/index.js";

export type Level = "index" | "contract" | "full";

export interface ContextRequest {
  /** Explicitly requested IDs (or `spec:` keys). */
  ids?: string[];
  change?: string;
  bead?: string;
  /** A spec capability, `<capability>`. */
  spec?: string;
  /** A line range of a file (repository-relative). */
  file?: { path: string; from: number; to: number };
  /** Hits from a shell search, as repository-relative path and line. */
  hits?: { path: string; line: number }[];
  level?: Level;
  /** In estimated tokens; defaults to the configured budget for the kind of call. */
  budget?: number;
  /** Governing text already shown in the session, by ID, at a fingerprint; omitted again unless it changed. */
  shown?: Map<string, string>;
}

export type Role = "target" | "principle" | "ancestor" | "dependency" | "full";

export interface ContextItem {
  role: Role;
  id: string;
  path: string;
  line: number;
  /** accepted, unaccepted, unverifiable, proposed (an overlay of the viewing change), spec, or proposed spec. */
  authority: string;
  fingerprint?: string;
  /** Why it is included. */
  why: string;
  text: string;
  tokens: number;
  overBudget?: boolean;
  /** For proposed text that replaces accepted text: what it replaces. */
  replaces?: { id: string; fingerprint: string };
}

export interface Notice {
  type: "unaccepted" | "suspect" | "escalated" | "triage" | "rebase" | "proposed-elsewhere";
  message: string;
  command: string;
}

export interface ContextResult {
  change?: string;
  level: Level;
  /** What the targets were resolved from, for the header. */
  subject: string;
  targets: string[];
  notFound: string[];
  notices: Notice[];
  /** Set when the notices exceeded their share of the budget: counts by type, with the command that lists them. */
  collapsed?: { type: Notice["type"]; count: number; command: string }[];
  items: ContextItem[];
  /** IDs whose governing text the session was already shown at the same fingerprint. */
  shownEarlier: string[];
  supporting: { id: string; tokens: number }[];
  /** For `--index`: navigation entries for the targets. */
  navigation: { id: string; title: string; path: string; tokens: number; authority: string; children: string[] }[];
  /** Open tasks of the change citing the resolved IDs. */
  tasks: { line: number; text: string }[];
  cycles: string[][];
  omitted: { id: string; tokens: number; why: string; command: string }[];
  /** Matches found but not included (search output). */
  more: number;
  complete: boolean;
  budget: { limit: number; used: number };
}

/** Share of the budget reserved for notices before they collapse to counts (design D9). */
const NOTICE_SHARE = 0.2;

const GOVERNING_KINDS = new Set(["governing", "requires"]);
const short = (fingerprint: string | undefined): string | undefined => (fingerprint === undefined ? undefined : fingerprint.replace(/^sha256:/, "").slice(0, 12));

/** The deepest units of a document containing a line, or overlapping a range. */
export function unitsAt(doc: ParsedDocument, from: number, to = from): Unit[] {
  const overlapping = unitsOf(doc).filter((u) => u.range.start <= to && u.range.end >= from);
  // Keep the innermost: drop a unit when another overlapping unit lies inside it.
  return overlapping.filter((u) => !overlapping.some((o) => o !== u && o.range.start >= u.range.start && o.range.end <= u.range.end && (o.range.start > u.range.start || o.range.end < u.range.end)));
}

/** The document at a repository-relative path, in a view. */
export const documentAt = (view: ArchitectureView, path: string): ParsedDocument | undefined => view.set.documents.find((d) => d.path === path);

interface Assembly {
  project: Project;
  view: ArchitectureView;
  change: string | undefined;
  authority: AuthorityReport;
  freshness: FreshnessReport;
  fp: Fingerprinter;
  acceptedFp: Fingerprinter;
}

function docOf(view: ArchitectureView, id: string): ParsedDocument | undefined {
  const unit = view.set.units.get(id);
  return unit === undefined ? undefined : view.set.documents.find((d) => d.path === unit.path);
}

function authorityOf(a: Assembly, id: string): string {
  if (id.startsWith("spec:")) {
    const r = resolveSpecRef(specView(a.project.specs, a.change), id.slice(5));
    const proposed = (r.kind === "requirement" || r.kind === "renamed") && r.requirement.proposedBy !== undefined;
    return proposed ? "proposed spec" : "spec";
  }
  const unit = a.view.set.units.get(id);
  if (unit !== undefined && a.change !== undefined && docOf(a.view, id)?.location.kind === "overlay") return "proposed";
  const u = a.authority.units.get(id);
  if (u === undefined || u.authority.kind === "none") return "accepted";
  return u.authority.kind;
}

/** Where an item's governing text starts. */
function locationOf(a: Assembly, id: string): { path: string; line: number } {
  if (id.startsWith("spec:")) {
    const r = resolveSpecRef(specView(a.project.specs, a.change), id.slice(5));
    if (r.kind === "requirement" || r.kind === "renamed") return { path: r.requirement.path, line: r.requirement.line };
    if (r.kind === "capability") return { path: `openspec/specs/${r.capability.path}/spec.md`, line: 1 };
    return { path: "openspec/specs", line: 1 };
  }
  const unit = a.view.set.units.get(id)!;
  return { path: unit.path, line: unit.governing[0]?.headingLine ?? unit.heading?.line ?? 1 };
}

function item(a: Assembly, role: Role, id: string, why: string): ContextItem {
  const text = role === "full" ? fullText(a, id) : (dependencyText(a.project, a.change, id) ?? "");
  const fingerprint = role === "full" ? undefined : a.fp.dependency(id, CURRENT_NORMALIZER)?.fingerprint;
  const location = locationOf(a, id);
  const result: ContextItem = { role, id, ...location, authority: authorityOf(a, id), why, text, tokens: 0 };
  if (fingerprint !== undefined) result.fingerprint = fingerprint;
  if (result.authority === "proposed" && a.project.architecture.accepted.units.has(id)) {
    const replaced = a.acceptedFp.dependency(id, CURRENT_NORMALIZER)?.fingerprint;
    if (replaced !== undefined) result.replaces = { id, fingerprint: replaced };
  }
  result.tokens = estimateTokens(renderItem(result).join("\n"));
  return result;
}

function fullText(a: Assembly, id: string): string {
  const unit = a.view.set.units.get(id);
  const doc = docOf(a.view, id);
  return unit === undefined || doc === undefined ? "" : linesOf(doc, unit.range);
}

const hasGoverningText = (a: Assembly, id: string): boolean => {
  if (id.startsWith("spec:")) return true;
  const unit = a.view.set.units.get(id);
  return unit !== undefined && (unit.governing.length > 0 || unit.requires.length > 0);
};

/** Governing edges of the view: consumer unit → resolved dependencies, sorted. */
function governingEdges(project: Project, change: string | undefined): Map<string, string[]> {
  const edges = new Map<string, Set<string>>();
  for (const r of project.references.relationshipsIn(change)) {
    if (!GOVERNING_KINDS.has(r.kind) || r.source.kind !== "unit" || r.resolved === undefined) continue;
    const set = edges.get(r.source.id) ?? new Set<string>();
    set.add(r.resolved);
    edges.set(r.source.id, set);
  }
  return new Map([...edges].map(([k, v]) => [k, [...v].sort()]));
}

/** Every principle in the view with governing text: configured IDs and everything below them. */
export function principleIds(project: Project, view: ArchitectureView): string[] {
  const roots = new Set(project.config.principles);
  return [...view.set.units.keys()].filter((id) => roots.has(id) || ancestorsOf(view.set, id).some((x) => roots.has(x))).sort();
}

interface Resolved {
  subject: string;
  targets: string[];
  notFound: string[];
  /** File and search calls show targets (and for a file, ancestors) only, within the hook budget. */
  hook: boolean;
  /** Search output: matches beyond the budget are counted, not missing content. */
  search: boolean;
  explicit: boolean;
  more: number;
}

function resolveTargets(a: Assembly, request: ContextRequest): Resolved {
  const { project, view, change } = a;
  const targets: string[] = [];
  const notFound: string[] = [];
  const add = (id: string): void => {
    if (!targets.includes(id)) targets.push(id);
  };
  const resolveOne = (raw: string): string | undefined => {
    const id = raw.replace(/^§/, "");
    if (id.startsWith("spec:")) {
      const r = resolveSpecRef(specView(project.specs, change), id.slice(5));
      if (r.kind === "requirement" || r.kind === "renamed") return `spec:${r.requirement.capability}/${r.requirement.slug}`;
      if (r.kind === "capability") return `spec:${r.capability.path}`;
      return undefined;
    }
    const r = resolveId(view.set.units, project.architecture.registry, id);
    if (r.kind === "declared") return r.unit.id;
    if (r.kind === "renamed" && r.unit !== undefined) return r.unit.id;
    return undefined;
  };

  if (request.file !== undefined) {
    const doc = documentAt(view, request.file.path);
    for (const u of doc === undefined ? [] : unitsAt(doc, request.file.from, request.file.to)) add(u.id);
    return { subject: `${request.file.path}:${request.file.from}-${request.file.to}`, targets, notFound, hook: true, search: false, explicit: false, more: 0 };
  }
  if (request.hits !== undefined) {
    for (const hit of request.hits) {
      const doc = documentAt(view, hit.path);
      for (const u of doc === undefined ? [] : unitsAt(doc, hit.line)) add(u.id);
    }
    return { subject: `search output (${request.hits.length} lines)`, targets, notFound, hook: true, search: true, explicit: false, more: 0 };
  }
  if (request.ids !== undefined && request.ids.length > 0) {
    for (const raw of request.ids) {
      const id = resolveOne(raw);
      if (id === undefined) notFound.push(raw);
      else add(id);
    }
    return { subject: request.ids.join(", "), targets, notFound, hook: false, search: false, explicit: true, more: 0 };
  }
  if (request.bead !== undefined) {
    const cited = project.references.relationships.filter((r) => r.source.kind === "bead" && r.source.id === request.bead);
    for (const r of cited) {
      if (r.resolved !== undefined) add(r.resolved);
      else notFound.push(r.target.kind === "id" ? r.target.id : `spec:${r.target.ref}`);
    }
    return { subject: `bead ${request.bead}`, targets, notFound, hook: false, search: false, explicit: false, more: 0 };
  }
  if (request.spec !== undefined) {
    const capability = resolveOne(`spec:${request.spec}`);
    if (capability === undefined) return { subject: `spec ${request.spec}`, targets, notFound: [`spec:${request.spec}`], hook: false, search: false, explicit: false, more: 0 };
    const r = resolveSpecRef(specView(project.specs, change), capability.slice(5));
    const requirements = r.kind === "capability" ? [...r.capability.requirements.values()].map((q) => `spec:${q.capability}/${q.slug}`) : [capability];
    for (const id of requirements) add(id);
    // The architecture that governs work on it: units whose governing text cites the capability or its requirements.
    const citing = project.references
      .relationshipsIn(change)
      .filter((x) => GOVERNING_KINDS.has(x.kind) && x.source.kind === "unit" && x.resolved !== undefined && (x.resolved === capability || requirements.includes(x.resolved)))
      .map((x) => (x.source as { id: string }).id);
    for (const id of [...new Set(citing)].sort()) add(id);
    return { subject: `spec ${request.spec}`, targets, notFound, hook: false, search: false, explicit: false, more: 0 };
  }
  if (change !== undefined) {
    const overlays = project.architecture.overlays.get(change)?.documents ?? [];
    for (const id of overlays.flatMap((d) => unitsOf(d).map((u) => u.id)).sort()) add(id);
    for (const task of openTasks(project, change)) for (const c of citationsInText(task.text)) {
      const id = resolveOne(c.target.kind === "id" ? c.target.id : `spec:${c.target.ref}`);
      if (id !== undefined) add(id);
    }
    return { subject: `change ${change}`, targets, notFound, hook: false, search: false, explicit: false, more: 0 };
  }
  return { subject: "(nothing)", targets, notFound, hook: false, search: false, explicit: false, more: 0 };
}

/** Unchecked tasks of a change, with their line numbers. */
export function openTasks(project: Project, change: string): { line: number; text: string }[] {
  const r = project.source.read(`openspec/changes/${change}/tasks.md`);
  if (r.kind !== "ok") return [];
  return r.text.split("\n").flatMap((l, i) => (/^\s*[-*] \[ \] /.test(l) ? [{ line: i + 1, text: l.trim() }] : []));
}

function noticesFor(a: Assembly, shown: Set<string>, subjectArgs: string): Notice[] {
  const notices: Notice[] = [];
  const inView = (r: { change?: string }): boolean => (r.change ?? "") === (a.change ?? "");
  for (const id of [...shown].sort()) {
    if (id.startsWith("spec:")) continue;
    const label = authorityOf(a, id);
    if (label === "unaccepted" || label === "unverifiable") {
      notices.push({ type: "unaccepted", message: `'${id}' is ${label}: its governing text is not the accepted text`, command: "openspec-arch status" });
    }
    const others = a.view.proposals.get(id) ?? [];
    if (others.length > 0) {
      notices.push({
        type: "proposed-elsewhere",
        message: `${others.map((c) => `change '${c}'`).join(" and ")} propose${others.length === 1 ? "s" : ""} revising '${id}'`,
        command: `openspec-arch context ${id} --change ${others[0]}`,
      });
    }
  }
  for (const r of a.freshness.relationships) {
    if (!inView(r) || !shown.has(r.consumer)) continue;
    if (r.status === "suspect") notices.push({ type: "suspect", message: `'${r.consumer}' depends on '${r.dependency}', which needs review since it changed`, command: `openspec-arch review ${r.consumer}${a.change === undefined ? "" : ` --change ${a.change}`}` });
    if (r.status === "escalated") notices.push({ type: "escalated", message: `the review of '${r.consumer}' → '${r.dependency}' was escalated: ${r.record?.reason ?? ""}`, command: `openspec-arch review ${r.consumer}` });
  }
  for (const t of a.freshness.triage) {
    if (!inView(t) || !shown.has(t.principle)) continue;
    notices.push({ type: "triage", message: `principle '${t.principle}' changed; ${t.consumers.length} consumers await triage`, command: `openspec-arch triage ${t.principle}${t.change === undefined ? "" : ` --change ${t.change}`}` });
  }
  if (a.change !== undefined) {
    for (const o of a.authority.overlays) {
      if (o.change !== a.change || (o.base !== "stale" && o.base !== "missing") || !o.ids.some((id) => shown.has(id))) continue;
      notices.push({ type: "rebase", message: `the overlay '${o.path}' needs a rebase`, command: `openspec-arch overlay ${o.ids[0]} --change ${a.change} --rebase` });
    }
  }
  void subjectArgs;
  return notices;
}

const renderNotice = (n: Notice): string => `  ${n.type.padEnd(18)} ${n.message} → ${n.command}`;

/** The heading line and text of an item, as rendered. */
export function renderItem(item: ContextItem): string[] {
  const tags = [item.why, item.authority, ...(item.fingerprint === undefined ? [] : [short(item.fingerprint)!]), ...(item.overBudget === true ? ["over budget"] : [])];
  const head = `── ${item.id}${item.role === "full" ? " (full text)" : ""}  [${tags.join(" · ")}]  ${item.path}:${item.line}`;
  const lines = [head];
  if (item.replaces !== undefined) lines.push(`   replaces accepted ${item.replaces.id} (${short(item.replaces.fingerprint)})`);
  lines.push(item.text === "" ? "   (no governing text)" : item.text, "");
  return lines;
}

/** Assemble context. `fetchArgs` is appended to fetch commands (e.g. `--change c1`). */
export function assembleContext(project: Project, request: ContextRequest): ContextResult {
  const change = request.change;
  const view = project.views.get(change);
  const a: Assembly = {
    project,
    view,
    change,
    authority: computeAuthority(project),
    freshness: computeFreshness(project),
    fp: new Fingerprinter(project, view),
    acceptedFp: new Fingerprinter(project, project.views.get()),
  };
  const level = request.level ?? "contract";
  const resolved = resolveTargets(a, request);
  const limit = request.budget ?? (resolved.hook ? project.config.budgets.hook : project.config.budgets.context);
  const changeArg = change === undefined ? "" : ` --change ${change}`;
  const fetch = (id: string, full = false): string => `openspec-arch context --ids ${id}${full ? " --full" : ""}${changeArg}`;

  // 1. The closure, in fill order: targets, principles, ancestors, dependencies closest first; then full text.
  const mandatory: { id: string; role: Role; why: string }[] = [];
  const seen = new Set<string>();
  const push = (id: string, role: Role, why: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    mandatory.push({ id, role, why });
  };
  for (const id of resolved.targets) push(id, "target", resolved.explicit ? "requested" : `target of ${resolved.subject}`);
  const unitTargets = resolved.targets.filter((id) => !id.startsWith("spec:"));
  if (!resolved.hook) for (const id of principleIds(project, view)) if (hasGoverningText(a, id)) push(id, "principle", "principle");
  const ancestors = new Map<string, { distance: number; of: string }>();
  for (const id of resolved.search ? [] : unitTargets) {
    ancestorsOf(view.set, id).forEach((x, i) => {
      const prior = ancestors.get(x);
      if (prior === undefined || i + 1 < prior.distance) ancestors.set(x, { distance: i + 1, of: id });
    });
  }
  for (const [id, { of }] of [...ancestors].sort(([x, p], [y, q]) => p.distance - q.distance || (x < y ? -1 : 1))) {
    if (hasGoverningText(a, id)) push(id, "ancestor", `ancestor of ${of}`);
  }
  const edges = governingEdges(project, change);
  const closureEdges: [string, string][] = [];
  if (!resolved.hook) {
    // Breadth-first from the targets: each node once, at its shortest distance; ties by ID.
    const distance = new Map<string, { d: number; via: string }>(unitTargets.map((t) => [t, { d: 0, via: t }]));
    let frontier = [...unitTargets];
    for (let d = 1; frontier.length > 0; d++) {
      const next = new Map<string, string>();
      for (const node of frontier) {
        for (const dep of edges.get(node) ?? []) {
          closureEdges.push([node, dep]);
          if (distance.has(dep)) continue;
          if (!next.has(dep) || node < next.get(dep)!) next.set(dep, node);
        }
      }
      const layer = [...next.keys()].sort();
      for (const dep of layer) {
        distance.set(dep, { d, via: next.get(dep)! });
        push(dep, "dependency", d === 1 ? `governing dependency of ${next.get(dep)}` : `governing dependency of ${next.get(dep)} (distance ${d})`);
      }
      frontier = layer.filter((x) => !x.startsWith("spec:"));
    }
  }
  const cycles = findCycles(closureEdges);
  if (level === "full") for (const id of unitTargets) mandatory.push({ id, role: "full", why: "requested full text" });

  // 2. Notices about everything in the closure.
  const shownIds = new Set(mandatory.map((m) => m.id));
  const notices = noticesFor(a, shownIds, resolved.subject);
  let noticeTokens = estimateTokens(notices.map(renderNotice).join("\n"));
  let collapsed: ContextResult["collapsed"];
  if (noticeTokens > limit * NOTICE_SHARE) {
    const counts = new Map<Notice["type"], number>();
    for (const n of notices) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
    const listing = request.ids !== undefined && request.ids.length > 0 ? `openspec-arch context --ids ${request.ids.join(",")}${changeArg} --notices` : "openspec-arch status";
    collapsed = [...counts].map(([type, count]) => ({ type, count, command: listing })).sort((x, y) => (x.type < y.type ? -1 : 1));
    noticeTokens = estimateTokens(collapsed.map((c) => `  ${c.type}: ${c.count} → ${c.command}`).join("\n"));
  }

  // 3. Fill: whole slices until the next doesn't fit. The first explicitly requested slice always goes in.
  const result: ContextResult = {
    ...(change === undefined ? {} : { change }),
    level,
    subject: resolved.subject,
    targets: resolved.targets,
    notFound: resolved.notFound,
    notices: collapsed === undefined ? notices : [],
    ...(collapsed === undefined ? {} : { collapsed }),
    items: [],
    shownEarlier: [],
    supporting: [],
    navigation: [],
    tasks: [],
    cycles,
    omitted: [],
    more: 0,
    complete: true,
    budget: { limit, used: noticeTokens },
  };
  if (level === "index") {
    result.navigation = unitTargets.map((id) => navigationEntry(a, id));
    result.budget.used += estimateTokens(JSON.stringify(result.navigation));
    return result;
  }
  let full = false;
  for (const m of mandatory) {
    const it = item(a, m.role, m.id, m.why);
    if (m.role !== "full" && it.fingerprint !== undefined && request.shown?.get(m.id) === it.fingerprint) {
      result.shownEarlier.push(m.id);
      continue;
    }
    const first = resolved.explicit && result.items.length === 0 && m.role === "target";
    if (!full && (result.budget.used + it.tokens <= limit || first)) {
      if (result.budget.used + it.tokens > limit) it.overBudget = true;
      result.items.push(it);
      result.budget.used += it.tokens;
      continue;
    }
    full = true;
    result.omitted.push({ id: m.id, tokens: it.tokens, why: m.why, command: fetch(m.id, m.role === "full") });
  }
  if (resolved.search) {
    // Search context: every match is listed; those whose text doesn't fit are counted, not missing content.
    result.more = result.omitted.length;
  }
  result.complete = resolved.search || result.omitted.length === 0;

  // Supporting references: listed by ID and size only.
  const supporting = new Set<string>();
  for (const r of project.references.relationshipsIn(change) as ResolvedRelationship[]) {
    if (r.kind !== "supporting" || r.source.kind !== "unit" || !unitTargets.includes(r.source.id) || r.resolved === undefined || r.resolved.startsWith("spec:")) continue;
    if (!shownIds.has(r.resolved)) supporting.add(r.resolved);
  }
  result.supporting = [...supporting].sort().map((id) => ({ id, tokens: estimateTokens(fullText(a, id)) }));
  if (change !== undefined) {
    result.tasks = openTasks(project, change).filter((t) => citationsInText(t.text).some((c) => c.target.kind === "id" && shownIds.has(c.target.id)));
  }
  result.budget.used += estimateTokens([...result.supporting.map((s) => s.id), ...result.tasks.map((t) => t.text)].join("\n"));
  return result;
}

/** A navigation entry: title, path, size, authority and direct children. */
export function navigationEntry(a: { project: Project; view: ArchitectureView; authority: AuthorityReport; change?: string | undefined }, id: string) {
  const unit = a.view.set.units.get(id)!;
  const doc = a.view.set.documents.find((d) => d.path === unit.path)!;
  const children = [...a.view.set.parents].filter(([, parent]) => parent === id).map(([child]) => child).sort();
  const authority = a.change !== undefined && doc.location.kind === "overlay" ? "proposed" : (() => {
    const u = a.authority.units.get(id);
    return u === undefined || u.authority.kind === "none" ? "accepted" : u.authority.kind;
  })();
  return { id, title: unit.heading?.text ?? doc.title ?? id, path: `${unit.path}:${unit.heading?.line ?? 1}`, tokens: estimateTokens(linesOf(doc, unit.range)), authority, children };
}

/** The text of a context result. */
export function renderContext(result: ContextResult): string {
  const lines = [`Context for ${result.subject}${result.change === undefined ? "" : ` in change ${result.change}`} (${result.level}; budget ${result.budget.limit} tokens)`];
  if (result.notFound.length > 0) lines.push("", `Not found: ${result.notFound.join(", ")}`);
  if (result.collapsed !== undefined) {
    lines.push("", "Notices (too many to show; counts by type):", ...result.collapsed.map((c) => `  ${c.type}: ${c.count} → ${c.command}`));
  } else if (result.notices.length > 0) {
    lines.push("", `Notices (${result.notices.length}):`, ...result.notices.map(renderNotice));
  }
  if (result.subject.startsWith("search output") && result.targets.length > 0) lines.push("", `Matches (${result.targets.length}): ${result.targets.join(", ")}`);
  if (result.level === "index") {
    lines.push("");
    for (const n of result.navigation) {
      lines.push(`${n.id}  ${n.title}  ${n.path}  ~${n.tokens} tokens  ${n.authority}`);
      if (n.children.length > 0) lines.push(`  children: ${n.children.join(", ")}`);
    }
    return `${lines.join("\n")}\n`;
  }
  lines.push("");
  for (const it of result.items) lines.push(...renderItem(it));
  if (result.shownEarlier.length > 0) lines.push(`Shown earlier in this session, unchanged: ${result.shownEarlier.join(", ")}`, "");
  if (result.tasks.length > 0) lines.push(`Open tasks of change ${result.change} citing these IDs:`, ...result.tasks.map((t) => `  tasks.md:${t.line}  ${t.text}`), "");
  if (result.supporting.length > 0) lines.push(`Supporting references (not included): ${result.supporting.map((s) => `${s.id} (~${s.tokens} tokens)`).join(", ")}`, "");
  if (result.cycles.length > 0) lines.push(`Dependency cycles: ${result.cycles.map((c) => [...c, c[0]].join(" → ")).join("; ")}`, "");
  if (result.omitted.length > 0) {
    if (result.more > 0) {
      lines.push(`${result.more} more matches not included: ${result.omitted.map((o) => o.id).join(", ")}`, `Fetch one with: ${result.omitted[0]!.command}`, "");
    } else {
      lines.push("Omitted (mandatory):", ...result.omitted.map((o) => `  ${o.id}  ~${o.tokens} tokens  ${o.why} → ${o.command}`), "");
    }
  }
  lines.push(`Used ~${result.budget.used} of ${result.budget.limit} tokens; ${result.complete ? "complete" : "incomplete: fetch the omitted content before relying on this"}.`);
  return `${lines.join("\n")}\n`;
}

export type { Unit };
