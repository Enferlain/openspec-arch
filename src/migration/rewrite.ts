/**
 * `migrate rewrite-legacy` (spec: architecture-migration, confirmed legacy
 * rewrites): propose a `§id` for each legacy citation, and apply only the
 * rewrites confirmed one by one, at a terminal or in a reviewed mapping file.
 * Nothing is rewritten automatically, even with a single candidate.
 */
import { parse as parseYaml, stringify } from "yaml";
import { contentState } from "../freshness/records.js";
import type { Project } from "../model/project.js";
import { resolveId } from "../references/index.js";
import { candidatesOf, scanLegacy, type LegacyCitation } from "./legacy.js";

export interface Proposal {
  /** `path:line:column` (column 1-based), stable while the file is unchanged. */
  at: string;
  path: string;
  line: number;
  /** 0-based. */
  column: number;
  from: string;
  text: string;
  candidates: string[];
}

/**
 * One proposal per legacy citation that can be rewritten: in files outside `openspec/` (the legacy design
 * stays as history, and architecture documents change only through acceptance), not in beads, not a
 * heading declaring the identifier, and not part of a range like `D6–D9`.
 */
export function proposeRewrites(project: Project, keys?: string[]): Proposal[] {
  const all = [...project.architecture.registry.legacy.keys()];
  const wanted = keys === undefined || keys.length === 0 ? all : all.filter((k) => keys.includes(k));
  return scanLegacy(project, wanted)
    .filter((c: LegacyCitation) => !c.declaration && c.range === undefined && !c.path.startsWith("openspec/") && !c.path.startsWith("bead:"))
    .map((c) => ({ at: `${c.path}:${c.line}:${c.column + 1}`, path: c.path, line: c.line, column: c.column, from: c.key, text: c.text, candidates: candidatesOf(project, c.key) }));
}

export const MAPPING_HEADER = `# openspec-arch migrate rewrite-legacy: review each rewrite. Set 'to' to the ID the citation
# becomes (one of 'candidates', or another declared ID) and 'apply: true' to confirm it. Only
# confirmed entries are applied, with: openspec-arch migrate rewrite-legacy --mapping <this file>
`;

/** A draft mapping file: every proposal, none confirmed. */
export function draftMapping(proposals: Proposal[]): string {
  const rewrites = proposals.map((p) => ({ at: p.at, from: p.from, line: p.text, candidates: p.candidates, to: p.candidates.length === 1 ? p.candidates[0]! : null, apply: false }));
  // No YAML anchors: every entry reads on its own.
  return `${MAPPING_HEADER}${stringify({ rewrites }, { aliasDuplicateObjects: false })}`;
}

export interface Confirmed {
  at: string;
  from: string;
  to: string;
  /** The line as it was reviewed (from the mapping file): it must still read the same. */
  line?: string;
}

/** The confirmed entries of a mapping file, or why it can't be used. */
export function readMapping(text: string): { kind: "ok"; confirmed: Confirmed[]; unconfirmed: number } | { kind: "invalid"; reason: string } {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (error) {
    return { kind: "invalid", reason: `not valid YAML: ${error instanceof Error ? error.message : String(error)}` };
  }
  const rewrites = (data as { rewrites?: unknown } | null)?.rewrites;
  if (!Array.isArray(rewrites)) return { kind: "invalid", reason: "expected a 'rewrites' list" };
  const confirmed: Confirmed[] = [];
  let unconfirmed = 0;
  for (const [i, item] of rewrites.entries()) {
    const r = (item ?? {}) as Record<string, unknown>;
    if (typeof r["at"] !== "string" || typeof r["from"] !== "string") return { kind: "invalid", reason: `entry ${i + 1}: 'at' and 'from' are required` };
    if (r["apply"] !== true) {
      unconfirmed++;
      continue;
    }
    if (typeof r["to"] !== "string" || r["to"].trim() === "") return { kind: "invalid", reason: `entry ${i + 1} (${r["at"]}): confirmed without a 'to'` };
    confirmed.push({ at: r["at"], from: r["from"], to: r["to"].trim().replace(/^§/, ""), ...(typeof r["line"] === "string" ? { line: r["line"] } : {}) });
  }
  return { kind: "ok", confirmed, unconfirmed };
}

