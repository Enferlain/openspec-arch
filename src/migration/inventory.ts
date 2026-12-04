/**
 * `migrate inventory` (spec: architecture-migration, inventory, no dropped
 * obligations, memory migration candidates): what existing design text holds,
 * what cites it, and what of it the architecture doesn't account for yet.
 * Read-only.
 */
import { readAcceptance } from "../authority/records.js";
import type { Bead, MemoriesRead } from "../integrations/beads/index.js";
import type { Project } from "../model/project.js";
import { citationsInText } from "../references/index.js";
import { estimateTokens } from "../validation/index.js";
import { candidatesOf, citationsOf, filesToScan, legacyPattern, scanLegacy, type CitingKind, type LegacyCitation } from "./legacy.js";

/** A heading starting with a historical identifier: `D19. Title`, `ADR-7: Title`, `R3 Title`. */
export const DEFAULT_IDENTIFIER = /^([A-Z]{1,4}-?\d+[a-z]?)(?=[.:)\s]|$)/;

export interface Heading {
  path: string;
  line: number;
  depth: number;
  text: string;
  /** Lines from the heading to the next heading of the same or a higher level. */
  lines: number;
  tokens: number;
  identifier?: string;
  /** How the architecture accounts for it; absent when nothing does. */
  mapped?: string;
  /** The architecture IDs that account for it. */
  ids?: string[];
}

export interface MemoryCandidate {
  key: string;
  content: string;
  /** Historical identifiers and `§id` citations in it. */
  cites: string[];
  /** Weaker signals: dotted architecture IDs written without `§`, and source heading titles it repeats. */
  mentions: string[];
  /** Architecture IDs the memory's rule could move to, or `(unmapped …)`. */
  candidates: string[];
}

export interface IdentifierEntry {
  identifier: string;
  declared: { path: string; line: number; text: string; lines: number; tokens: number }[];
  /** Architecture IDs it maps to in ids.yaml `legacy`. */
  candidates: string[];
  citations: LegacyCitation[];
}

export interface Inventory {
  sources: { path: string; lines: number; tokens: number; headings: number }[];
  headings: Heading[];
  identifiers: IdentifierEntry[];
  unmapped: Heading[];
  /** Memories that cite or mention what the sources or the architecture hold, and how many others there are. */
  memories: { candidates: MemoryCandidate[]; unmatched: number } | { unavailable: string };
  searched: string;
  beads: { read: number } | { unavailable: string };
  missing: string[];
}

