import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { unitsOf, type ParsedDocument, type Unit } from "../documents/parse.js";
import { citationsInMarkdown, targetKey, type CitationTarget } from "./citations.js";

/**
 * Relationship kinds (spec: architecture-references, relationship kind follows location).
 * - governing: cited inside a `What holds`
 * - requires: declared in `requires` without a citation
 * - supporting: cited elsewhere in architecture prose
 * - implementation / verification: cited from source / test files
 * - instruction: cited from an enrolled instruction file (a freshness consumer)
 * - work: cited from a bead
 */
export type RelationshipKind = "governing" | "requires" | "supporting" | "implementation" | "verification" | "instruction" | "work";

export type RelationshipSource =
  | { kind: "unit"; id: string; change?: string }
  | { kind: "file"; path: string }
  | { kind: "bead"; id: string };

export interface Relationship {
  kind: RelationshipKind;
  source: RelationshipSource;
  target: CitationTarget;
  path: string;
  line: number;
  /** Exact source offset of the citation's `§`, when known (not for `requires`). */
  offset?: number;
}

export const isGoverning = (r: Relationship): boolean => r.kind === "governing" || r.kind === "requires";

/** The innermost unit of `doc` whose range contains `line`. */
export function unitAtLine(doc: ParsedDocument, line: number): Unit | undefined {
  let best: Unit | undefined;
  for (const section of doc.sections) {
    if (section.range.start <= line && line <= Math.max(section.range.end, section.range.start)) {
      if (best === undefined || section.range.start > best.range.start) best = section;
    }
  }
  return best ?? doc.document;
}

/** The unit whose governing slice contains `line`, if any. */
export function governingOwnerAtLine(doc: ParsedDocument, line: number): Unit | undefined {
  for (const unit of unitsOf(doc)) {
    for (const slice of unit.governing) {
      if (slice.range.start <= line && line <= slice.range.end) return unit;
    }
  }
  return undefined;
}

/** Every relationship an architecture document declares, in line order. */
export function documentRelationships(doc: ParsedDocument): Relationship[] {
  const change = doc.location.kind === "overlay" ? doc.location.change : undefined;
  const source = (id: string): RelationshipSource => (change === undefined ? { kind: "unit", id } : { kind: "unit", id, change });
  const result: Relationship[] = [];

  for (const unit of unitsOf(doc)) {
    for (const id of unit.requires) {
      result.push({ kind: "requires", source: source(unit.id), target: { kind: "id", id }, path: doc.path, line: unit.heading?.line ?? 1 });
    }
  }
  for (const citation of citationsInMarkdown(doc.root, doc.source)) {
    const owner = governingOwnerAtLine(doc, citation.line);
    const unit = owner ?? unitAtLine(doc, citation.line);
    if (unit === undefined) continue;
    const r: Relationship = { kind: owner === undefined ? "supporting" : "governing", source: source(unit.id), target: citation.target, path: doc.path, line: citation.line };
    if (citation.offset !== undefined) r.offset = citation.offset;
    result.push(r);
  }
  return result.sort((a, b) => a.line - b.line);
}

/**
 * `requires` hygiene (spec: architecture-references, redundant and uncited
 * declarations): an ID both cited in governing text and listed in `requires`
 * is redundant; a `requires` entry the unit's own text never cites is noted.
 */
export function requiresDiagnostics(doc: ParsedDocument, relationships: Relationship[], canonical: (id: string) => string = (id) => id): Diagnostic[] {
  const result: Diagnostic[] = [];
  const key = (r: Relationship): string => (r.target.kind === "id" ? canonical(r.target.id) : targetKey(r.target));
  for (const unit of unitsOf(doc)) {
    const own = relationships.filter((r) => r.source.kind === "unit" && r.source.id === unit.id);
    const governing = new Set(own.filter((r) => r.kind === "governing").map(key));
    const cited = new Set(own.filter((r) => r.kind === "governing" || r.kind === "supporting").map(key));
    const line = unit.heading?.line ?? 1;
    for (const required of unit.requires) {
      const id = canonical(required);
      if (governing.has(id)) {
        result.push(
          diagnostic("redundant-requires", "warning", `'${unit.id}' cites §${id} in its governing text and also lists it in 'requires'`, doc.path, {
            line,
            ids: [unit.id, required],
          }),
        );
      } else if (!cited.has(id)) {
        result.push(
          diagnostic("uncited-requires", "advisory", `'${unit.id}' requires '${required}' but its text never cites it`, doc.path, { line, ids: [unit.id, required] }),
        );
      }
    }
  }
  return result;
}
