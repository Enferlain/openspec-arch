import picomatch from "picomatch";
import type { ArchConfig } from "../config.js";
import type { FileSource, ReadFailure } from "../integrations/git/file-source.js";
import { parseMarkdown } from "../documents/parse.js";
import { citationsInMarkdown, citationsInText } from "./citations.js";
import type { Relationship } from "./relationships.js";

/** Coverage of a scan: what was looked at, and what could not be. */
export interface ScanCoverage {
  filesScanned: number;
  /** Matched files not scanned: binary files and symbolic links. */
  skipped: string[];
  unread: ReadFailure[];
}

export interface CodeScan {
  relationships: Relationship[];
  /** Enrolled instruction files' contents, by path: they are freshness consumers. */
  instructionTexts: Map<string, string>;
  coverage: ScanCoverage;
}

/** Nothing under `openspec/` is code: architecture, specs, changes and archives have their own readers. */
const OPENSPEC = /^openspec\//;

/**
 * Files matching a glob list. Patterns starting with `!` exclude what the
 * positive patterns include, as in `.gitignore`-style lists.
 */
export function matchingFiles(source: FileSource, globs: string[], unread: ReadFailure[], skipped: string[]): Set<string> {
  const result = new Set<string>();
  const negative = globs.filter((g) => g.startsWith("!")).map((g) => picomatch(g.slice(1), { dot: true }));
  const excluded = (path: string): boolean => negative.some((isMatch) => isMatch(path));
  for (const glob of globs.filter((g) => !g.startsWith("!"))) {
    // A pattern without wildcards names a file: list its directory, not the file itself.
    const scanned = picomatch.scan(glob);
    const base = scanned.isGlob ? scanned.base : glob.includes("/") ? glob.slice(0, glob.lastIndexOf("/")) : "";
    const listed = source.list(base);
    unread.push(...listed.failures);
    const isMatch = picomatch(glob, { dot: true });
    for (const path of listed.files) if (isMatch(path) && !excluded(path)) result.add(path);
    for (const s of listed.skipped) if (isMatch(s.path) && !excluded(s.path) && !skipped.includes(s.path)) skipped.push(s.path);
  }
  return result;
}

/**
 * Scan configured source and test files for citations (spec:
 * architecture-references, code and test citations). Architecture documents
 * are never scanned as code. A citation inside a string literal counts like
 * one in a comment (design: Risks).
 */
export function scanCode(source: FileSource, config: ArchConfig): CodeScan {
  const unread: ReadFailure[] = [];
  const skipped: string[] = [];
  const instructions = matchingFiles(source, config.instructions, unread, skipped);
  const tests = matchingFiles(source, config.tests, unread, skipped);
  const sources = matchingFiles(source, config.sources, unread, skipped);
  const relationships: Relationship[] = [];
  const instructionTexts = new Map<string, string>();
  let filesScanned = 0;

  const all = [...new Set([...instructions, ...tests, ...sources])].filter((p) => !OPENSPEC.test(p)).sort();
  for (const path of all) {
    const read = source.read(path);
    if (read.kind === "missing") continue;
    if (read.kind === "error") {
      unread.push({ path, message: read.message });
      continue;
    }
    if (read.text.includes("\0")) {
      skipped.push(path);
      continue;
    }
    filesScanned++;
    if (instructions.has(path)) {
      // Instruction files are usually Markdown: code and comments in them are not citations.
      instructionTexts.set(path, read.text);
      const found = path.endsWith(".md") ? citationsInMarkdown(parseMarkdown(read.text), read.text) : citationsInText(read.text, 1, 0);
      for (const c of found) {
        const r: Relationship = { kind: "instruction", source: { kind: "file", path }, target: c.target, path, line: c.line };
        if (c.offset !== undefined) r.offset = c.offset;
        relationships.push(r);
      }
      continue;
    }
    const kind = tests.has(path) ? "verification" : "implementation";
    for (const c of citationsInText(read.text, 1, 0)) {
      const r: Relationship = { kind, source: { kind: "file", path }, target: c.target, path, line: c.line };
      if (c.offset !== undefined) r.offset = c.offset;
      relationships.push(r);
    }
  }
  return { relationships, instructionTexts, coverage: { filesScanned, skipped: skipped.sort(), unread } };
}

/** Work relationships from bead descriptions (spec: architecture-references, bead citations). */
export function beadRelationships(beads: { id: string; description: string }[]): Relationship[] {
  const result: Relationship[] = [];
  for (const bead of beads) {
    for (const c of citationsInText(bead.description)) {
      result.push({ kind: "work", source: { kind: "bead", id: bead.id }, target: c.target, path: `bead:${bead.id}`, line: c.line });
    }
  }
  return result;
}