/** Headings of a Markdown text (ATX and setext), outside front matter and fenced code. */
function headingsOf(path: string, text: string, identifier: RegExp): Heading[] {
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  const found: { line: number; depth: number; text: string }[] = [];
  let fence: string | undefined;
  let i = 0;
  if (lines[0] === "---") {
    const close = lines.findIndex((l, n) => n > 0 && (l === "---" || l === "..."));
    if (close > 0) i = close + 1;
  }
  for (; i < lines.length; i++) {
    const l = lines[i]!;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l);
    if (fence !== undefined) {
      // Only a bare fence of the same kind, at least as long, closes it.
      if (f !== null && f[1]![0] === fence[0] && f[1]!.length >= fence.length && /^ {0,3}[`~]+\s*$/.test(l)) fence = undefined;
      continue;
    }
    if (f !== null) {
      fence = f[1]!;
      continue;
    }
    const h = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/.exec(l);
    if (h !== null && (h[2] ?? "") !== "") {
      found.push({ line: i + 1, depth: h[1]!.length, text: h[2]! });
      continue;
    }
    // Setext: a paragraph line underlined with = (level 1) or - (level 2).
    const next = lines[i + 1];
    if (next !== undefined && l.trim() !== "" && !/^ {0,3}([-*_]\s*){3,}$/.test(l) && /^ {0,3}(=+|-+)\s*$/.test(next) && (i === 0 || lines[i - 1]!.trim() === "" || /^ {0,3}#/.test(lines[i - 1]!))) {
      found.push({ line: i + 1, depth: next.trim().startsWith("=") ? 1 : 2, text: l.trim() });
      i++;
    }
  }
  const total = lineCount(text);
  return found.map((h, n) => {
    const after = found.slice(n + 1).find((x) => x.depth <= h.depth);
    const end = after === undefined ? total : after.line - 1;
    const body = lines.slice(h.line - 1, end).join("\n");
    const m = identifier.exec(h.text);
    return { path, line: h.line, depth: h.depth, text: h.text, lines: end - h.line + 1, tokens: estimateTokens(body), ...(m?.[1] === undefined ? {} : { identifier: m[1] }) };
  });
}

/** Lines in a text, not counting the empty one after a final newline. */
export const lineCount = (text: string): number => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

const normalize = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export interface InventoryInput {
  project: Project;
  paths: string[];
  identifier?: RegExp;
  beads?: Bead[];
  memories?: MemoriesRead;
}

export function inventory(input: InventoryInput): Inventory {
  const { project } = input;
  const identifier = input.identifier ?? DEFAULT_IDENTIFIER;
  const sources: Inventory["sources"] = [];
  const headings: Heading[] = [];
  const missing: string[] = [];
  for (const path of input.paths) {
    const r = project.source.read(path);
    if (r.kind !== "ok") {
      missing.push(path);
      continue;
    }
    const hs = headingsOf(path, r.text, identifier);
    headings.push(...hs);
    sources.push({ path, lines: lineCount(r.text), tokens: estimateTokens(r.text), headings: hs.length });
  }

  // What the architecture already accounts for: legacy entries, imported baselines' source ranges, and sections with the same title.
  const registry = project.architecture.registry;
  const imported = [...readAcceptance(project.source).records.values()].flatMap((rec) => {
    const p = rec.accepted.provenance;
    const range = /^(\d+)-(\d+)$/.exec(p?.["lines"] ?? "");
    return p?.["source"] === undefined || range === null ? [] : [{ id: rec.id, path: p["source"], from: Number(range[1]), to: Number(range[2]) }];
  });
  const titles = new Map<string, string>();
  const view = project.views.get().set;
  for (const u of view.units.values()) {
    const doc = view.documents.find((d) => d.path === u.path);
    // A section by its heading; a document by its title, or its first level-1 heading.
    const t = u.heading?.text ?? doc?.title ?? (doc === undefined ? undefined : /^# +(.+?)\s*$/m.exec(doc.source)?.[1]);
    if (t !== undefined && !titles.has(normalize(t))) titles.set(normalize(t), u.id);
  }
  const strip = (h: Heading): string => (h.identifier === undefined ? h.text : h.text.slice(h.identifier.length).replace(/^[.:)\s—-]+/, ""));
  for (const h of headings) {
    if (h.identifier !== undefined && registry.legacy.has(h.identifier)) {
      h.ids = registry.legacy.get(h.identifier)!;
      h.mapped = `legacy ${h.identifier} → ${h.ids.join(", ")}`;
      continue;
    }
    // A heading the imported lines include (not one whose section merely overlaps them, like the file's title).
    const extracts = imported.filter((x) => x.path === h.path && x.from <= h.line && h.line <= x.to);
    if (extracts.length > 0) {
      const ranges = [...new Set(extracts.map((x) => `${x.path}:${x.from}-${x.to}`))];
      h.ids = [...new Set(extracts.map((x) => x.id))].sort();
      h.mapped = `imported as ${h.ids.join(", ")} (${ranges.join(", ")})`;
      continue;
    }
    const titled = titles.get(normalize(strip(h)));
    // Weak: a title says nothing about content ("Context" matches any Context). It counts, but says so, and covers no nested heading.
    if (titled !== undefined) {
      h.ids = [titled];
      h.mapped = `same title as ${titled} (check it holds this content)`;
    }
  }
  // A heading inside a mapped section is accounted for by it.
  for (const h of headings) {
    if (h.mapped !== undefined) continue;
    const outer = headings.find((o) => o !== h && o.path === h.path && o.mapped !== undefined && !o.mapped.startsWith("same title") && !o.mapped.startsWith("within") && o.depth < h.depth && o.line < h.line && o.line + o.lines - 1 >= h.line);
    if (outer !== undefined) {
      h.ids = outer.ids ?? [];
      h.mapped = `within ${outer.identifier ?? `"${outer.text}"`} (${outer.path}:${outer.line})`;
    }
  }

  // Identifiers: where each is declared, what it maps to, and every place it is cited.
  const keys = [...new Set(headings.flatMap((h) => (h.identifier === undefined ? [] : [h.identifier])))].sort(byIdentifier);
  const scan = filesToScan(project);
  const citations = scanLegacy(project, keys, input.beads ?? [], scan.files).filter((c) => !c.declaration);
  const identifiers: IdentifierEntry[] = keys.map((key) => ({
    identifier: key,
    declared: headings.filter((h) => h.identifier === key).map((h) => ({ path: h.path, line: h.line, text: h.text, lines: h.lines, tokens: h.tokens })),
    candidates: candidatesOf(project, key),
    citations: citations.filter((c) => c.key === key),
  }));

  // Memories that cite (a historical identifier, a §id) or mention (a dotted ID without §, a source heading's
  // title) what migration covers: candidates to move into architecture. The rest are counted, not dropped.
  let memories: Inventory["memories"];
  if (input.memories === undefined || input.memories.kind !== "ok") memories = { unavailable: input.memories === undefined ? "not read" : input.memories.reason };
  else {
    const legacy = legacyPattern([...new Set([...keys, ...registry.legacy.keys()])]);
    // Only dotted IDs: a plain one like `principles` is an ordinary word.
    const dotted = legacyPattern([...view.units.keys()].filter((id) => id.includes(".")));
    // Titles of two words or more: "Context" or "Publication" says too little.
    const titled = headings.map((h) => ({ h, title: normalize(strip(h)) })).filter((t) => t.title.split(" ").length >= 2);
    const unmapped = (what: string): string => `(unmapped ${what})`;
    const candidates: MemoryCandidate[] = [];
    for (const m of input.memories.memories) {
      const keysCited = legacy === undefined ? [] : [...new Set(citationsOf(m.content, legacy, `memory:${m.key}`, "other").map((c) => c.key))];
      const ids = [...new Set(citationsInText(m.content, 1, 0).map((c) => (c.target.kind === "id" ? c.target.id : `spec:${c.target.ref}`)))];
      const bare = dotted === undefined ? [] : [...new Set(citationsOf(m.content, dotted, `memory:${m.key}`, "other").map((c) => c.key))].filter((id) => !ids.includes(id));
      const text = ` ${normalize(m.content)} `;
      const titles = titled.filter((t) => text.includes(` ${t.title} `));
      if (keysCited.length + ids.length + bare.length + titles.length === 0) continue;
      candidates.push({
        key: m.key,
        content: m.content,
        cites: [...keysCited, ...ids.map((i) => `§${i}`)],
        mentions: [...bare, ...titles.map((t) => `"${strip(t.h)}" (${t.h.path}:${t.h.line})`)],
        candidates: [
          ...new Set([
            ...keysCited.flatMap((k) => (candidatesOf(project, k).length > 0 ? candidatesOf(project, k) : [unmapped(k)])),
            ...ids,
            ...bare,
            ...titles.flatMap((t) => (t.h.ids !== undefined && t.h.ids.length > 0 ? t.h.ids : [unmapped(`${t.h.path}:${t.h.line}`)])),
          ]),
        ],
      });
    }
    memories = { candidates, unmatched: input.memories.memories.length - candidates.length };
  }

  return {
    sources,
    headings,
    identifiers,
    unmapped: headings.filter((h) => h.mapped === undefined),
    memories,
    searched: scan.listing,
    beads: input.beads === undefined ? { unavailable: "not read" } : { read: input.beads.length },
    missing,
  };
}

/** D2 before D10. */
function byIdentifier(a: string, b: string): number {
  const pa = /^(.*?)(\d+)(.*)$/.exec(a);
  const pb = /^(.*?)(\d+)(.*)$/.exec(b);
  if (pa !== null && pb !== null && pa[1] === pb[1]) return Number(pa[2]) - Number(pb[2]) || (pa[3]! < pb[3]! ? -1 : pa[3]! > pb[3]! ? 1 : 0);
  return a < b ? -1 : a > b ? 1 : 0;
}

const count = (cs: LegacyCitation[]): string => {
  const by = new Map<CitingKind, number>();
  for (const c of cs) by.set(c.kind, (by.get(c.kind) ?? 0) + 1);
  return [...by].map(([k, n]) => `${k} ${n}`).join(", ");
};

export function renderInventory(inv: Inventory): string {
  const lines = [`Inventory of ${inv.sources.length} source${inv.sources.length === 1 ? "" : "s"} (read-only; nothing was changed):`];
  for (const s of inv.sources) lines.push(`  ${s.path}  ${s.lines} lines, ~${s.tokens} tokens, ${s.headings} headings`);
  for (const m of inv.missing) lines.push(`  ${m}  not found`);
  lines.push("", `Historical identifiers (${inv.identifiers.length}):`);
  for (const id of inv.identifiers) {
    const where = id.declared.map((d) => `${d.path}:${d.line}  ${d.lines} lines ~${d.tokens} tokens`).join("; ");
    lines.push(`  ${id.identifier}  ${id.declared[0]?.text ?? ""}  ${where}  ${id.candidates.length === 0 ? "unmapped" : `→ ${id.candidates.join(", ")}`}`);
    if (id.declared.length > 1) lines.push(`    declared in ${id.declared.length} places: citations can't tell which is meant`);
    lines.push(`    cited ${id.citations.length} time${id.citations.length === 1 ? "" : "s"}${id.citations.length === 0 ? "" : ` (${count(id.citations)}):`}`);
    for (const c of id.citations) lines.push(`      ${c.path}${c.path.startsWith("bead:") ? "" : `:${c.line}`}  ${c.text.length > 100 ? `${c.text.slice(0, 97)}…` : c.text}`);
  }
  lines.push("", `Headings (${inv.headings.length}):`);
  for (const h of inv.headings) lines.push(`  ${h.path}:${h.line}  ${"#".repeat(h.depth)} ${h.text}  ${h.lines} lines ~${h.tokens} tokens${h.mapped === undefined ? "" : `  [${h.mapped}]`}`);
  lines.push("", `Unmapped (${inv.unmapped.length}): no legacy entry in ids.yaml, no imported baseline from its lines, no section of the same title:`);
  for (const h of inv.unmapped) lines.push(`  ${h.identifier === undefined ? "" : `${h.identifier}  `}${h.path}:${h.line}  ${"#".repeat(h.depth)} ${h.text}`);
  if ("unavailable" in inv.memories) lines.push("", `Memory candidates: not checked (${inv.memories.unavailable})`);
  else {
    const mem = inv.memories;
    lines.push("", `Memory candidates (${mem.candidates.length}): Beads memories citing or mentioning design or architecture. Move the rule into architecture and shrink the memory to its incident and a citation:`);
    for (const m of mem.candidates) {
      const what = [...(m.cites.length === 0 ? [] : [`cites ${m.cites.join(", ")}`]), ...(m.mentions.length === 0 ? [] : [`mentions ${m.mentions.join(", ")}`])].join("; ");
      lines.push(`  ${m.key}: ${what} → candidate for ${m.candidates.join(", ")}`);
    }
    if (mem.unmatched > 0) lines.push(`  ${mem.unmatched} other ${mem.unmatched === 1 ? "memory cites" : "memories cite"} or ${mem.unmatched === 1 ? "mentions" : "mention"} nothing here; one may still restate a rule: review them with bd memories`);
  }
  lines.push("", `Citations searched in ${inv.searched}; beads ${"read" in inv.beads ? `${inv.beads.read} read live` : `not checked (${inv.beads.unavailable})`}.`);
  return lines.join("\n");
}
