import { createRequire } from "node:module";
import type { Heading, Html, Root, RootContent } from "mdast";
import { toString } from "mdast-util-to-string";
import { parse as parseYaml } from "yaml";
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { parseCacheKey, type ParseCache } from "./cache.js";
import { isValidId, parseIdComment } from "./ids.js";

/** Where a document lives (spec: architecture-documents, architecture location). */
export type DocumentLocation = { kind: "accepted" } | { kind: "overlay"; change: string };

/** 1-based inclusive line range. `end < start` means the range is empty. */
export interface LineRange {
  start: number;
  end: number;
}

/** A `What holds` section and the content it governs. */
export interface GoverningSlice {
  headingLine: number;
  /** Lines of the governed content, excluding the `What holds` heading itself. */
  range: LineRange;
  /** Top-level nodes of the governed content. */
  nodes: RootContent[];
}

/** A document or an ID-bearing section. */
export interface Unit {
  id: string;
  kind: "document" | "section";
  /** Repository-relative path of the containing document. */
  path: string;
  heading?: { text: string; depth: number; line: number };
  /**
   * The containing unit within the same document: the innermost enclosing
   * ID-bearing section, or the document. Documents' parents are linked across
   * a view (see `tree.ts`).
   */
  parentId?: string;
  /** Governing dependencies declared without a citation. */
  requires: string[];
  /** Lines the unit covers, heading through its last content line. */
  range: LineRange;
  /** Index range `[start, end)` into the document's top-level nodes. */
  nodeRange: [number, number];
  /** Governing slices; normally zero or one. */
  governing: GoverningSlice[];
}

export interface ParsedDocument {
  path: string;
  /** Path relative to the architecture root of its view (`runstate/index.md`). */
  relPath: string;
  location: DocumentLocation;
  source: string;
  root: Root;
  frontmatter?: Record<string, unknown>;
  title?: string;
  /** The document unit; absent when the document has no valid ID. */
  document?: Unit;
  sections: Unit[];
  diagnostics: Diagnostic[];
}

const WHAT_HOLDS = /^what holds$/i;

/**
 * The Markdown parser, loaded on first use: with every document in the parse cache, a command (a hook, say)
 * never loads it, which saves about a tenth of a second at startup.
 */
let parser: ((source: string) => Root) | undefined;
function loadParser(): (source: string) => Root {
  if (parser === undefined) {
    const require = createRequire(import.meta.url);
    const { fromMarkdown } = require("mdast-util-from-markdown") as typeof import("mdast-util-from-markdown");
    const { frontmatterFromMarkdown } = require("mdast-util-frontmatter") as typeof import("mdast-util-frontmatter");
    const { gfmFromMarkdown } = require("mdast-util-gfm") as typeof import("mdast-util-gfm");
    const { frontmatter } = require("micromark-extension-frontmatter") as typeof import("micromark-extension-frontmatter");
    const { gfm } = require("micromark-extension-gfm") as typeof import("micromark-extension-gfm");
    const options = { extensions: [frontmatter(["yaml"]), gfm()], mdastExtensions: [frontmatterFromMarkdown(["yaml"]), gfmFromMarkdown()] };
    parser = (source) => fromMarkdown(source, options);
  }
  return parser;
}

/** The parse cache of the project being worked on, set by `loadProject`; used where no cache is passed. */
let shared: ParseCache | undefined;
export function useParseCache(cache: ParseCache | undefined): void {
  shared = cache;
}

/** Parse Markdown, through the shared parse cache when there is one. */
export function parseMarkdown(source: string): Root {
  return parseMarkdownCached(source, shared);
}

const startLine = (n: { position?: { start: { line: number } } | undefined }): number => n.position?.start.line ?? 0;
const endLine = (n: { position?: { end: { line: number } } | undefined }): number => n.position?.end.line ?? 0;

/** Parse Markdown through a cache when one is given. */
export function parseMarkdownCached(source: string, cache?: ParseCache): Root {
  if (cache === undefined) return loadParser()(source);
  const key = parseCacheKey(source);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const root = loadParser()(source);
  cache.set(key, root);
  return root;
}

