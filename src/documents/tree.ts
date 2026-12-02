import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { idPrefix, lastSegment } from "./ids.js";
import { unitsOf, type ParsedDocument, type Unit } from "./parse.js";

/**
 * One coherent set of documents: accepted architecture, or one change's
 * overlays. (Task 4.3 builds a change's full view by applying its overlays to
 * accepted architecture; this module provides the per-set structure.)
 */
export interface DocumentSet {
  documents: ParsedDocument[];
  /** Every unit by ID. When an ID is duplicated, the first declaration (by path) is kept here. */
  units: Map<string, Unit>;
  /** Parent of each unit, by ID. Absent for top-level documents. */
  parents: Map<string, string>;
  diagnostics: Diagnostic[];
}

/**
 * Build a document set: detect duplicate IDs, link documents to their area
 * documents, and check that dotted prefixes match actual parents.
 *
 * Document parentage follows containment in directories: a directory's
 * `index.md` is the parent of the other documents in it, and of the `index.md`
 * documents of its subdirectories. A document without an `index.md` above it
 * is top-level.
 */
export function buildDocumentSet(documents: ParsedDocument[]): DocumentSet {
  const sorted = [...documents].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const diagnostics: Diagnostic[] = [];
  const units = new Map<string, Unit>();
  const declarations = new Map<string, Unit[]>();

  for (const doc of sorted) {
    for (const unit of unitsOf(doc)) {
      const list = declarations.get(unit.id) ?? [];
      list.push(unit);
      declarations.set(unit.id, list);
      if (!units.has(unit.id)) units.set(unit.id, unit);
    }
  }
  for (const [id, list] of declarations) {
    if (list.length < 2) continue;
    const where = list.map((u) => `${u.path}${u.heading === undefined ? "" : `:${u.heading.line}`}`).join(", ");
    for (const u of list) {
      diagnostics.push(diagnostic("duplicate-id", "error", `ID '${id}' is declared ${list.length} times: ${where}`, u.path, { line: u.heading?.line ?? 1, ids: [id] }));
    }
  }

  // Area index documents by directory.
  const indexByDir = new Map<string, ParsedDocument>();
  for (const doc of sorted) {
    if (basename(doc.relPath) !== "index.md") continue;
    if (doc.document !== undefined) {
      indexByDir.set(dirname(doc.relPath), doc);
    } else {
      const dir = dirname(doc.relPath);
      diagnostics.push(
        diagnostic(
          "area-index-without-id",
          "warning",
          `'${doc.path}' has no valid ID, so it cannot be the parent of the documents in ${dir === "" ? "the architecture root" : `'${dir}/'`}`,
          doc.path,
          { line: 1 },
        ),
      );
    }
  }

  const parents = new Map<string, string>();
  for (const doc of sorted) {
    if (doc.document !== undefined) {
      const area = areaDocumentFor(doc.relPath, indexByDir);
      if (area?.document !== undefined && area.document.id !== doc.document.id) parents.set(doc.document.id, area.document.id);
    }
    for (const section of doc.sections) {
      // A unit is never its own parent, even when a duplicate ID makes it look so (already an error).
      if (section.parentId !== undefined && section.parentId !== section.id) parents.set(section.id, section.parentId);
    }
  }

  for (const unit of units.values()) {
    const prefix = idPrefix(unit.id);
    if (prefix === undefined) continue;
    const parent = parents.get(unit.id);
    if (prefix === parent) continue;
    const suggestion = parent === undefined ? lastSegment(unit.id) : `${parent}.${lastSegment(unit.id)}`;
    diagnostics.push(
      diagnostic(
        "id-prefix-mismatch",
        "warning",
        `'${unit.id}' is named under '${prefix}' but its parent is ${parent === undefined ? "none" : `'${parent}'`}; consider renaming it to '${suggestion}'`,
        unit.path,
        { line: unit.heading?.line ?? 1, ids: [unit.id] },
      ),
    );
  }

  for (const doc of sorted) diagnostics.push(...doc.diagnostics);
  return { documents: sorted, units, parents, diagnostics };
}

/** The ancestors of an ID, nearest first. */
export function ancestorsOf(set: DocumentSet, id: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>([id]);
  let current = set.parents.get(id);
  while (current !== undefined && !seen.has(current)) {
    result.push(current);
    seen.add(current);
    current = set.parents.get(current);
  }
  return result;
}

function areaDocumentFor(relPath: string, indexByDir: Map<string, ParsedDocument>): ParsedDocument | undefined {
  let dir = dirname(relPath);
  if (basename(relPath) === "index.md") {
    if (dir === "") return undefined;
    dir = dirname(dir);
  }
  for (;;) {
    const area = indexByDir.get(dir);
    if (area !== undefined) return area;
    if (dir === "") return undefined;
    dir = dirname(dir);
  }
}

function dirname(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
