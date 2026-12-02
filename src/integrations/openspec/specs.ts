import { diagnostic, type Diagnostic } from "../../diagnostics.js";
import { requirementFingerprint } from "../../fingerprints/index.js";
import type { FileSource, ReadFailure } from "../git/file-source.js";

/**
 * OpenSpec specs read from the snapshot's files in OpenSpec's documented
 * format, never through the live CLI (spec: openspec-integration, OpenSpec
 * read from its documented files; design D10). The header rules follow
 * OpenSpec 2.2.0: headers inside code fences are ignored, a heading's closing
 * `#` run is not part of its title, and requirement names match
 * case-sensitively. A contract test compares this parser with
 * `openspec show --json`.
 */

export const SPECS_DIR = "openspec/specs";
const CHANGES_DIR = "openspec/changes";

export interface Requirement {
  capability: string;
  name: string;
  slug: string;
  /** The whole block, from `### Requirement:` through its scenarios. */
  block: string;
  path: string;
  line: number;
  /** Set when the requirement comes from a change's delta rather than a main spec. */
  proposedBy?: string;
}

export interface Capability {
  path: string;
  /** Requirements by name, in document order. */
  requirements: Map<string, Requirement>;
}

export type SpecSet = Map<string, Capability>;

export interface RenamePair {
  from: string;
  to: string;
}

export interface Delta {
  change: string;
  capability: string;
  path: string;
  added: Requirement[];
  modified: Requirement[];
  removed: string[];
  renamed: RenamePair[];
}

export interface ArchivedRename extends RenamePair {
  capability: string;
  /** Archive directory name; archives are ordered by it. */
  archive: string;
}

export interface SpecSnapshot {
  main: SpecSet;
  /** Active changes' deltas, by change. */
  deltas: Map<string, Delta[]>;
  /** RENAMED pairs from archived changes, oldest archive first. */
  archivedRenames: ArchivedRename[];
  unread: ReadFailure[];
  diagnostics: Diagnostic[];
}

export function requirementSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const REQUIREMENT_HEADER = /^###\s*Requirement:\s*(.+?)\s*$/i;
const REQUIREMENTS_SECTION = /^##\s+Requirements(?:[ \t]+#+)?\s*$/i;
const TOP_LEVEL = /^##\s+/;

