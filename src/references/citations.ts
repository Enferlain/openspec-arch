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
  /**
   * Offset of the `§` in the source text, when it is known exactly. `--fix`
   * rewrites only these bytes.
   */
  offset?: number;
}

export function targetKey(target: CitationTarget): string {
  return target.kind === "id" ? target.id : `spec:${target.ref}`;
}

export function formatTarget(target: CitationTarget): string {
  return `§${targetKey(target)}`;
}

/**
 * Citations in plain text (code, tests, bead descriptions). `firstLine` is
 * the line `text` starts on; `baseOffset`, when given, is where `text` starts
 * in its file, so each citation gets its exact offset.
 */
export function citationsInText(text: string, firstLine = 1, baseOffset?: number): Citation[] {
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
    const citation: Citation = { target, raw: `§${body}`, line };
    if (baseOffset !== undefined) citation.offset = baseOffset + index;
    result.push(citation);
  }
  return result;
}

/** Node types whose text is never a citation: code, inline code, raw HTML (including ID comments) and frontmatter. */
const SKIPPED = new Set(["code", "inlineCode", "html", "yaml"]);

/**
 * Citations in a Markdown tree, skipping code, inline code and HTML. With the
 * document's `source`, each citation also gets its exact offset: a text node
 * whose source span reads the same as its value maps directly; otherwise
 * (escapes or entities inside it) the n-th occurrence of the citation in the
 * node's span is the n-th in its value.
 */
export function citationsInMarkdown(root: Root, source?: string): Citation[] {
  const result: Citation[] = [];
  const visit = (node: Nodes): void => {
    if (SKIPPED.has(node.type)) return;
    if (node.type === "text") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      const found = citationsInText(node.value, node.position?.start.line ?? 1);
      if (source !== undefined && start !== undefined && end !== undefined) {
        const span = source.slice(start, end);
        if (span === node.value) {
          const direct = citationsInText(node.value, node.position?.start.line ?? 1, start);
          result.push(...direct);
          return;
        }
        // Escapes or entities make the source differ from the value. Map the
        // n-th occurrence of the citation's text in the value (escaped
        // occurrences included) to the n-th in the source span, but only when
        // both contain it equally often; otherwise the offset stays unknown
        // and --fix leaves the citation alone.
        const located = citationsInText(node.value, node.position?.start.line ?? 1, 0);
        const count = (text: string, raw: string): number[] => {
          const at: number[] = [];
          for (let i = text.indexOf(raw); i !== -1; i = text.indexOf(raw, i + 1)) at.push(i);
          return at;
        };
        for (const [k, c] of found.entries()) {
          const inValue = count(node.value, c.raw);
          const inSpan = count(span, c.raw);
          if (inValue.length !== inSpan.length) continue;
          const n = inValue.indexOf(located[k]!.offset!);
          if (n !== -1) c.offset = start + inSpan[n]!;
        }
      }
      result.push(...found);
      return;
    }
    if ("children" in node) for (const child of node.children) visit(child as Nodes);
  };
  visit(root);
  return result.sort((a, b) => a.line - b.line);
}
