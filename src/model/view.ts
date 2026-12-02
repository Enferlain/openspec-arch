import type { ArchitectureSnapshot } from "../documents/index.js";
import { unitsOf, type ParsedDocument } from "../documents/parse.js";
import { buildDocumentSet, type DocumentSet } from "../documents/tree.js";

/**
 * What one change does to one accepted document path: replaces it (or adds a
 * new document there).
 */
export interface Replacement {
  relPath: string;
  /** The accepted document at that path, if there is one. */
  accepted?: ParsedDocument;
  overlay: ParsedDocument;
}

/**
 * Architecture as seen from accepted text, or from inside one change
 * (design D6; spec: architecture-acceptance, overlays replace whole
 * documents, overlay isolation).
 */
export interface ArchitectureView {
  /** The viewing change; absent for accepted architecture. */
  change?: string;
  set: DocumentSet;
  /** This change's replacements, by relative path. Empty for accepted architecture. */
  replacements: Map<string, Replacement>;
  /** IDs this change hides: declared by a replaced accepted document but not by its overlay. */
  removed: Set<string>;
  /** For IDs visible in this view: other changes that propose to replace or remove them. */
  proposals: Map<string, string[]>;
}

const byRelPath = (docs: ParsedDocument[]): Map<string, ParsedDocument> => new Map(docs.map((d) => [d.relPath, d]));
const idsOf = (doc: ParsedDocument | undefined): string[] => (doc === undefined ? [] : unitsOf(doc).map((u) => u.id));

/** IDs a change touches: everything its overlays declare and everything the documents they replace declared. */
function touchedBy(snapshot: ArchitectureSnapshot, change: string): Set<string> {
  const accepted = byRelPath(snapshot.accepted.documents);
  const touched = new Set<string>();
  for (const overlay of snapshot.overlays.get(change)?.documents ?? []) {
    for (const id of [...idsOf(overlay), ...idsOf(accepted.get(overlay.relPath))]) touched.add(id);
  }
  return touched;
}

export function buildView(snapshot: ArchitectureSnapshot, change?: string): ArchitectureView {
  const replacements = new Map<string, Replacement>();
  let documents = snapshot.accepted.documents;
  const removed = new Set<string>();

  if (change !== undefined) {
    const accepted = byRelPath(snapshot.accepted.documents);
    const overlays = snapshot.overlays.get(change)?.documents ?? [];
    for (const overlay of overlays) {
      const replaced = accepted.get(overlay.relPath);
      replacements.set(overlay.relPath, replaced === undefined ? { relPath: overlay.relPath, overlay } : { relPath: overlay.relPath, accepted: replaced, overlay });
    }
    documents = [...snapshot.accepted.documents.filter((d) => !replacements.has(d.relPath)), ...overlays];
    const visible = new Set(overlays.flatMap(idsOf));
    for (const r of replacements.values()) for (const id of idsOf(r.accepted)) if (!visible.has(id)) removed.add(id);
  }

  const set = buildDocumentSet(documents);
  // A section moved from a replaced document into another overlay is not removed.
  for (const id of [...removed]) if (set.units.has(id)) removed.delete(id);

  const proposals = new Map<string, string[]>();
  for (const other of [...snapshot.overlays.keys()].sort()) {
    if (other === change) continue;
    for (const id of touchedBy(snapshot, other)) {
      if (!set.units.has(id)) continue;
      proposals.set(id, [...(proposals.get(id) ?? []), other]);
    }
  }

  const view: ArchitectureView = { set, replacements, removed, proposals };
  if (change !== undefined) view.change = change;
  return view;
}

/** Views are cheap but not free; callers resolving many references share them through this. */
export class ViewCache {
  private readonly views = new Map<string, ArchitectureView>();

  constructor(readonly snapshot: ArchitectureSnapshot) {}

  get(change?: string): ArchitectureView {
    const key = change ?? "";
    let view = this.views.get(key);
    if (view === undefined) {
      view = buildView(this.snapshot, change);
      this.views.set(key, view);
    }
    return view;
  }
}
