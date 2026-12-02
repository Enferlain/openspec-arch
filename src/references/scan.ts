import picomatch from "picomatch";
import type { ArchConfig } from "../config.js";
import type { FileSource, ReadFailure } from "../integrations/git/file-source.js";
import { citationsInText } from "./citations.js";
import type { Relationship } from "./relationships.js";

/** Coverage of a scan: what was looked at, and what could not be. */
export interface ScanCoverage {
  filesScanned: number;
  /** Binary files matched by a glob and skipped. */
  skipped: string[];
  unread: ReadFailure[];
}

export interface CodeScan {
  relationships: Relationship[];
  coverage: ScanCoverage;
}

const ARCHITECTURE = /^openspec\/(?:architecture\/|changes\/[^/]+\/architecture\/)/;

function matchingFiles(source: FileSource, globs: string[], unread: ReadFailure[]): Set<string> {
  const result = new Set<string>();
  for (const glob of globs) {
    const base = picomatch.scan(glob).base;
    const listed = source.list(base);
    unread.push(...listed.failures);
    const isMatch = picomatch(glob, { dot: true });
    for (const path of listed.files) if (isMatch(path)) result.add(path);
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
  const tests = matchingFiles(source, config.tests, unread);
  const sources = matchingFiles(source, config.sources, unread);
  const relationships: Relationship[] = [];
  const skipped: string[] = [];
  let filesScanned = 0;

  const all = [...new Set([...tests, ...sources])].filter((p) => !ARCHITECTURE.test(p)).sort();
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
    const kind = tests.has(path) ? "verification" : "implementation";
    for (const c of citationsInText(read.text)) {
      relationships.push({ kind, source: { kind: "file", path }, target: c.target, path, line: c.line });
    }
  }
  return { relationships, coverage: { filesScanned, skipped, unread } };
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
