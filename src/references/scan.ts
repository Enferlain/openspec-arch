import picomatch from "picomatch";
import type { ArchConfig } from "../config.js";
import { WorkingTreeSource, type FileSource, type ReadFailure } from "../integrations/git/file-source.js";
import type { CachedCitation, CodeScanCache } from "./scan-cache.js";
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
/** Directory listings, per source, shared by the glob lists of one load (sources, tests, instructions). */
const listings = new WeakMap<FileSource, Map<string, ReturnType<FileSource["list"]>>>();
function listOnce(source: FileSource, base: string): ReturnType<FileSource["list"]> {
  let bySource = listings.get(source);
  if (bySource === undefined) listings.set(source, (bySource = new Map()));
  // A listing of a directory above covers this one.
  for (const [dir, listed] of bySource) {
    if (dir === base) return listed;
    if (dir === "" || base.startsWith(`${dir}/`)) {
      const prefix = base === "" ? "" : `${base}/`;
      return { files: listed.files.filter((f) => f.startsWith(prefix)), failures: listed.failures.filter((f) => f.path.startsWith(prefix)), skipped: listed.skipped.filter((f) => f.path.startsWith(prefix)) };
    }
  }
  const listed = source.list(base);
  bySource.set(base, listed);
  return listed;
}

export function matchingFiles(source: FileSource, globs: string[], unread: ReadFailure[], skipped: string[]): Set<string> {
  const result = new Set<string>();
  const negative = globs.filter((g) => g.startsWith("!")).map((g) => picomatch(g.slice(1), { dot: true }));
  const excluded = (path: string): boolean => negative.some((isMatch) => isMatch(path));
  for (const glob of globs.filter((g) => !g.startsWith("!"))) {
    // A pattern without wildcards names a file: list its directory, not the file itself.
    const scanned = picomatch.scan(glob);
    const base = scanned.isGlob ? scanned.base : glob.includes("/") ? glob.slice(0, glob.lastIndexOf("/")) : "";
    const listed = listOnce(source, base);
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
export function scanCode(source: FileSource, config: ArchConfig, cache?: CodeScanCache): CodeScan {
  const unread: ReadFailure[] = [];
  const skipped: string[] = [];
  const instructions = matchingFiles(source, config.instructions, unread, skipped);
  const tests = matchingFiles(source, config.tests, unread, skipped);
  const sources = matchingFiles(source, config.sources, unread, skipped);
  const relationships: Relationship[] = [];
  const instructionTexts = new Map<string, string>();
  let filesScanned = 0;

  const all = [...new Set([...instructions, ...tests, ...sources])].filter((p) => !OPENSPEC.test(p)).sort();
  // Code files (not instruction files, whose text freshness needs) come from the cache when unchanged.
  const cacheable = cache !== undefined && source instanceof WorkingTreeSource;
  for (const path of all) {
    const stamp = cacheable && !instructions.has(path) ? cache.stamp(path) : undefined;
    const kind = tests.has(path) ? "verification" : "implementation";
    const push = (c: CachedCitation): void => {
      const r: Relationship = { kind, source: { kind: "file", path }, target: c.target, path, line: c.line };
      if (c.offset !== undefined) r.offset = c.offset;
      relationships.push(r);
    };
    const hit = stamp === undefined ? undefined : cache!.get(path, stamp.stamp);
    if (hit === "binary") {
      skipped.push(path);
      continue;
    }
    if (hit !== undefined) {
      filesScanned++;
      hit.forEach(push);
      continue;
    }
    const read = source.read(path);
    if (read.kind === "missing") continue;
    if (read.kind === "error") {
      unread.push({ path, message: read.message });
      continue;
    }
    if (read.text.includes("\0")) {
      skipped.push(path);
      if (stamp !== undefined && !stamp.racy) cache!.set(path, stamp.stamp, "binary");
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
    const found: CachedCitation[] = citationsInText(read.text, 1, 0).map((c) => ({ target: c.target, line: c.line, ...(c.offset === undefined ? {} : { offset: c.offset }) }));
    found.forEach(push);
    if (stamp !== undefined && !stamp.racy) cache!.set(path, stamp.stamp, found);
  }
  cache?.save(new Set(all.filter((p) => !instructions.has(p))));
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
