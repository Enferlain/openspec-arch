import type { Nodes, Root } from "mdast";

/**
 * The citation grammar (spec: architecture-references, citation syntax).
 *
 * `§<id>` cites an architecture ID; `§spec:<capability>[/<requirement-slug>]`
 * cites an OpenSpec capability or requirement. A citation ends at the first
 * character the grammar does not allow, so a sentence's final `.` is never
 * part of it. `\§` is an escape, not a citation.
 */
const CITATION = /(\\?)§(spec:[a-z0-9-]+(?:\/[a-z0-9-]+)*|[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*)/g;

export type CitationTarget = { kind: "id"; id: string } | { kind: "spec"; ref: string };

export interface Citation {
  target: CitationTarget;
  /** The citation as written, including `§`. */
  raw: string;
  /** 1-based line. */
  line: number;
}

export function targetKey(target: CitationTarget): string {
  return target.kind === "id" ? target.id : `spec:${target.ref}`;
}

export function formatTarget(target: CitationTarget): string {
  return `§${targetKey(target)}`;
}

/** Citations in plain text (code, tests, bead descriptions). `firstLine` is the line `text` starts on. */
export function citationsInText(text: string, firstLine = 1): Citation[] {
  const result: Citation[] = [];
  let line = firstLine;
  let scanned = 0;
  for (const match of text.matchAll(CITATION)) {
    const index = match.index;
    for (let i = text.indexOf("\n", scanned); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) line++;
    scanned = index;
    if (match[1] === "\\") continue;
    let body = match[2]!;
    // `§spec:` followed by something that is not a valid reference is a
    // broken spec citation, not a citation of an ID named `spec`.
    if (body === "spec" && text[index + match[0].length] === ":") {
      body = `spec:${/^[^\s)\],;]*/.exec(text.slice(index + match[0].length + 1))?.[0] ?? ""}`;
    }
    const target: CitationTarget = body.startsWith("spec:") ? { kind: "spec", ref: body.slice(5) } : { kind: "id", id: body };
    result.push({ target, raw: `§${body}`, line });
  }
  return result;
}

/** Node types whose text is never a citation: code, inline code, raw HTML (including ID comments) and frontmatter. */
const SKIPPED = new Set(["code", "inlineCode", "html", "yaml"]);

/** Citations in a Markdown tree, skipping code, inline code and HTML. */
export function citationsInMarkdown(root: Root): Citation[] {
  const result: Citation[] = [];
  const visit = (node: Nodes): void => {
    if (SKIPPED.has(node.type)) return;
    if (node.type === "text") {
      result.push(...citationsInText(node.value, node.position?.start.line ?? 1));
      return;
    }
    if ("children" in node) for (const child of node.children) visit(child as Nodes);
  };
  visit(root);
  return result.sort((a, b) => a.line - b.line);
}
