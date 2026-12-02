/**
 * `openspec-arch overlay` (design D6; spec: architecture-acceptance,
 * overlays): start a change's overlay from the accepted document, with the
 * `arch-base` that lets acceptance notice later edits to what it replaces.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { unitsOf, type ParsedDocument } from "../documents/parse.js";
import { documentFingerprint } from "../fingerprints/index.js";
import type { Project } from "../model/project.js";
import { resolveId } from "../references/index.js";
import type { PlannedWrite } from "./transaction.js";

export const overlayPath = (change: string, relPath: string): string => `openspec/changes/${change}/architecture/${relPath}`;

/**
 * Set (or with `fingerprint` undefined, remove) `arch-base` in a document's
 * frontmatter, changing nothing else: line endings, a BOM and every other
 * line stay as they are.
 */
export function setArchBase(source: string, fingerprint: string | undefined): string {
  const bom = source.startsWith("﻿") ? "﻿" : "";
  const text = source.slice(bom.length);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  if (lines[0]?.trimEnd() !== "---") throw new Error("the document has no frontmatter");
  const end = lines.findIndex((l, i) => i > 0 && (l.trimEnd() === "---" || l.trimEnd() === "..."));
  if (end === -1) throw new Error("the document's frontmatter is not closed");
  const existing = lines.findIndex((l, i) => i > 0 && i < end && /^arch-base\s*:/.test(l));
  const line = fingerprint === undefined ? undefined : `arch-base: ${fingerprint}`;
  if (existing !== -1) {
    if (line === undefined) lines.splice(existing, 1);
    else lines[existing] = line;
  } else if (line !== undefined) {
    lines.splice(end, 0, line);
  }
  return bom + lines.join(eol);
}

export type OverlayResult = { kind: "planned"; write: PlannedWrite; document: string; base?: string } | { kind: "refused"; reason: string };

/** Plan a new overlay of the accepted document declaring `id`, or with `rebase`, a new base for an existing one. */
export function planOverlay(project: Project, id: string, change: string, rebase: boolean): OverlayResult {
  if (change === "archive" || change.includes("/") || !existsSync(join(project.root, "openspec/changes", change))) {
    return { kind: "refused", reason: `'${change}' is not an active change; create it first (openspec new change ${change})` };
  }
  const acceptedByRel = new Map(project.architecture.accepted.documents.map((d) => [d.relPath, d]));
  if (rebase) {
    const overlays = project.architecture.overlays.get(change)?.documents ?? [];
    // The overlay declaring the ID, or the one replacing the accepted document that declares it.
    const holder = (doc: ParsedDocument): boolean => unitsOf(doc).some((u) => u.id === id) || (acceptedByRel.get(doc.relPath) !== undefined && unitsOf(acceptedByRel.get(doc.relPath)!).some((u) => u.id === id));
    const overlay = overlays.find(holder);
    if (overlay === undefined) return { kind: "refused", reason: `change '${change}' has no overlay declaring or replacing '${id}'` };
    const accepted = acceptedByRel.get(overlay.relPath);
    const base = accepted === undefined ? undefined : documentFingerprint(accepted).value;
    return {
      kind: "planned",
      write: { path: overlay.path, content: setArchBase(overlay.source, base) },
      document: overlay.path,
      ...(base === undefined ? {} : { base }),
    };
  }
  const r = resolveId(project.architecture.accepted.units, project.architecture.registry, id);
  const unit = r.kind === "declared" ? r.unit : r.kind === "renamed" ? r.unit : undefined;
  if (unit === undefined) {
    return { kind: "refused", reason: `'${id}' is not declared in accepted architecture; a new document goes directly into ${overlayPath(change, "<path>.md")}` };
  }
  const doc = project.architecture.accepted.documents.find((d) => d.path === unit.path)!;
  const path = overlayPath(change, doc.relPath);
  if (existsSync(join(project.root, path))) return { kind: "refused", reason: `'${path}' already exists; edit it, or use --rebase to base it on the current accepted text` };
  const base = documentFingerprint(doc).value;
  return { kind: "planned", write: { path, content: setArchBase(doc.source, base) }, document: doc.path, base };
}
