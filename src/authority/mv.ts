/**
 * `openspec-arch mv <old> <new>` (spec: architecture-documents, renaming an
 * ID): the declaration, an ids.yaml `renamed` entry, every citation and
 * `requires` entry in Markdown, code and tests, and the ID's records, as one
 * transaction. Bead descriptions only with `--beads`, after the files.
 */
import { parseDocument as parseYamlDocument } from "yaml";
import { REGISTRY_PATH } from "../documents/discover.js";
import { isValidId } from "../documents/ids.js";
import { resolveRename } from "../documents/registry.js";
import { unitsOf, type ParsedDocument } from "../documents/parse.js";
import { documentFingerprint, isSupportedNormalizer } from "../fingerprints/index.js";
import { Fingerprinter, readRecords, reviewPath, serializeReview, serializeTriage, triagePath, type ReviewRecord } from "../freshness/index.js";
import type { Reviewer } from "../freshness/records.js";
import type { Bead } from "../integrations/beads/index.js";
import { loadProject, type Project } from "../model/project.js";
import { citationsInText } from "../references/index.js";
import { validateProject, type Finding } from "../validation/index.js";
import { archBase, computeAuthority, hasGoverning } from "./index.js";
import { setArchBase } from "./overlay.js";
import { acceptancePath, serializeAcceptance, vouchedFingerprints } from "./records.js";
import { PlannedSource, SnapshotSource, type PlannedWrite } from "./transaction.js";

interface Edit {
  offset: number;
  length: number;
  text: string;
}

export interface MovePlan {
  old: string;
  new: string;
  writes: PlannedWrite[];
  /** Files whose text changes, with how many edits each. */
  files: { path: string; edits: number }[];
  /** Accepted IDs whose governing text changed only by the rewritten citations: an editorial entry is recorded for each. */
  editorial: string[];
  /** Bead descriptions to rewrite (with `--beads`), applied after the files. */
  beads: { id: string; description: string }[];
  /** What each written file was when planned; `applyWrites` refuses if any changed since. */
  expected: Map<string, string>;
}

export type MoveResult = { kind: "planned"; plan: MovePlan } | { kind: "refused"; reason: string } | { kind: "invalid"; errors: Finding[] };

/** An ID as a whole token: not part of a longer ID. */
const token = (id: string): RegExp => new RegExp(`(?<![a-z0-9.-])${id.replace(/[.-]/g, (c) => `\\${c}`)}(?![a-z0-9-]|\\.[a-z0-9])`, "g");

function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.offset - a.offset)) out = out.slice(0, e.offset) + e.text + out.slice(e.offset + e.length);
  return out;
}

/** Offsets of each line's start. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

/** Token edits within one line (1-based). */
function tokenEditsInLine(text: string, line: number, from: string, to: string): Edit[] {
  const starts = lineStarts(text);
  const start = starts[line - 1];
  if (start === undefined) return [];
  const end = starts[line] ?? text.length;
  return [...text.slice(start, end).matchAll(token(from))].map((m) => ({ offset: start + m.index, length: from.length, text: to }));
}

/**
 * Edits to a document's declarations of `from`: its frontmatter `id:` and
 * `requires`, and the ID comments of sections declaring or requiring it.
 */
function declarationEdits(doc: ParsedDocument, from: string, to: string): Edit[] {
  const edits: Edit[] = [];
  const text = doc.source;
  const lines = text.split("\n");
  const units = unitsOf(doc);
  const document = units.find((u) => u.kind === "document");
  if (document !== undefined && (document.id === from || document.requires.includes(from)) && lines[0]?.replace(/^﻿/, "").trimEnd() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && (l.trimEnd() === "---" || l.trimEnd() === "..."));
    let inRequires = false;
    for (let i = 1; i < end; i++) {
      const l = lines[i]!;
      if (/^\S/.test(l)) inRequires = /^requires\s*:/.test(l);
      if (/^id\s*:/.test(l) || inRequires) edits.push(...tokenEditsInLine(text, i + 1, from, to));
    }
  }
  for (const unit of units) {
    if (unit.kind !== "section" || (unit.id !== from && !unit.requires.includes(from)) || unit.heading === undefined) continue;
    // The ID comment is the first thing after the heading, and may span lines.
    let start = unit.heading.line;
    while (start < lines.length && lines[start]!.trim() === "") start++;
    if (start >= lines.length || !/^\s*<!--/.test(lines[start]!)) continue;
    for (let i = start; i < lines.length; i++) {
      edits.push(...tokenEditsInLine(text, i + 1, from, to));
      if (lines[i]!.includes("-->")) break;
    }
  }
  return edits;
}

