import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Project } from "../model/project.js";

export interface Rewrite {
  path: string;
  line: number;
  from: string;
  to: string;
}

export interface FixResult {
  rewrites: Rewrite[];
  /** Renamed citations left alone, with the reason. */
  notFixed: { path: string; line: number; id: string; reason: string }[];
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace `§from` with `§to` on one line, outside inline code spans, as whole citations only. */
function rewriteLine(line: string, from: string, to: string): { text: string; count: number } {
  const citation = new RegExp(`(?<!\\\\)§${escapeRegExp(from)}(?![a-z0-9-]|\\.[a-z0-9-])`, "g");
  let count = 0;
  // Even-indexed parts are outside backtick code spans.
  const parts = line.split(/(`+[^`]*`+)/);
  const text = parts
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(citation, () => {
            count++;
            return `§${to}`;
          }),
    )
    .join("");
  return { text, count };
}

/**
 * Rewrite citations of renamed IDs to their current IDs, in the working tree
 * only (spec: architecture-validation, validate command). Nothing else in a
 * file changes. Bead descriptions and `requires` declarations are left for
 * `openspec-arch mv`.
 */
export function fixRenamedCitations(project: Project): FixResult {
  const notFixed: FixResult["notFixed"] = [];
  const byFile = new Map<string, Map<number, Map<string, string>>>();
  for (const r of project.references.relationships) {
    if (r.target.kind !== "id" || r.resolved === undefined || r.resolved === r.target.id) continue;
    if (r.source.kind === "bead") {
      notFixed.push({ path: r.path, line: r.line, id: r.target.id, reason: "bead descriptions are live state; use `openspec-arch mv --beads`" });
      continue;
    }
    if (r.kind === "requires") {
      notFixed.push({ path: r.path, line: r.line, id: r.target.id, reason: "'requires' is a declaration, not a citation; use `openspec-arch mv`" });
      continue;
    }
    const lines = byFile.get(r.path) ?? new Map<number, Map<string, string>>();
    const renames = lines.get(r.line) ?? new Map<string, string>();
    renames.set(r.target.id, r.resolved);
    lines.set(r.line, renames);
    byFile.set(r.path, lines);
  }

  const rewrites: Rewrite[] = [];
  for (const [path, lines] of [...byFile].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const full = join(project.root, path);
    const original = readFileSync(full, "utf8");
    const fileLines = original.split("\n");
    for (const [lineNo, renames] of [...lines].sort(([a], [b]) => a - b)) {
      let text = fileLines[lineNo - 1];
      if (text === undefined) continue;
      for (const [from, to] of renames) {
        const result = rewriteLine(text, from, to);
        if (result.count === 0) {
          notFixed.push({ path, line: lineNo, id: from, reason: "the citation could not be located on its line" });
          continue;
        }
        text = result.text;
        rewrites.push({ path, line: lineNo, from, to });
      }
      fileLines[lineNo - 1] = text;
    }
    const updated = fileLines.join("\n");
    if (updated !== original) writeFileSync(full, updated);
  }
  return { rewrites, notFixed };
}
