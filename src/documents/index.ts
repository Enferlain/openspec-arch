/**
 * Architecture documents: parsing, sections, IDs, governing slices, the ids.yaml registry and ID renames.
 */
import type { FileSource } from "../integrations/git/file-source.js";
import { discoverArchitectureFiles, REGISTRY_PATH } from "./discover.js";
import { parseDocument, type ParsedDocument } from "./parse.js";
import { parseRegistry, type IdRegistry } from "./registry.js";
import { buildDocumentSet, type DocumentSet } from "./tree.js";

export * from "./discover.js";
export * from "./ids.js";
export * from "./parse.js";
export * from "./registry.js";
export * from "./tree.js";

export interface ArchitectureSnapshot {
  accepted: DocumentSet;
  /** One document set per active change with overlays, keyed by change name. */
  overlays: Map<string, DocumentSet>;
  registry: IdRegistry;
}

/** Read and structure every architecture document and the ID registry from one snapshot. */
export function readArchitecture(source: FileSource): ArchitectureSnapshot {
  const accepted: ParsedDocument[] = [];
  const byChange = new Map<string, ParsedDocument[]>();
  for (const file of discoverArchitectureFiles(source)) {
    const text = source.read(file.path);
    if (text === undefined) continue;
    const doc = parseDocument(file.path, file.relPath, file.location, text);
    if (file.location.kind === "accepted") {
      accepted.push(doc);
    } else {
      const list = byChange.get(file.location.change) ?? [];
      list.push(doc);
      byChange.set(file.location.change, list);
    }
  }
  const overlays = new Map<string, DocumentSet>();
  for (const change of [...byChange.keys()].sort()) overlays.set(change, buildDocumentSet(byChange.get(change)!));
  return {
    accepted: buildDocumentSet(accepted),
    overlays,
    registry: parseRegistry(REGISTRY_PATH, source.read(REGISTRY_PATH)),
  };
}