const stripClosing = (title: string): string => title.replace(/[ \t]+#+[ \t]*$/, "").trim();

/**
 * Lines inside fenced code blocks, including the fence lines. Mirrors
 * OpenSpec 2.2.0's `buildCodeFenceMask`: any indentation, a backtick opener
 * whose info string contains a backtick is inline code rather than a fence,
 * and a closing fence has nothing after it.
 */
function fenceMask(lines: string[]): boolean[] {
  const mask: boolean[] = [];
  let open: { marker: string; length: number } | undefined;
  for (const line of lines) {
    if (open === undefined) {
      const m = /^\s*(`{3,}|~{3,})(.*)/.exec(line);
      if (m !== null && !(m[1]![0] === "`" && m[2]!.includes("`"))) {
        open = { marker: m[1]![0]!, length: m[1]!.length };
        mask.push(true);
      } else {
        mask.push(false);
      }
      continue;
    }
    mask.push(true);
    const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
    if (close !== null && close[1]![0] === open.marker && close[1]!.length >= open.length) open = undefined;
  }
  return mask;
}

interface Block {
  name: string;
  block: string;
  line: number;
}

/** Requirement blocks between `from` and `to` (line indexes). */
function blocksIn(lines: string[], mask: boolean[], from: number, to: number): Block[] {
  const blocks: Block[] = [];
  let i = from;
  while (i < to) {
    const m = mask[i] ? null : REQUIREMENT_HEADER.exec(lines[i]!);
    if (m === null) {
      i++;
      continue;
    }
    const start = i;
    i++;
    while (i < to && (mask[i] || (!REQUIREMENT_HEADER.test(lines[i]!) && !TOP_LEVEL.test(lines[i]!)))) i++;
    blocks.push({ name: stripClosing(m[1]!), block: lines.slice(start, i).join("\n").trimEnd(), line: start + 1 });
  }
  return blocks;
}

/** Normalize like OpenSpec: strip a UTF-8 BOM and convert CRLF/CR line endings. */
function splitLines(text: string): string[] {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
}

export function parseMainSpec(capability: string, path: string, text: string): { capability: Capability; diagnostics: Diagnostic[] } {
  const lines = splitLines(text);
  const mask = fenceMask(lines);
  const header = lines.findIndex((l, i) => !mask[i] && REQUIREMENTS_SECTION.test(l));
  const requirements = new Map<string, Requirement>();
  const diagnostics: Diagnostic[] = [];
  if (header !== -1) {
    let end = lines.length;
    for (let i = header + 1; i < lines.length; i++) {
      if (!mask[i] && TOP_LEVEL.test(lines[i]!)) {
        end = i;
        break;
      }
    }
    for (const b of blocksIn(lines, mask, header + 1, end)) {
      if (requirements.has(b.name)) {
        diagnostics.push(diagnostic("duplicate-requirement", "error", `capability '${capability}' has two requirements named '${b.name}'`, path, { line: b.line }));
        continue;
      }
      requirements.set(b.name, { capability, name: b.name, slug: requirementSlug(b.name), block: b.block, path, line: b.line });
    }
  }
  return { capability: { path: capability, requirements }, diagnostics };
}

const SECTION_TITLES = ["added requirements", "modified requirements", "removed requirements", "renamed requirements"] as const;

export function parseDelta(change: string, capability: string, path: string, text: string): Delta {
  const lines = splitLines(text);
  const mask = fenceMask(lines);
  const delta: Delta = { change, capability, path, added: [], modified: [], removed: [], renamed: [] };
  const sections: { title: string; from: number; to: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (mask[i] || !TOP_LEVEL.test(lines[i]!)) continue;
    if (sections.length > 0) sections[sections.length - 1]!.to = i;
    sections.push({ title: stripClosing(lines[i]!.replace(TOP_LEVEL, "")).toLowerCase(), from: i + 1, to: lines.length });
  }
  const toRequirement = (b: Block): Requirement => ({
    capability,
    name: b.name,
    slug: requirementSlug(b.name),
    block: b.block,
    path,
    line: b.line,
    proposedBy: change,
  });
  for (const s of sections) {
    if (!(SECTION_TITLES as readonly string[]).includes(s.title)) continue;
    if (s.title === "added requirements") delta.added.push(...blocksIn(lines, mask, s.from, s.to).map(toRequirement));
    if (s.title === "modified requirements") delta.modified.push(...blocksIn(lines, mask, s.from, s.to).map(toRequirement));
    if (s.title === "removed requirements") {
      for (let i = s.from; i < s.to; i++) {
        if (mask[i]) continue;
        const m = REQUIREMENT_HEADER.exec(lines[i]!) ?? /^\s*[-*+]\s*`?###\s*Requirement:\s*(.+?)`?\s*$/.exec(lines[i]!);
        if (m !== null) delta.removed.push(stripClosing(m[1]!));
      }
    }
    if (s.title === "renamed requirements") {
      let pending: string | undefined;
      for (let i = s.from; i < s.to; i++) {
        if (mask[i]) continue;
        const from = /^\s*[-*+]?\s*FROM:\s*`?###\s*Requirement:\s*(.+?)`?\s*$/.exec(lines[i]!);
        const to = /^\s*[-*+]?\s*TO:\s*`?###\s*Requirement:\s*(.+?)`?\s*$/.exec(lines[i]!);
        if (from !== null) pending = stripClosing(from[1]!);
        else if (to !== null && pending !== undefined) {
          delta.renamed.push({ from: pending, to: stripClosing(to[1]!) });
          pending = undefined;
        }
      }
    }
  }
  return delta;
}

function cloneSet(set: SpecSet): SpecSet {
  const copy: SpecSet = new Map();
  for (const [path, cap] of set) copy.set(path, { path, requirements: new Map(cap.requirements) });
  return copy;
}

/**
 * The specs as they are after a change's deltas are synchronized, in
 * OpenSpec's order: RENAMED, REMOVED, MODIFIED, ADDED. Also returns what the
 * change removed and renamed, for resolution inside the change.
 */
export function applyDeltas(
  main: SpecSet,
  deltas: Delta[],
): { specs: SpecSet; removed: Map<string, Set<string>>; renamed: Map<string, RenamePair[]>; diagnostics: Diagnostic[] } {
  const specs = cloneSet(main);
  const removed = new Map<string, Set<string>>();
  const renamed = new Map<string, RenamePair[]>();
  const diagnostics: Diagnostic[] = [];
  for (const delta of deltas) {
    let cap = specs.get(delta.capability);
    if (cap === undefined) {
      cap = { path: delta.capability, requirements: new Map() };
      specs.set(delta.capability, cap);
    }
    // OpenSpec can synchronize a change's deltas into the main specs before
    // the change is archived. A delta whose effect is already there is a
    // normal state, not a conflict; only impossible operations are errors.
    const conflict = (message: string): void => void diagnostics.push(diagnostic("delta-conflict", "error", message, delta.path));
    const outOfSync = (message: string): void => void diagnostics.push(diagnostic("delta-out-of-sync", "warning", message, delta.path));
    const same = (a: Requirement, b: Requirement): boolean => requirementFingerprint(a).value === requirementFingerprint(b).value;
    for (const pair of delta.renamed) {
      const from = cap.requirements.get(pair.from);
      const to = cap.requirements.get(pair.to);
      if (from !== undefined && to !== undefined) {
        conflict(`RENAMED target '${pair.to}' already exists in '${delta.capability}' next to '${pair.from}'`);
        continue;
      }
      if (from === undefined && to === undefined) {
        conflict(`RENAMED names '${pair.from}', which '${delta.capability}' does not have`);
        continue;
      }
      if (from !== undefined) {
        cap.requirements.delete(pair.from);
        cap.requirements.set(pair.to, { ...from, name: pair.to, slug: requirementSlug(pair.to), proposedBy: delta.change });
      }
      // Applied now, or already synchronized: either way the change renamed it.
      renamed.set(delta.capability, [...(renamed.get(delta.capability) ?? []), pair]);
    }
    for (const name of delta.removed) {
      // Absent already: removed by an earlier synchronization.
      cap.requirements.delete(name);
      const set = removed.get(delta.capability) ?? new Set<string>();
      set.add(name);
      removed.set(delta.capability, set);
    }
    for (const req of delta.modified) {
      if (!cap.requirements.has(req.name)) {
        conflict(`MODIFIED names '${req.name}', which '${delta.capability}' does not have${delta.renamed.some((r) => r.from === req.name) ? " (after RENAMED, MODIFIED must use the new name)" : ""}`);
        continue;
      }
      cap.requirements.set(req.name, req);
    }
    for (const req of delta.added) {
      const existing = cap.requirements.get(req.name);
      if (existing !== undefined && existing.proposedBy === undefined && !same(existing, req)) {
        outOfSync(`ADDED '${req.name}' differs from the synchronized requirement in '${delta.capability}'; synchronize the change again`);
      } else if (existing !== undefined && existing.proposedBy !== undefined) {
        conflict(`ADDED names '${req.name}', which this change already adds or renames to in '${delta.capability}'`);
        continue;
      }
      cap.requirements.set(req.name, existing !== undefined && same(existing, req) ? existing : req);
    }
  }
  return { specs, removed, renamed, diagnostics };
}

/** Slug collisions within each capability of a spec set. */
export function slugCollisions(specs: SpecSet): Diagnostic[] {
  const result: Diagnostic[] = [];
  for (const cap of specs.values()) {
    const bySlug = new Map<string, Requirement[]>();
    for (const req of cap.requirements.values()) bySlug.set(req.slug, [...(bySlug.get(req.slug) ?? []), req]);
    for (const [slug, reqs] of bySlug) {
      if (reqs.length < 2) continue;
      result.push(
        diagnostic(
          "spec-slug-collision",
          "error",
          `requirements ${reqs.map((r) => `'${r.name}'`).join(" and ")} in '${cap.path}' share the slug '${slug}'`,
          reqs[0]!.path,
          { line: reqs[0]!.line },
        ),
      );
    }
  }
  return result;
}

export function readSpecs(source: FileSource): SpecSnapshot {
  const unread: ReadFailure[] = [];
  const diagnostics: Diagnostic[] = [];
  const read = (path: string): string | undefined => {
    const r = source.read(path);
    if (r.kind === "error") unread.push({ path, message: r.message });
    return r.kind === "ok" ? r.text : undefined;
  };

  const main: SpecSet = new Map();
  const mainList = source.list(SPECS_DIR);
  unread.push(...mainList.failures);
  for (const path of mainList.files) {
    const m = /^openspec\/specs\/(.+)\/spec\.md$/.exec(path);
    if (m === null) continue;
    const text = read(path);
    if (text === undefined) continue;
    const parsed = parseMainSpec(m[1]!, path, text);
    main.set(m[1]!, parsed.capability);
    diagnostics.push(...parsed.diagnostics);
  }

  const deltas = new Map<string, Delta[]>();
  const archivedRenames: ArchivedRename[] = [];
  const changeList = source.list(CHANGES_DIR);
  unread.push(...changeList.failures);
  for (const path of changeList.files) {
    const archived = /^openspec\/changes\/archive\/([^/]+)\/specs\/(.+)\/spec\.md$/.exec(path);
    if (archived !== null) {
      const text = read(path);
      if (text === undefined) continue;
      for (const pair of parseDelta(archived[1]!, archived[2]!, path, text).renamed) {
        archivedRenames.push({ ...pair, capability: archived[2]!, archive: archived[1]! });
      }
      continue;
    }
    const active = /^openspec\/changes\/([^/]+)\/specs\/(.+)\/spec\.md$/.exec(path);
    if (active === null || active[1] === "archive") continue;
    const text = read(path);
    if (text === undefined) continue;
    const list = deltas.get(active[1]!) ?? [];
    list.push(parseDelta(active[1]!, active[2]!, path, text));
    deltas.set(active[1]!, list);
  }
  archivedRenames.sort((a, b) => (a.archive < b.archive ? -1 : a.archive > b.archive ? 1 : 0));
  diagnostics.push(...slugCollisions(main));
  // Each change's deltas must apply cleanly, and its synchronized specs must
  // keep slugs unique; collisions already present in the main specs are
  // reported once, above.
  const mainCollisions = new Set(slugCollisions(main).map((d) => d.message));
  for (const [, list] of [...deltas].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const applied = applyDeltas(main, list);
    diagnostics.push(...applied.diagnostics);
    diagnostics.push(...slugCollisions(applied.specs).filter((d) => !mainCollisions.has(d.message)));
  }
  return { main, deltas, archivedRenames, unread, diagnostics };
}
