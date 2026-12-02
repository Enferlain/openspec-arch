/**
 * Canonical Markdown rendering, versioned normalizers and hashing (design D5;
 * spec: architecture-freshness, Markdown-aware fingerprints, fingerprint
 * scope, versioned normalization).
 */
import { createHash } from "node:crypto";
import type { Definition, Nodes, PhrasingContent, Root, RootContent } from "mdast";
import { parseMarkdown, type ParsedDocument, type Unit } from "../documents/parse.js";
import type { Requirement } from "../integrations/openspec/specs.js";

/**
 * A canonical form: plain JSON. Every construct is a tagged array, so literal
 * text can never collide with markup (`\*a\*` is the string "*a*", emphasis
 * is `["em", …]`).
 */
type Canonical = string | number | boolean | null | Canonical[];

export const CURRENT_NORMALIZER = 1;

export interface Fingerprint {
  /** `sha256:<hex>` */
  value: string;
  normalizer: number;
}

/** Link reference definitions of a document, by identifier: a reference's meaning is its target. */
export type Definitions = Map<string, Definition>;

export function definitionsOf(root: Root): Definitions {
  const result: Definitions = new Map();
  const visit = (node: Nodes): void => {
    if (node.type === "definition" && !result.has(node.identifier)) result.set(node.identifier, node);
    if ("children" in node) for (const child of node.children) visit(child as Nodes);
  };
  visit(root);
  return result;
}

/** Prose normalization: Unicode NFC, and every whitespace run as one space. */
const prose = (text: string): string => text.normalize("NFC").replace(/\s+/g, " ");

/**
 * Normalizer 1, inline content. Text is normalized as prose; everything else
 * is tagged and keeps its exact content: code spans, URLs and titles are
 * verbatim, a hard break stays a break, and a reference link carries its
 * definition's target wherever that definition sits in the document.
 */
function inline1(nodes: readonly PhrasingContent[], defs: Definitions): Canonical[] {
  const out: Canonical[] = [];
  const pushText = (text: string): void => {
    const last = out[out.length - 1];
    if (typeof last === "string") out[out.length - 1] = prose(last + text);
    else out.push(prose(text));
  };
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        pushText(node.value);
        break;
      case "emphasis":
        out.push(["em", inline1(node.children, defs)]);
        break;
      case "strong":
        out.push(["strong", inline1(node.children, defs)]);
        break;
      case "delete":
        out.push(["del", inline1(node.children, defs)]);
        break;
      case "inlineCode":
        out.push(["code", node.value]);
        break;
      case "break":
        out.push(["br"]);
        break;
      case "link":
        out.push(["link", node.url, node.title ?? null, inline1(node.children, defs)]);
        break;
      case "image":
        // mdast keeps only the alt text's plain content, so formatting inside alt text is not seen.
        out.push(["img", node.url, node.title ?? null, prose(node.alt ?? "")]);
        break;
      case "linkReference": {
        const def = defs.get(node.identifier);
        out.push(["link", def?.url ?? null, def?.title ?? null, inline1(node.children, defs), ["ref", node.identifier]]);
        break;
      }
      case "imageReference": {
        const def = defs.get(node.identifier);
        out.push(["img", def?.url ?? null, def?.title ?? null, prose(node.alt ?? ""), ["ref", node.identifier]]);
        break;
      }
      case "footnoteReference":
        out.push(["fnref", node.identifier]);
        break;
      case "html":
        out.push(["html", node.value]);
        break;
      default: {
        // Phrasing types from extensions not listed above.
        const other = node as Nodes;
        out.push([other.type, "children" in other ? inline1(other.children as PhrasingContent[], defs) : null]);
      }
    }
  }
  // Whitespace at the edges of a block is layout, not content.
  if (typeof out[0] === "string") out[0] = out[0].replace(/^ /, "");
  const last = out.length - 1;
  if (typeof out[last] === "string") out[last] = (out[last] as string).replace(/ $/, "");
  return out.filter((c) => c !== "");
}

function block1(node: Nodes, defs: Definitions): Canonical {
  const blocks = (children: readonly Nodes[]): Canonical[] => children.map((c) => block1(c, defs));
  switch (node.type) {
    case "paragraph":
      return ["p", inline1(node.children, defs)];
    case "heading":
      return ["h", node.depth, inline1(node.children, defs)];
    case "list":
      // Bullet characters and numbering style are ignored; the start number is kept
      // ("step 3" can be cited), as are nesting, order and ordered-vs-unordered.
      return ["list", node.ordered === true ? ["ordered", node.start ?? 1] : "unordered", blocks(node.children)];
    case "listItem":
      return ["item", node.checked === true ? "checked" : node.checked === false ? "unchecked" : null, blocks(node.children)];
    case "blockquote":
      return ["quote", blocks(node.children)];
    case "code":
      return ["codeblock", node.lang ?? null, node.meta ?? null, node.value];
    case "table":
      return ["table", node.children.map((row) => row.children.map((cell) => inline1(cell.children, defs)))];
    case "thematicBreak":
      return ["hr"];
    case "html":
      return ["html", node.value.trim()];
    case "definition":
      return ["def", node.identifier, node.url, node.title ?? null];
    case "footnoteDefinition":
      return ["footnote", node.identifier, blocks(node.children)];
    case "yaml":
      return ["yaml", node.value];
    default:
      return "children" in node ? [node.type, blocks(node.children as Nodes[])] : [node.type, null];
  }
}

