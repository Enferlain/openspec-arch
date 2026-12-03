/**
 * Marked blocks in text files that openspec-arch owns, inside files it
 * doesn't: the managed block in AGENTS.md/CLAUDE.md and generated
 * instruction blocks. Everything outside a block stays byte-identical.
 */
export interface Block {
  /** Offsets of the BEGIN marker's line start and the END marker's line end. */
  start: number;
  end: number;
  /** The BEGIN marker's argument (e.g. the IDs of a generated block). */
  argument: string;
  /** The text between the markers. */
  body: string;
  /** 1-based line of the BEGIN marker. */
  line: number;
}

export type BlockScan = { kind: "ok"; blocks: Block[] } | { kind: "damaged"; line: number; message: string };

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Find every `<!-- BEGIN <tag>[ <argument>] -->` … `<!-- END <tag> -->` pair; unbalanced markers are damage. */
export function findBlocks(text: string, tag: string): BlockScan {
  const begin = new RegExp(`^<!-- BEGIN ${escape(tag)}(?:[: ]\\s*(.*?))? -->\\r?$`);
  const end = new RegExp(`^<!-- END ${escape(tag)} -->\\r?$`);
  const blocks: Block[] = [];
  let open: { start: number; argument: string; line: number; bodyStart: number } | undefined;
  let offset = 0;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = offset + line.length + 1;
    const b = begin.exec(line);
    if (b !== null) {
      if (open !== undefined) return { kind: "damaged", line: i + 1, message: `a second BEGIN ${tag} marker before the END of the one at line ${open.line}` };
      open = { start: offset, argument: (b[1] ?? "").trim(), line: i + 1, bodyStart: Math.min(next, text.length) };
    } else if (end.test(line)) {
      if (open === undefined) return { kind: "damaged", line: i + 1, message: `an END ${tag} marker without its BEGIN` };
      blocks.push({ start: open.start, end: offset + line.replace(/\r$/, "").length, argument: open.argument, body: text.slice(open.bodyStart, offset), line: open.line });
      open = undefined;
    }
    offset = next;
  }
  if (open !== undefined) return { kind: "damaged", line: open.line, message: `the BEGIN ${tag} marker at line ${open.line} has no END` };
  return { kind: "ok", blocks };
}

/** The file's line ending, so inserted text matches it. */
export const eolOf = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n");

/** Text with `\n` line endings converted to the file's. */
export const withEol = (text: string, eol: string): string => (eol === "\n" ? text : text.replace(/\r?\n/g, eol));
