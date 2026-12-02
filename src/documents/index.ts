/**
 * Architecture documents: parsing, sections, IDs, governing slices, the ids.yaml registry and ID renames.
 */
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import type { FileSource, ReadFailure } from "../integrations/git/file-source.js";
import type { ParseCache } from "./cache.js";
import { discoverArchitectureFiles, REGISTRY_PATH } from "./discover.js";
import { parseDocument, type ParsedDocument } from "./parse.js";
import { emptyRegistry, parseRegistry, type IdRegistry } from "./registry.js";
import { buildDocumentSet, type DocumentSet } from "./tree.js";

export * from "./cache.js";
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
  /** Paths that could not be read or listed. Their content was not checked. */
  unread: ReadFailure[];
  /** Diagnostics that concern the snapshot as a whole (unreadable paths, registry conflicts). */
  diagnostics: Diagnostic[];
}

export interface ReadOptions {
  /** Cache of parsed Markdown; see `cache.ts`. */
  cache?: ParseCache;
}

/** Read and structure every architecture document and the ID registry from one snapshot. */
export function readArchitecture(source: FileSource, options: ReadOptions = {}): ArchitectureSnapshot {
  const discovery = discoverArchitectureFiles(source);
  const unread: ReadFailure[] = [...discovery.failures];
  const accepted: ParsedDocument[] = [];
  const byChange = new Map<string, ParsedDocument[]>();

  for (const file of discovery.files) {
    const result = source.read(file.path);
    if (result.kind === "missing") continue;
    if (result.kind === "error") {
      unread.push({ path: file.path, message: result.message });
      continue;
    }
    const doc = parseDocument(file.path, file.relPath, file.location, result.text, options.cache);
    if (file.location.kind === "accepted") {
      accepted.push(doc);
    } else {
      const list = byChange.get(file.location.change) ?? [];
      list.push(doc);
      byChange.set(file.location.change, list);
    }
  }

  const registryRead = source.read(REGISTRY_PATH);
  let registry: IdRegistry;
  if (registryRead.kind === "error") {
    unread.push({ path: REGISTRY_PATH, message: registryRead.message });
    registry = emptyRegistry(REGISTRY_PATH);
  } else {
    registry = parseRegistry(REGISTRY_PATH, registryRead.kind === "ok" ? registryRead.text : undefined);
  }

  const acceptedSet = buildDocumentSet(accepted);
  const overlays = new Map<string, DocumentSet>();
  for (const change of [...byChange.keys()].sort()) overlays.set(change, buildDocumentSet(byChange.get(change)!));

  const diagnostics: Diagnostic[] = unread.map((f) =>
    diagnostic("unreadable", "error", `could not read '${f.path}': ${f.message}; its content was not checked`, f.path),
  );
  for (const f of discovery.skipped) {
    diagnostics.push(diagnostic("symlink-skipped", "warning", `'${f.path}' is a symbolic link and was not followed; its content was not checked`, f.path));
  }
  for (const set of [acceptedSet, ...overlays.values()]) diagnostics.push(...registryConflicts(set, registry));

  return { accepted: acceptedSet, overlays, registry, unread, diagnostics };
}

/**
 * A declared ID must not also be recorded as renamed or removed: resolution of
 * citations to it would be ambiguous.
 */
export function registryConflicts(set: DocumentSet, registry: IdRegistry): Diagnostic[] {
  const result: Diagnostic[] = [];
  for (const unit of set.units.values()) {
    const line = unit.heading?.line ?? 1;
    const renamedTo = registry.renamed.get(unit.id);
    if (renamedTo !== undefined) {
      result.push(
        diagnostic("declared-id-renamed", "error", `'${unit.id}' is declared but ids.yaml renames it to '${renamedTo}'`, unit.path, { line, ids: [unit.id] }),
      );
    }
    if (registry.removed.has(unit.id)) {
      result.push(diagnostic("declared-id-removed", "error", `'${unit.id}' is declared but ids.yaml records it as removed`, unit.path, { line, ids: [unit.id] }));
    }
  }
  return result;
}
