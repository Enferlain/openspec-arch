/**
 * ID syntax and the section ID comment (spec: architecture-documents).
 */

/** `[a-z][a-z0-9-]*(\.[a-z0-9-]+)*` */
export const ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*$/;

export function isValidId(id: string): boolean {
  return ID_PATTERN.test(id);
}

/** The prefix an ID names by convention (`runstate.publication` → `runstate`), if any. */
export function idPrefix(id: string): string | undefined {
  const dot = id.lastIndexOf(".");
  return dot === -1 ? undefined : id.slice(0, dot);
}

export function lastSegment(id: string): string {
  return id.slice(id.lastIndexOf(".") + 1);
}

export interface IdComment {
  id: string;
  requires: string[];
}

export type IdCommentParse =
  | { kind: "not-an-id-comment" }
  | { kind: "malformed"; reason: string }
  | { kind: "ok"; comment: IdComment };

const COMMENT = /^<!--([\s\S]*)-->$/;

/**
 * Parse the HTML comment that follows a heading:
 * `<!-- id: <id> [requires: <id>, <id>…] -->`.
 * A comment that does not start with `id:` is not an ID comment.
 */
export function parseIdComment(html: string): IdCommentParse {
  const text = html.trim();
  const match = COMMENT.exec(text);
  if (match === null) {
    // `<!-- id: x --> trailing text` is an ID comment gone wrong, not prose.
    const opened = /^<!--\s*id\s*:/.exec(text);
    return opened === null ? { kind: "not-an-id-comment" } : { kind: "malformed", reason: "unexpected text after the comment" };
  }
  const body = (match[1] ?? "").trim();
  if (!/^id\s*:/.test(body)) return { kind: "not-an-id-comment" };

  const parts = /^id\s*:\s*(\S+)(?:\s+requires\s*:\s*([\s\S]*))?$/.exec(body);
  if (parts === null) return { kind: "malformed", reason: `expected 'id: <id> [requires: <id>, …]', found '${body}'` };
  const id = parts[1] ?? "";
  const requiresText = parts[2];
  const requires =
    requiresText === undefined
      ? []
      : requiresText
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s !== "");
  if (requiresText !== undefined && requires.length === 0) {
    return { kind: "malformed", reason: "'requires:' lists no IDs" };
  }
  return { kind: "ok", comment: { id, requires } };
}
