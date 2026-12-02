import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { readConfig, type ArchConfig } from "../config.js";
import type { Diagnostic } from "../diagnostics.js";
import { readArchitecture, type ArchitectureSnapshot } from "../documents/index.js";
import { listBeads, type BeadsRead } from "../integrations/beads/index.js";
import { WorkingTreeSource, type FileSource } from "../integrations/git/file-source.js";
import { readSpecs, type SpecSnapshot } from "../integrations/openspec/specs.js";
import { buildReferenceIndex, scanCode, type ReferenceIndex } from "../references/index.js";

/** The nearest directory at or above `start` that contains `openspec/`. */
export function findProjectRoot(start: string): string | undefined {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, "openspec"))) return dir;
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
  references: ReferenceIndex;
  diagnostics: Diagnostic[];
}

export interface LoadOptions {
  /** Read beads through bd (default true). */
  beads?: boolean;
  bdBin?: string;
  env?: NodeJS.ProcessEnv;
  source?: FileSource;
}

/** Load the project's architecture, specs and references from one snapshot (the working tree by default). */
export async function loadProject(root: string, options: LoadOptions = {}): Promise<Project> {
  const source = options.source ?? new WorkingTreeSource(root);
  const { config, diagnostics: configDiagnostics } = readConfig(source);
  const architecture = readArchitecture(source);
  const specs = readSpecs(source);
  const code = scanCode(source, config);
  const beadOptions = { cwd: root, ...(options.bdBin === undefined ? {} : { bin: options.bdBin }), ...(options.env === undefined ? {} : { env: options.env }) };
  const beads: BeadsRead = options.beads === false ? { kind: "unavailable", reason: "bead reading disabled" } : await listBeads(beadOptions);
  const references = buildReferenceIndex({ architecture, specs, code, beads });
  const diagnostics = [
    ...configDiagnostics,
    ...architecture.diagnostics,
    ...architecture.accepted.diagnostics,
    ...[...architecture.overlays.values()].flatMap((s) => s.diagnostics),
    ...architecture.registry.diagnostics,
    ...references.diagnostics,
  ];
  return { root, source, config, architecture, specs, references, diagnostics };
}
