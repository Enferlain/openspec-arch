/**
 * Legacy identifiers (spec: architecture-migration, legacy crosswalk): the
 * historical names of design content, such as `D19`, and every place they are
 * cited. `ids.yaml` maps each to one or more architecture IDs under `legacy`;
 * a legacy citation resolves to those candidates and is never rewritten
 * without confirmation.
 */
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";
import { WorkingTreeSource } from "../integrations/git/file-source.js";
import type { Bead } from "../integrations/beads/index.js";
import type { Project } from "../model/project.js";
import { matchingFiles } from "../references/scan.js";

export type CitingKind = "code" | "test" | "markdown" | "bead" | "other";

export interface LegacyCitation {
  key: string;
  /** A repository path, or `bead:<id>`. */
  path: string;
  line: number;
  /** 0-based offset of the identifier in its line. */
  column: number;
  kind: CitingKind;
  /** The line, trimmed, for showing. */
  text: string;
  /** A Markdown heading that declares the identifier (`### D19. …`), not a citation of it. */
  declaration: boolean;
  /** Set when the citation is part of a range (`D6–D9` cites D7 and D8 too): the range as written. Ranges aren't rewritten. */
  range?: string;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A regular expression matching any of the identifiers as a whole word (not inside `D190` or `XD19`). */
export function legacyPattern(keys: string[]): RegExp | undefined {
  if (keys.length === 0) return undefined;
  // Longest first, so `D19a` wins over `D19`.
  const alternatives = [...new Set(keys)].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(escape);
  return new RegExp(`(?<![A-Za-z0-9_§.-])(${alternatives.join("|")})(?![A-Za-z0-9_])`, "g");
}

/**
 * Architecture IDs written without `§`, as whole IDs: `runstate.restoration` in `runstate.restoration.details`
 * is a different ID, and a trailing full stop ends a sentence, not the ID.
 */
export function bareIdsIn(text: string, ids: string[]): string[] {
  if (ids.length === 0) return [];
  const alternatives = [...new Set(ids)].sort((a, b) => b.length - a.length).map(escape);
  const pattern = new RegExp(`(?<![A-Za-z0-9_§.-])(${alternatives.join("|")})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_])`, "g");
  return [...new Set([...text.matchAll(pattern)].map((m) => m[1]!))];
}

/** A range of numbered identifiers: `D6–D9`, `D6-D9`, `D6 to D9`, `D6–9`. */
const RANGE = /(?<![A-Za-z0-9_§.-])([A-Z]{1,4}-?)(\d+)\s*(?:[–—-]|\bto\b)\s*(?:\1)?(\d+)(?![0-9A-Za-z_])/g;

/**
 * Every occurrence of the identifiers in a text. In Markdown, a heading that starts with an identifier
 * declares it (outside fenced code); the identifiers in `keys` a range spans are cited by it too.
 */
export function citationsOf(text: string, pattern: RegExp, path: string, kind: CitingKind, keys?: ReadonlySet<string>): LegacyCitation[] {
  const result: LegacyCitation[] = [];
  const lines = text.split("\n");
  let fence: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.replace(/\r$/, "");
    let heading: number | undefined;
    if (kind === "markdown") {
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (f !== null) {
        if (fence === undefined) fence = f[1]!;
        else if (line.trim().startsWith(fence[0]!.repeat(fence.length)) && /^ {0,3}[`~]+\s*$/.test(line)) fence = undefined;
      } else if (fence === undefined) {
        const h = /^ {0,3}#{1,6}\s+/.exec(line);
        if (h !== null) heading = h[0].length;
      }
    }
    // Ranges first; single matches inside them are the range's.
    const spans: [number, number][] = [];
    RANGE.lastIndex = 0;
    for (let r = RANGE.exec(line); r !== null; r = RANGE.exec(line)) {
      const [whole, prefix, from, to] = r as unknown as [string, string, string, string];
      const a = Number(from);
      const b = Number(to);
      if (b <= a || b - a > 200) continue;
      spans.push([r.index, r.index + whole.length]);
      for (let n = a; n <= b; n++) {
        const key = `${prefix}${n}`;
        if (keys?.has(key) === true) result.push({ key, path, line: i + 1, column: r.index, kind, text: line.trim(), declaration: false, range: whole });
      }
    }
    pattern.lastIndex = 0;
    for (let m = pattern.exec(line); m !== null; m = pattern.exec(line)) {
      if (spans.some(([a, b]) => m!.index >= a && m!.index < b)) continue;
      result.push({ key: m[1]!, path, line: i + 1, column: m.index, kind, text: line.trim(), declaration: heading !== undefined && m.index === heading });
    }
  }
  return result;
}

/** Text files to look in: the configured sources and tests plus every Markdown file, or, with none configured, every file Git knows of. */
export interface NotSearched {
  path: string;
  reason: string;
}

export function filesToScan(project: Project): { files: { path: string; kind: CitingKind }[]; listing: string; notSearched: NotSearched[] } {
  const { config, source } = project;
  const unread: { path: string; message: string }[] = [];
  const notSearched: NotSearched[] = [];
  const skipped: string[] = [];
  const tests = matchingFiles(source, config.tests, unread, skipped);
  const sources = matchingFiles(source, config.sources, unread, skipped);
  const kindOf = (p: string): CitingKind => (tests.has(p) ? "test" : sources.has(p) ? "code" : p.endsWith(".md") ? "markdown" : "other");
  let all: string[];
  let listing: string;
  if (config.sources.length === 0 && config.tests.length === 0) {
    all = gitFiles(project.root) ?? source.list("").files;
    listing = "every file Git tracks or would track (no sources or tests configured in arch.yaml)";
  } else {
    all = [...new Set([...sources, ...tests, ...source.list("").files.filter((p) => p.endsWith(".md"))])];
    listing = "configured sources and tests, and Markdown files";
  }
  // The crosswalk itself is no citation. Binary files hold none, but are listed as not searched.
  for (const p of all) if (BINARY.test(p)) notSearched.push({ path: p, reason: "binary" });
  for (const u of unread) notSearched.push({ path: u.path, reason: `can't be listed: ${u.message}` });
  for (const p of skipped) notSearched.push({ path: p, reason: "a symbolic link" });
  const files = all.filter((p) => p !== REGISTRY && !BINARY.test(p));
  return { files: files.sort().map((path) => ({ path, kind: kindOf(path) })), listing, notSearched: notSearched.sort((a, b) => (a.path < b.path ? -1 : 1)) };
}

/** Tracked and untracked-but-not-ignored files under the root, or undefined outside Git. */
function gitFiles(root: string): string[] | undefined {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    return [...new Set(out.split("\0").filter((p) => p !== ""))];
  } catch {
    return undefined;
  }
}

const MAX_BYTES = 4 * 1024 * 1024;
const REGISTRY = "openspec/architecture/ids.yaml";
const BINARY = /\.(png|jpe?g|gif|webp|bmp|ico|pdf|zip|gz|tgz|bz2|xz|7z|tar|whl|jar|so|dylib|dll|exe|bin|pt|pth|ckpt|safetensors|onnx|npy|npz|h5|pkl|parquet|woff2?|ttf|otf|mp[34]|wav|mov|avi|db|sqlite)$/i;

/** Every citation of the identifiers in the project's files and, when given, bead descriptions. */
/** Every citation of the identifiers; files that couldn't be searched are added to `notSearched` when given. */
export function scanLegacy(project: Project, keys: string[], beads: Bead[] = [], files = filesToScan(project).files, notSearched?: NotSearched[]): LegacyCitation[] {
  const pattern = legacyPattern(keys);
  if (pattern === undefined) return [];
  const skip = (path: string, reason: string): void => void notSearched?.push({ path, reason });
  const result: LegacyCitation[] = [];
  const keySet = new Set(keys);
  for (const { path, kind } of files) {
    // In the working tree, a file too large to be text is skipped before it is read.
    try {
      if (project.source instanceof WorkingTreeSource && statSync(join(project.root, path)).size > MAX_BYTES) {
        skip(path, "larger than 4 MB");
        continue;
      }
    } catch {
      continue; // listed by Git, gone from the working tree
    }
    const read = project.source.read(path);
    if (read.kind === "missing") continue;
    if (read.kind === "error") {
      skip(path, `can't be read: ${read.message}`);
      continue;
    }
    if (read.text.length > MAX_BYTES) {
      skip(path, "larger than 4 MB");
      continue;
    }
    if (read.text.includes("\0")) {
      skip(path, "binary");
      continue;
    }
    result.push(...citationsOf(read.text, pattern, path, kind, keySet));
  }
  for (const b of beads) result.push(...citationsOf(b.description, pattern, `bead:${b.id}`, "bead", keySet));
  return result;
}

/** The candidates a legacy identifier resolves to, from `ids.yaml`. */
export const candidatesOf = (project: Project, key: string): string[] => project.architecture.registry.legacy.get(key) ?? [];

/** Legacy identifiers mapping to an ID: what `impact` lists as legacy references to it. */
export function legacyKeysFor(project: Project, id: string): string[] {
  return [...project.architecture.registry.legacy].filter(([, ids]) => ids.includes(id)).map(([key]) => key).sort();
}
