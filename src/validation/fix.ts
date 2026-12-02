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

/**
 * Rewrite citations of renamed IDs to their current IDs, in the working tree
 * only (spec: architecture-validation, validate command). Each rewrite
 * replaces exactly the bytes of one citation, at the offset the scanner
 * recorded, after checking they still read as that citation; nothing else in
 * a file changes. Bead descriptions and `requires` declarations are left for
 * `openspec-arch mv`.
 */
export function fixRenamedCitations(project: Project): FixResult {
  const notFixed: FixResult["notFixed"] = [];
  const byFile = new Map<string, { offset: number; line: number; from: string; to: string }[]>();
  for (const r of project.references.relationships) {
    if (r.target.kind !== "id" || r.resolved === undefined || r.resolved === r.target.id) continue;
    const id = r.target.id;
    const skip = (reason: string): void => void notFixed.push({ path: r.path, line: r.line, id, reason });
    if (r.source.kind === "bead") skip("bead descriptions are live state; use `openspec-arch mv --beads`");
    else if (r.kind === "requires") skip("'requires' is a declaration, not a citation; use `openspec-arch mv`");
    else if (r.offset === undefined) skip("the citation's exact position is not known; rewrite it by hand");
    else {
      const edits = byFile.get(r.path) ?? [];
      if (!edits.some((e) => e.offset === r.offset)) edits.push({ offset: r.offset, line: r.line, from: id, to: r.resolved });
      byFile.set(r.path, edits);
    }
  }

  const rewrites: Rewrite[] = [];
  for (const [path, edits] of [...byFile].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const full = join(project.root, path);
    let text = readFileSync(full, "utf8");
    const original = text;
    // Apply from the end so earlier offsets stay valid.
    for (const e of [...edits].sort((a, b) => b.offset - a.offset)) {
      const cited = `§${e.from}`;
      if (text.slice(e.offset, e.offset + cited.length) !== cited) {
        notFixed.push({ path, line: e.line, id: e.from, reason: "the file changed since it was read; run --fix again" });
        continue;
      }
      text = `${text.slice(0, e.offset)}§${e.to}${text.slice(e.offset + cited.length)}`;
      rewrites.push({ path, line: e.line, from: e.from, to: e.to });
    }
    if (text !== original) writeFileSync(full, text);
  }
  rewrites.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
  return { rewrites, notFixed };
}
