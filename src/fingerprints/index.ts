/**
 * Canonical Markdown rendering, versioned normalizers and hashing (design D5;
 * spec: architecture-freshness, Markdown-aware fingerprints, fingerprint
 * scope, versioned normalization).
 */
import { createHash } from "node:crypto";
import type { Nodes, RootContent } from "mdast";
import { parseMarkdown, type ParsedDocument, type Unit } from "../documents/parse.js";
import type { Requirement } from "../integrations/openspec/specs.js";

/** A canonical form: plain JSON, so serialization is unambiguous. */
type Canonical = string | number | boolean | null | Canonical[];

export const CURRENT_NORMALIZER = 1;

export interface Fingerprint {
  /** `sha256:<hex>` */
  value: string;
  normalizer: number;
}

/** Collapse whitespace runs (including line breaks) to one space. */
const collapse = (text: string): string => text.replace(/\s+/g, " ");

/**
 * Normalizer 1. What it ignores: whitespace runs and line wrapping in prose,
 * `*` vs `_` emphasis markers, list bullet characters and numbering, table
 * alignment and padding. What it keeps: every word and punctuation mark,
 * emphasis and code spans, list nesting, item order and ordered-vs-unordered,
 * table structure, and code blocks byte for byte.
 */
function inline1(nodes: readonly Nodes[]): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        out += collapse(node.value);
        break;
      case "emphasis":
        out += `*${inline1(node.children)}*`;
        break;
      case "strong":
        out += `**${inline1(node.children)}**`;
        break;
      case "delete":
        out += `~~${inline1(node.children)}~~`;
        break;
      case "inlineCode":
        out += `\`${node.value}\``;
        break;
      case "break":
        out += " ";
        break;
      case "link":
        out += `[${inline1(node.children)}](${node.url})`;
        break;
      case "image":
        out += `![${collapse(node.alt ?? "")}](${node.url})`;
        break;
      case "linkReference":
        out += `[${inline1(node.children)}][${node.identifier}]`;
        break;
      case "imageReference":
        out += `![${collapse(node.alt ?? "")}][${node.identifier}]`;
        break;
      case "footnoteReference":
        out += `[^${node.identifier}]`;
        break;
      case "html":
        out += collapse(node.value);
        break;
      default:
        if ("children" in node) out += inline1(node.children as Nodes[]);
        else if ("value" in node && typeof node.value === "string") out += collapse(node.value);
    }
  }
  return out;
}

const inlineText = (nodes: readonly Nodes[]): string => collapse(inline1(nodes)).trim();

function block1(node: Nodes): Canonical {
  switch (node.type) {
    case "paragraph":
      return ["p", inlineText(node.children)];
    case "heading":
      return ["h", node.depth, inlineText(node.children)];
    case "list":
      return ["list", node.ordered === true ? "ordered" : "unordered", node.children.map(block1)];
    case "listItem":
      return ["item", node.checked === true ? "checked" : node.checked === false ? "unchecked" : null, node.children.map(block1)];
    case "blockquote":
      return ["quote", node.children.map(block1)];
    case "code":
      return ["code", node.lang ?? null, node.meta ?? null, node.value];
    case "table":
      return ["table", node.children.map((row) => row.children.map((cell) => inlineText(cell.children)))];
    case "thematicBreak":
      return ["hr"];
    case "html":
      return ["html", node.value.trim()];
    case "definition":
      return ["def", node.identifier, node.url, node.title ?? null];
    case "footnoteDefinition":
      return ["footnote", node.identifier, node.children.map(block1)];
    case "yaml":
      return ["yaml", node.value];
    default:
      return "children" in node ? [node.type, (node.children as Nodes[]).map(block1)] : [node.type, inlineText([node])];
  }
}

const NORMALIZERS: Record<number, (nodes: readonly RootContent[]) => Canonical> = {
  1: (nodes) => nodes.map(block1),
};

export function isSupportedNormalizer(version: number): boolean {
  return version in NORMALIZERS;
}

/** The canonical form of a list of top-level nodes under a normalizer version. */
export function canonicalize(nodes: readonly RootContent[], normalizer = CURRENT_NORMALIZER): Canonical {
  const render = NORMALIZERS[normalizer];
  if (render === undefined) throw new Error(`unsupported normalizer version ${normalizer}`);
  return render(nodes);
}

function hash(value: Canonical): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

const sortedUnique = (ids: readonly string[]): string[] => [...new Set(ids)].sort();

/**
 * The governing fingerprint of a unit: its governing slices plus its
 * `requires` set, independent of order. The unit's own ID is not part of it,
 * so moving or renaming a unit does not change it.
 */
export function governingFingerprint(unit: Unit, normalizer = CURRENT_NORMALIZER): Fingerprint {
  const content = unit.governing.map((slice) => canonicalize(slice.nodes, normalizer));
  return { value: hash(["governing", content, sortedUnique(unit.requires)]), normalizer };
}

/** Frontmatter keys that are bookkeeping rather than content. */
const BOOKKEEPING_KEYS = new Set(["id", "arch-base"]);

function canonicalFrontmatter(frontmatter: Record<string, unknown> | undefined): Canonical {
  if (frontmatter === undefined) return null;
  const entries = Object.keys(frontmatter)
    .filter((k) => !BOOKKEEPING_KEYS.has(k))
    .sort()
    .map((k): Canonical => {
      const v = frontmatter[k];
      return [k, k === "requires" && Array.isArray(v) ? sortedUnique(v.map(String)) : JSON.parse(JSON.stringify(v ?? null)) as Canonical];
    });
  return entries;
}

/**
 * The fingerprint of a whole document: every node, explanatory text
 * included. An overlay's `base` uses it, so accepting an overlay never
 * overwrites intervening edits to details (design D6). The document ID and
 * the overlay's own `arch-base` are excluded.
 */
export function documentFingerprint(doc: ParsedDocument, normalizer = CURRENT_NORMALIZER): Fingerprint {
  const body = doc.root.children.filter((n) => n.type !== "yaml");
  return { value: hash(["document", canonicalFrontmatter(doc.frontmatter), canonicalize(body, normalizer)]), normalizer };
}

/** The fingerprint of an OpenSpec requirement: its whole block, scenarios included. */
export function requirementFingerprint(requirement: Requirement, normalizer = CURRENT_NORMALIZER): Fingerprint {
  return { value: hash(["requirement", canonicalize(parseMarkdown(requirement.block).children, normalizer)]), normalizer };
}