export interface RewritePlan {
  writes: { path: string; content: string }[];
  /** What each file must still be when written. */
  expected: Map<string, string>;
  applied: Confirmed[];
  skipped: { at: string; reason: string }[];
}

const parseAt = (at: string): { path: string; line: number; column: number } | undefined => {
  const m = /^(.*):(\d+):(\d+)$/.exec(at);
  return m === null ? undefined : { path: m[1]!, line: Number(m[2]), column: Number(m[3]) - 1 };
};

/** The file contents with confirmed rewrites applied; a rewrite whose citation is no longer where it was is skipped. */
export function planRewrites(project: Project, confirmed: Confirmed[]): RewritePlan {
  // Only a citation rewrite-legacy would propose can be rewritten: nothing outside the project, in openspec/, or in ids.yaml.
  const proposable = new Set(proposeRewrites(project).map((p) => p.at));
  const skipped: RewritePlan["skipped"] = [];
  const applied: Confirmed[] = [];
  const byPath = new Map<string, { c: Confirmed; line: number; column: number }[]>();
  for (const c of confirmed) {
    const at = parseAt(c.at);
    if (at === undefined) {
      skipped.push({ at: c.at, reason: "'at' must be path:line:column" });
      continue;
    }
    if (!proposable.has(c.at)) {
      skipped.push({ at: c.at, reason: `no legacy citation rewrite-legacy would propose is there (only files outside openspec/, in the project); propose again` });
      continue;
    }
    const r = resolveId(project.architecture.accepted.units, project.architecture.registry, c.to);
    if (r.kind !== "declared") {
      skipped.push({ at: c.at, reason: `'${c.to}' is not a declared ID` });
      continue;
    }
    byPath.set(at.path, [...(byPath.get(at.path) ?? []), { c, line: at.line, column: at.column }]);
  }
  const writes: RewritePlan["writes"] = [];
  const expected = new Map<string, string>();
  for (const [path, edits] of [...byPath].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const read = project.source.read(path);
    if (read.kind !== "ok") {
      for (const e of edits) skipped.push({ at: e.c.at, reason: "the file can't be read" });
      continue;
    }
    // Every rewrite is checked against the file as read; then they are applied right to left, so one edit on a
    // line neither moves nor invalidates another.
    const original = read.text.split("\n");
    const lines = [...original];
    let changed = false;
    // Right to left within a line, so earlier columns stay valid.
    for (const e of [...edits].sort((a, b) => a.line - b.line || b.column - a.column)) {
      const line = original[e.line - 1];
      if (e.c.line !== undefined && line !== undefined && line.replace(/\r$/, "").trim() !== e.c.line.trim()) {
        skipped.push({ at: e.c.at, reason: "the line changed since it was reviewed; propose again" });
        continue;
      }
      if (line === undefined || line.slice(e.column, e.column + e.c.from.length) !== e.c.from || /[A-Za-z0-9_]/.test(line[e.column + e.c.from.length] ?? "")) {
        skipped.push({ at: e.c.at, reason: `'${e.c.from}' is no longer there; propose again` });
        continue;
      }
      const current = lines[e.line - 1]!;
      lines[e.line - 1] = `${current.slice(0, e.column)}§${e.c.to}${current.slice(e.column + e.c.from.length)}`;
      applied.push(e.c);
      changed = true;
    }
    if (changed) {
      writes.push({ path, content: lines.join("\n") });
      // The text the edits were made to: if the file changed since it was read, nothing is written.
      expected.set(path, contentState(read.text));
    }
  }
  return { writes, expected, applied, skipped };
}
