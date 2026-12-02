import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Root } from "mdast";
import { packageVersion } from "../version.js";

/**
 * Cache of parsed Markdown trees keyed by content (design D4). Parsing is the
 * expensive step (about 1 ms per KB); hooks re-read the same files many times.
 * The cache is derived state: it lives under the Git directory, is never
 * tracked, and deleting it only costs time.
 */
export interface ParseCache {
  get(key: string): Root | undefined;
  set(key: string, root: Root): void;
}

/** Bumped when parsing changes in a way the package version would not capture. */
const CACHE_FORMAT = 1;

/** Packages whose versions decide what a parsed tree looks like. */
const PARSER_PACKAGES = ["mdast-util-from-markdown", "mdast-util-gfm", "micromark-extension-gfm", "mdast-util-frontmatter", "micromark-extension-frontmatter"];

let parserVersions: string | undefined;

/** Installed versions of the parser packages, found from each package's resolved entry point. */
export function installedParserVersions(): string {
  if (parserVersions !== undefined) return parserVersions;
  const versions = PARSER_PACKAGES.map((name) => {
    try {
      let dir = dirname(fileURLToPath(import.meta.resolve(name)));
      for (;;) {
        try {
          const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string; version?: string };
          if (pkg.name === name) return `${name}@${pkg.version ?? "?"}`;
        } catch {
          // Not this directory; keep walking up.
        }
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    } catch {
      // Unresolvable: fall through.
    }
    return `${name}@unknown`;
  });
  parserVersions = versions.join(",");
  return parserVersions;
}

/** Cache key of a Markdown source: its content, the cache format, the tool version and the parser versions. */
export function parseCacheKey(source: string): string {
  return createHash("sha256").update(`${CACHE_FORMAT}\0${packageVersion()}\0${installedParserVersions()}\0${source}`).digest("hex");
}

export class DiskParseCache implements ParseCache {
  constructor(readonly dir: string) {}

  private path(key: string): string {
    return join(this.dir, key.slice(0, 2), `${key}.json`);
  }

  get(key: string): Root | undefined {
    try {
      const value: unknown = JSON.parse(readFileSync(this.path(key), "utf8"));
      return value !== null && typeof value === "object" && (value as { type?: unknown }).type === "root" ? (value as Root) : undefined;
    } catch {
      // Missing or corrupt entries are simply parsed again.
      return undefined;
    }
  }

  set(key: string, root: Root): void {
    const target = this.path(key);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      mkdirSync(join(this.dir, key.slice(0, 2)), { recursive: true });
      writeFileSync(temp, JSON.stringify(root));
      renameSync(temp, target);
    } catch {
      // A cache that cannot be written only costs time; never leave the temp file behind.
      rmSync(temp, { force: true });
    }
  }
}

/** An in-memory cache, for tests and single runs. */
export class MemoryParseCache implements ParseCache {
  readonly entries = new Map<string, Root>();
  hits = 0;

  get(key: string): Root | undefined {
    const root = this.entries.get(key);
    if (root !== undefined) this.hits++;
    return root === undefined ? undefined : (structuredClone(root) as Root);
  }

  set(key: string, root: Root): void {
    this.entries.set(key, structuredClone(root) as Root);
  }
}