const declaredAnywhere = (project: Project, id: string): boolean =>
  project.architecture.accepted.units.has(id) || [...project.architecture.overlays.values()].some((set) => set.units.has(id));

/** Plan renaming `from` to `to` against the working tree of `root`. */
export async function planMove(root: string, from: string, to: string, options: { beads?: Bead[]; by: Reviewer; now?: Date; commit?: string }): Promise<MoveResult> {
  const snapshot = new SnapshotSource(root);
  const project = await loadProject(root, { source: snapshot, beads: false });
  if (!isValidId(to)) return { kind: "refused", reason: `'${to}' is not a valid ID` };
  if (!project.architecture.accepted.units.has(from)) {
    return { kind: "refused", reason: `'${from}' is not declared in accepted architecture${declaredAnywhere(project, from) ? "; rename an ID proposed in a change by editing its overlay" : ""}` };
  }
  if (declaredAnywhere(project, to)) return { kind: "refused", reason: `'${to}' is already declared` };
  const registry = project.architecture.registry;
  if (registry.renamed.has(to) || registry.removed.has(to)) return { kind: "refused", reason: `'${to}' is recorded in ids.yaml as renamed or removed; choose another ID` };

  // 1. Text: declarations, requires entries and citations, in every document, code, test and instruction file.
  const edits = new Map<string, Edit[]>();
  const add = (path: string, list: Edit[]): void => {
    if (list.length === 0) return;
    const existing = edits.get(path) ?? [];
    for (const e of list) if (!existing.some((x) => x.offset === e.offset)) existing.push(e);
    edits.set(path, existing);
  };
  const documents = [...project.architecture.accepted.documents, ...[...project.architecture.overlays.values()].flatMap((s) => s.documents)];
  for (const doc of documents) add(doc.path, declarationEdits(doc, from, to));
  const unplaced: string[] = [];
  for (const r of project.references.relationships) {
    if (r.target.kind !== "id" || r.target.id !== from || r.kind === "requires" || r.source.kind === "bead") continue;
    if (r.offset === undefined) unplaced.push(`${r.path}:${r.line}`);
    else add(r.path, [{ offset: r.offset, length: from.length + 1, text: `§${to}` }]);
  }
  if (unplaced.length > 0) return { kind: "refused", reason: `citations whose exact position is unknown would be left behind; rewrite them by hand first: ${unplaced.join(", ")}` };
  const texts = new Map<string, string>();
  for (const [path, list] of edits) {
    const r = project.source.read(path);
    if (r.kind !== "ok") return { kind: "refused", reason: `could not read '${path}'` };
    texts.set(path, applyEdits(r.text, list));
  }

  // 2. ids.yaml, and the principles list in arch.yaml.
  const registryText = project.source.read(REGISTRY_PATH);
  const yamlDoc = parseYamlDocument(registryText.kind === "ok" ? registryText.text : "");
  if (yamlDoc.contents === null) yamlDoc.contents = yamlDoc.createNode({}) as never;
  // `renamed:` with nothing under it is null, not a mapping.
  const renamedNode = yamlDoc.get("renamed", true) as { items?: unknown } | null | undefined;
  if (renamedNode === null || renamedNode === undefined || !Array.isArray(renamedNode.items)) yamlDoc.set("renamed", yamlDoc.createNode({}));
  yamlDoc.setIn(["renamed", from], to);
  texts.set(REGISTRY_PATH, yamlDoc.toString({ lineWidth: 0 }));
  if (project.config.principles.includes(from)) {
    const config = project.source.read("openspec/arch.yaml");
    if (config.kind === "ok") {
      // Only the 'principles' entry changes, token by token; the rest of the file stays as written.
      const lines = config.text.split("\n");
      const start = lines.findIndex((l) => /^principles\s*:/.test(l));
      const list: Edit[] = [];
      for (let i = start; start !== -1 && i < lines.length && (i === start || !/^\S/.test(lines[i]!)); i++) list.push(...tokenEditsInLine(config.text, i + 1, from, to));
      texts.set("openspec/arch.yaml", applyEdits(config.text, list));
    }
  }

  // 3. Overlays based on the current accepted text stay based on it after the rename.
  let writes: PlannedWrite[] = [...texts].map(([path, content]) => ({ path, content }));
  const interim = await loadProject(root, { source: new PlannedSource(project.source, writes), beads: false });
  const authorityBefore = computeAuthority(project);
  const acceptedAfter = new Map(interim.architecture.accepted.documents.map((d) => [d.relPath, d]));
  for (const status of authorityBefore.overlays) {
    if (status.base !== "current") continue;
    const overlay = [...interim.architecture.overlays.get(status.change)?.documents ?? []].find((d) => d.path === status.path);
    const accepted = acceptedAfter.get(status.relPath);
    if (overlay === undefined || accepted === undefined) continue;
    const base = documentFingerprint(accepted).value;
    if (archBase(overlay) !== base) texts.set(overlay.path, setArchBase(overlay.source, base));
  }
  writes = [...texts].map(([path, content]) => ({ path, content }));
  const after = await loadProject(root, { source: new PlannedSource(project.source, writes), beads: false });

  // 4. Records. Fingerprints that changed only through this rename follow it.
  const rename = (id: string): string => (id === from ? to : id);
  const fpBefore = new Fingerprinter(project, project.views.get());
  const fpAfter = new Fingerprinter(after, after.views.get());
  const editorial: string[] = [];
  const acceptance = authorityBefore.acceptance;
  // A record may still be kept under an ID renamed earlier in ids.yaml; it belongs to the ID that name leads to.
  const current = (id: string): string => {
    const r = resolveRename(registry, id);
    return r.kind === "renamed" ? r.id : id;
  };
  for (const record of acceptance.records.values()) {
    const owner = current(record.id);
    const id = owner === from ? to : record.id;
    const unit = after.architecture.accepted.units.get(rename(owner));
    let updated = { ...record, id };
    const before = authorityBefore.units.get(owner);
    if (unit !== undefined && hasGoverning(unit) && before?.authority.kind === "accepted" && before.authority.record === record && isSupportedNormalizer(record.accepted.normalizer)) {
      const was = fpBefore.dependency(owner, record.accepted.normalizer)?.fingerprint;
      const now = fpAfter.dependency(rename(owner), record.accepted.normalizer)?.fingerprint;
      if (was !== undefined && now !== undefined && was !== now && !vouchedFingerprints(record).has(now)) {
        const at = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
        updated = { ...updated, editorial: [...record.editorial, { from: was, to: now, reason: `openspec-arch mv ${from} ${to}: citations rewritten`, by: options.by, at, ...(options.commit === undefined ? {} : { commit: options.commit }) }] };
        editorial.push(rename(owner));
      }
    }
    if (id !== record.id || updated.editorial !== record.editorial) {
      if (id !== record.id) writes.push({ path: acceptancePath(record.id), content: null });
      writes.push({ path: acceptancePath(id), content: serializeAcceptance(updated) });
    }
  }
  const changes = [...new Set([...project.architecture.overlays.keys(), ...project.specs.deltas.keys()])];
  const records = readRecords(project.source, changes);
  for (const [change, byConsumer] of records.reviews) {
    const view = change === "" ? undefined : change;
    const fb = new Fingerprinter(project, project.views.get(view));
    const fa = new Fingerprinter(after, after.views.get(view));
    for (const record of byConsumer.values()) {
      const consumer = rename(record.consumer);
      const updated: ReviewRecord = { consumer, dependencies: new Map() };
      let changed = consumer !== record.consumer;
      for (const [dep, entry] of record.dependencies) {
        const key = rename(dep);
        const next = { ...entry };
        if (isSupportedNormalizer(entry.normalizer)) {
          if (fb.consumer(record.consumer, entry.normalizer) === entry.consumerFingerprint) next.consumerFingerprint = fa.consumer(consumer, entry.normalizer) ?? entry.consumerFingerprint;
          if (fb.dependency(dep, entry.normalizer)?.fingerprint === entry.fingerprint) next.fingerprint = fa.dependency(key, entry.normalizer)?.fingerprint ?? entry.fingerprint;
        }
        changed ||= key !== dep || next.consumerFingerprint !== entry.consumerFingerprint || next.fingerprint !== entry.fingerprint;
        updated.dependencies.set(key, next);
      }
      if (!changed) continue;
      if (consumer !== record.consumer) writes.push({ path: reviewPath(record.consumer, view), content: null });
      writes.push({ path: reviewPath(consumer, view), content: serializeReview(updated) });
    }
  }
  for (const [key, byPrinciple] of records.triage) {
    const view = key === "" ? undefined : key;
    const fb = new Fingerprinter(project, project.views.get(view));
    const fa = new Fingerprinter(after, after.views.get(view));
    for (const t of byPrinciple.values()) {
      const principle = rename(t.principle);
      const affected = t.affected.map(rename);
      const outstanding = t.outstanding.map(rename);
      const was = isSupportedNormalizer(t.normalizer) ? fb.dependency(t.principle, t.normalizer)?.fingerprint : undefined;
      const fingerprint = was !== undefined && was === t.fingerprint ? (fa.dependency(principle, t.normalizer)?.fingerprint ?? t.fingerprint) : t.fingerprint;
      if (principle === t.principle && fingerprint === t.fingerprint && affected.join() === t.affected.join() && outstanding.join() === t.outstanding.join()) continue;
      if (principle !== t.principle) writes.push({ path: triagePath(t.principle, view), content: null });
      writes.push({ path: triagePath(principle, view), content: serializeTriage({ ...t, principle, fingerprint, affected, outstanding }) });
    }
  }
  writes = [...new Map(writes.map((w) => [w.path, w])).values()];

  // 5. The result must not break anything that wasn't broken.
  const final = await loadProject(root, { source: new PlannedSource(project.source, writes), beads: false });
  const label = { kind: "working-tree" as const };
  const errorsBefore = new Set(validateProject(project, { snapshot: label }).findings.filter((f) => f.severity === "error").map((f) => f.id));
  const introduced = validateProject(final, { snapshot: label }).findings.filter((f) => f.severity === "error" && !errorsBefore.has(f.id));
  if (introduced.length > 0) return { kind: "invalid", errors: introduced };

  const beads: MovePlan["beads"] = [];
  for (const bead of options.beads ?? []) {
    const list = citationsInText(bead.description, 1, 0).filter((c) => c.target.kind === "id" && c.target.id === from && c.offset !== undefined);
    if (list.length > 0) beads.push({ id: bead.id, description: applyEdits(bead.description, list.map((c) => ({ offset: c.offset!, length: from.length + 1, text: `§${to}` }))) });
  }
  const files = [...edits].map(([path, list]) => ({ path, edits: list.length })).sort((a, b) => (a.path < b.path ? -1 : 1));
  return { kind: "planned", plan: { old: from, new: to, writes, files, editorial: editorial.sort(), beads, expected: snapshot.expected(writes) } };
}