const NORMALIZERS: Record<number, (nodes: readonly RootContent[], defs: Definitions) => Canonical> = {
  1: (nodes, defs) => nodes.map((n) => block1(n, defs)),
};

export function isSupportedNormalizer(version: number): boolean {
  return version in NORMALIZERS;
}

/**
 * The canonical form of top-level nodes under a normalizer version.
 * `definitions` resolves reference links whose definitions lie outside `nodes`.
 */
export function canonicalize(nodes: readonly RootContent[], normalizer = CURRENT_NORMALIZER, definitions: Definitions = new Map()): Canonical {
  const render = NORMALIZERS[normalizer];
  if (render === undefined) throw new Error(`unsupported normalizer version ${normalizer}`);
  return render(nodes, definitions);
}

function hash(value: Canonical): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

const sortedUnique = (ids: readonly string[]): string[] => [...new Set(ids)].sort();

/**
 * The governing fingerprint of a unit of `doc`: its governing slices plus its
 * `requires` set, independent of order. The unit's own ID is not part of it,
 * so moving or renaming a unit does not change it.
 */
export function governingFingerprint(doc: ParsedDocument, unit: Unit, normalizer = CURRENT_NORMALIZER): Fingerprint {
  const defs = definitionsOf(doc.root);
  const content = unit.governing.map((slice) => canonicalize(slice.nodes, normalizer, defs));
  return { value: hash(["governing", content, sortedUnique(unit.requires)]), normalizer };
}

/**
 * Frontmatter keys left out of a document fingerprint. The document ID is
 * kept: an overlay's base must notice a document whose identity changed, even
 * though a governing fingerprint ignores IDs.
 */
const BOOKKEEPING_KEYS = new Set(["arch-base"]);

/** A YAML value in canonical form: mappings sorted by key at every level, and no value lost to JSON. */
function canonicalValue(value: unknown): Canonical {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : ["number", String(value)];
  if (typeof value === "bigint") return ["number", value.toString()];
  if (value instanceof Date) return ["date", Number.isNaN(value.getTime()) ? "invalid" : value.toISOString()];
  if (Array.isArray(value)) return ["seq", value.map(canonicalValue)];
  if (value instanceof Map) return ["map", [...value.entries()].map(([k, v]): Canonical => [String(k), canonicalValue(v)]).sort((a, b) => ((a as string[])[0]! < (b as string[])[0]! ? -1 : 1))];
  if (typeof value === "object") {
    return [
      "map",
      Object.keys(value)
        .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
        .sort()
        .map((k): Canonical => [k, canonicalValue((value as Record<string, unknown>)[k])]),
    ];
  }
  return ["other", String(value)];
}

function canonicalFrontmatter(frontmatter: Record<string, unknown> | undefined): Canonical {
  if (frontmatter === undefined) return null;
  return Object.keys(frontmatter)
    .filter((k) => !BOOKKEEPING_KEYS.has(k) && frontmatter[k] !== undefined)
    .sort()
    .map((k): Canonical => {
      const v = frontmatter[k];
      if (k === "requires") return [k, sortedUnique((Array.isArray(v) ? v : [v]).map(String))];
      return [k, canonicalValue(v)];
    });
}

/**
 * The fingerprint of a whole document: every node, explanatory text
 * included. An overlay's `base` uses it, so accepting an overlay never
 * overwrites intervening edits to details (design D6). The document ID is
 * included; only the overlay's own `arch-base` is excluded.
 */
export function documentFingerprint(doc: ParsedDocument, normalizer = CURRENT_NORMALIZER): Fingerprint {
  const body = doc.root.children.filter((n) => n.type !== "yaml");
  return { value: hash(["document", canonicalFrontmatter(doc.frontmatter), canonicalize(body, normalizer, definitionsOf(doc.root))]), normalizer };
}

/** The fingerprint of an OpenSpec requirement: its whole block, scenarios included. */
export function requirementFingerprint(requirement: Requirement, normalizer = CURRENT_NORMALIZER): Fingerprint {
  const root = parseMarkdown(requirement.block);
  return { value: hash(["requirement", canonicalize(root.children, normalizer, definitionsOf(root))]), normalizer };
}
