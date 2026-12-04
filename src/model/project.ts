import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { readConfig, type ArchConfig } from "../config.js";
import type { Diagnostic } from "../diagnostics.js";
import { DiskParseCache, readArchitecture, type ArchitectureSnapshot, type ParseCache } from "../documents/index.js";
import { useParseCache } from "../documents/parse.js";
import { gitPath } from "../integrations/git/git-sources.js";
import { listBeads, type BeadsRead } from "../integrations/beads/index.js";
import { WorkingTreeSource, type FileSource } from "../integrations/git/file-source.js";
import { readSpecs, type SpecSnapshot } from "../integrations/openspec/specs.js";
import { buildReferenceIndex, scanCode, type CodeScan, type ReferenceIndex } from "../references/index.js";
import { CodeScanCache } from "../references/scan-cache.js";
import { ViewCache } from "./view.js";

/**
 * Whether `dir` is an OpenSpec project root: it has an `openspec/` directory
 * holding OpenSpec's config or one of the directories OpenSpec and
 * openspec-arch use. A source folder that merely happens to be named
 * `openspec` (like `src/integrations/openspec/`) does not qualify.
 */
function isProjectRoot(dir: string): boolean {
  const base = join(dir, "openspec");
  try {
    if (!statSync(base).isDirectory()) return false;
  } catch {
    return false;
  }
  return ["config.yaml", "config.yml", "specs", "changes", "architecture", "arch.yaml"].some((entry) => existsSync(join(base, entry)));
}

/** The nearest directory at or above `start` that is an OpenSpec project root. */
export function findProjectRoot(start: string): string | undefined {
  let dir = start;
  for (;;) {
    if (isProjectRoot(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export interface Project {
  root: string;
  source: FileSource;
  config: ArchConfig;
  architecture: ArchitectureSnapshot;
  specs: SpecSnapshot;
  views: ViewCache;
  code: CodeScan;
  references: ReferenceIndex;
  /** The beads read live through bd, or why they couldn't be. */
  beads: BeadsRead;
  diagnostics: Diagnostic[];
}

export interface LoadOptions {
  /** Read beads through bd (default true). */
  beads?: boolean;
  bdBin?: string;
  env?: NodeJS.ProcessEnv;
  source?: FileSource;
  /** Parse cache; by default one under the Git directory (`false` disables it). */
  cache?: ParseCache | false;
}

/** Load the project's architecture, specs and references from one snapshot (the working tree by default). */
export async function loadProject(root: string, options: LoadOptions = {}): Promise<Project> {
  const source = options.source ?? new WorkingTreeSource(root);
  const { config, diagnostics: configDiagnostics } = readConfig(source);
  const cacheDir = options.cache === undefined ? gitPath(root, "openspec-arch/cache") : undefined;
  const cache = options.cache === false ? undefined : (options.cache ?? (cacheDir === undefined ? undefined : new DiskParseCache(cacheDir)));
  // Other Markdown parsed while loading (spec requirements, instruction files) goes through the same cache.
  useParseCache(cache);
  const architecture = readArchitecture(source, cache === undefined ? {} : { cache });
  const specs = readSpecs(source);
  // Code citations are cached beside the parse cache, for working-tree loads only.
  const scanCache = options.cache === false || cacheDir === undefined || !(source instanceof WorkingTreeSource) ? undefined : new CodeScanCache(root, cacheDir);
  const code = scanCode(source, config, scanCache);
  const beadOptions = { cwd: root, ...(options.bdBin === undefined ? {} : { bin: options.bdBin }), ...(options.env === undefined ? {} : { env: options.env }) };
  const beads: BeadsRead = options.beads === false ? { kind: "unavailable", reason: "bead reading disabled" } : await listBeads(beadOptions);
  const views = new ViewCache(architecture);
  const references = buildReferenceIndex({ architecture, specs, code, beads, views });
  // A change's own problems show only in its full view: an overlay section
  // duplicating an unreplaced accepted document, or accepted documents whose
  // area index the change renames. Diagnostics the accepted view already
  // reports are not repeated; the rest are labelled with their change.
  const key = (d: Diagnostic): string => JSON.stringify([d.code, d.path, d.line, d.message]);
  const acceptedKeys = new Set(views.get().set.diagnostics.map(key));
  const changeDiagnostics = [...architecture.overlays.keys()].flatMap((change) =>
    views
      .get(change)
      .set.diagnostics.filter((d) => !acceptedKeys.has(key(d)))
      .map((d) => (d.path.startsWith(`openspec/changes/${change}/`) ? d : { ...d, message: `in change '${change}': ${d.message}` })),
  );
  const diagnostics = [
    ...configDiagnostics,
    ...architecture.diagnostics,
    ...views.get().set.diagnostics,
    ...changeDiagnostics,
    ...architecture.registry.diagnostics,
    ...references.diagnostics,
  ];
  return { root, source, config, architecture, specs, views, code, references, beads, diagnostics };
}