export function parseDocument(path: string, relPath: string, location: DocumentLocation, source: string, cache?: ParseCache): ParsedDocument {
  const diagnostics: Diagnostic[] = [];
  const root = parseMarkdownCached(source, cache);
  const doc: ParsedDocument = { path, relPath, location, source, root, sections: [], diagnostics };

  // Frontmatter.
  const yamlNode = root.children[0]?.type === "yaml" ? root.children[0] : undefined;
  let fm: Record<string, unknown> | undefined;
  if (yamlNode !== undefined) {
    try {
      const value: unknown = parseYaml(yamlNode.value);
      if (value !== null && typeof value === "object" && !Array.isArray(value)) {
        fm = value as Record<string, unknown>;
      } else if (value !== null && value !== undefined) {
        diagnostics.push(diagnostic("malformed-frontmatter", "error", "frontmatter is not a mapping", path, { line: 1 }));
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
      diagnostics.push(diagnostic("malformed-frontmatter", "error", `frontmatter is not valid YAML: ${reason}`, path, { line: 1 }));
    }
  }
  if (fm !== undefined) doc.frontmatter = fm;

  const nodes = root.children;
  const bodyStart = yamlNode === undefined ? 0 : 1;
  const lastLine = source === "" ? 0 : source.split("\n").length - (source.endsWith("\n") ? 1 : 0);

  // Document unit.
  const docId = fm?.["id"];
  if (fm !== undefined && "status" in fm) {
    diagnostics.push(diagnostic("status-ignored", "warning", "'status' is ignored: authority is computed from location and records", path, { line: 1 }));
  }
  if (typeof fm?.["title"] === "string") doc.title = fm["title"];
  if (docId === undefined) {
    diagnostics.push(diagnostic("missing-document-id", "error", "document has no 'id' in its frontmatter", path, { line: 1 }));
  } else if (typeof docId !== "string" || !isValidId(docId)) {
    diagnostics.push(diagnostic("invalid-id", "error", `invalid document ID '${String(docId)}'`, path, { line: 1 }));
  } else {
    doc.document = {
      id: docId,
      kind: "document",
      path,
      requires: readRequires(fm?.["requires"], path, diagnostics),
      range: { start: 1, end: lastLine },
      nodeRange: [bodyStart, nodes.length],
      governing: [],
    };
  }

  // Headings and their extents: a heading's section ends at the next heading
  // of the same or higher level.
  const headings: { index: number; node: Heading; end: number }[] = [];
  nodes.forEach((node, index) => {
    if (node.type === "heading") headings.push({ index, node, end: nodes.length });
  });
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i]!;
    const next = headings.slice(i + 1).find((o) => o.node.depth <= h.node.depth);
    if (next !== undefined) h.end = next.index;
  }

  const rangeOf = (from: number, to: number, first: number): LineRange => {
    const last = to > from ? nodes[to - 1] : undefined;
    return { start: first, end: last === undefined ? first - 1 : endLine(last) };
  };

  // ID-bearing sections, with containment via a stack of open sections.
  const open: { unit: Unit; end: number }[] = [];
  const unitAt = new Map<number, Unit>();
  for (const h of headings) {
    while (open.length > 0 && open[open.length - 1]!.end <= h.index) open.pop();
    const following = nodes[h.index + 1];
    if (following?.type !== "html") continue;
    const parsed = parseIdComment((following as Html).value);
    if (parsed.kind === "not-an-id-comment") continue;
    const line = startLine(following);
    if (parsed.kind === "malformed") {
      diagnostics.push(diagnostic("malformed-id-comment", "error", `malformed ID comment: ${parsed.reason}`, path, { line }));
      continue;
    }
    const { id, requires } = parsed.comment;
    if (!isValidId(id)) {
      diagnostics.push(diagnostic("invalid-id", "error", `invalid section ID '${id}'`, path, { line }));
      continue;
    }
    const validRequires = requires.filter((r) => {
      if (isValidId(r)) return true;
      diagnostics.push(diagnostic("invalid-requires", "error", `'requires' entry '${r}' is not a valid ID`, path, { line, ids: [id] }));
      return false;
    });
    const unit: Unit = {
      id,
      kind: "section",
      path,
      heading: { text: toString(h.node), depth: h.node.depth, line: startLine(h.node) },
      requires: validRequires,
      range: { start: startLine(h.node), end: rangeOf(h.index, h.end, startLine(h.node)).end },
      nodeRange: [h.index, h.end],
      governing: [],
    };
    const parent = open[open.length - 1]?.unit ?? doc.document;
    if (parent !== undefined) unit.parentId = parent.id;
    doc.sections.push(unit);
    unitAt.set(h.index, unit);
    open.push({ unit, end: h.end });
  }

  // `What holds` slices belong to the innermost enclosing unit.
  const owners: { unit: Unit; start: number; end: number }[] = doc.sections.map((u) => ({ unit: u, start: u.nodeRange[0], end: u.nodeRange[1] }));
  const governingSpans: { start: number; end: number }[] = [];
  for (const h of headings) {
    if (!WHAT_HOLDS.test(toString(h.node).trim())) continue;
    const headingLine0 = startLine(h.node);
    if (unitAt.has(h.index)) {
      diagnostics.push(
        diagnostic("id-on-governing-heading", "error", "a 'What holds' heading cannot carry an ID; put the ID on the section that contains it", path, {
          line: headingLine0,
          ids: [unitAt.get(h.index)!.id],
        }),
      );
      continue;
    }
    if (governingSpans.some((g) => g.start < h.index && h.index < g.end)) {
      diagnostics.push(diagnostic("nested-governing", "error", "a 'What holds' sits inside another 'What holds'; governing slices must not overlap", path, { line: headingLine0 }));
      continue;
    }
    governingSpans.push({ start: h.index, end: h.end });
    const owner =
      owners.filter((o) => o.start < h.index && h.index < o.end).sort((a, b) => b.start - a.start)[0]?.unit ?? doc.document;
    const headingLine = startLine(h.node);
    if (owner === undefined) continue;
    const contentNodes = nodes.slice(h.index + 1, h.end);
    const slice: GoverningSlice = {
      headingLine,
      range: rangeOf(h.index + 1, h.end, contentNodes[0] === undefined ? headingLine + 1 : startLine(contentNodes[0])),
      nodes: contentNodes,
    };
    if (contentNodes.length === 0) {
      diagnostics.push(diagnostic("empty-governing", "warning", `'What holds' of '${owner.id}' is empty`, path, { line: headingLine, ids: [owner.id] }));
    }
    for (let i = h.index + 1; i < h.end; i++) {
      const nested = unitAt.get(i);
      if (nested !== undefined) {
        diagnostics.push(
          diagnostic("id-section-in-governing", "error", `section '${nested.id}' sits inside the 'What holds' of '${owner.id}'; governing slices must not overlap`, path, {
            line: nested.heading?.line,
            ids: [owner.id, nested.id],
          }),
        );
      }
    }
    if (owner.governing.length > 0) {
      diagnostics.push(
        diagnostic("multiple-governing", "warning", `'${owner.id}' has more than one 'What holds'; they are read together`, path, {
          line: headingLine,
          ids: [owner.id],
        }),
      );
    }
    owner.governing.push(slice);
  }

  return doc;
}

function readRequires(value: unknown, path: string, diagnostics: Diagnostic[]): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  const result: string[] = [];
  for (const entry of list) {
    if (typeof entry === "string" && isValidId(entry)) {
      result.push(entry);
    } else {
      diagnostics.push(diagnostic("invalid-requires", "error", `'requires' entry '${String(entry)}' is not a valid ID`, path, { line: 1 }));
    }
  }
  return result;
}

/** All units of a document: the document unit (if valid) followed by its sections. */
export function unitsOf(doc: ParsedDocument): Unit[] {
  return doc.document === undefined ? [...doc.sections] : [doc.document, ...doc.sections];
}

/** The source text of a line range. */
export function linesOf(doc: ParsedDocument, range: LineRange): string {
  if (range.end < range.start) return "";
  return doc.source.split("\n").slice(range.start - 1, range.end).join("\n");
}
