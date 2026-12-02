import type { FileSource, ReadFailure } from "../integrations/git/file-source.js";
import type { DocumentLocation } from "./parse.js";

export const ARCHITECTURE_DIR = "openspec/architecture";
export const CHANGES_DIR = "openspec/changes";
export const REGISTRY_PATH = `${ARCHITECTURE_DIR}/ids.yaml`;

export interface ArchitectureFile {
  path: string;
  relPath: string;
  location: DocumentLocation;
}

export interface Discovery {
  files: ArchitectureFile[];
  /** Directories that could not be listed: their architecture, if any, was not seen. */
  failures: ReadFailure[];
}

/**
 * Markdown files that are architecture: accepted documents under
 * `openspec/architecture/` and each active change's overlays under
 * `openspec/changes/<change>/architecture/`. Archived changes are not active.
 */
export function discoverArchitectureFiles(source: FileSource): Discovery {
  const files: ArchitectureFile[] = [];
  const accepted = source.list(ARCHITECTURE_DIR);
  for (const path of accepted.files) {
    if (path.endsWith(".md")) files.push({ path, relPath: path.slice(ARCHITECTURE_DIR.length + 1), location: { kind: "accepted" } });
  }
  const changes = source.list(CHANGES_DIR);
  const overlay = /^openspec\/changes\/([^/]+)\/architecture\/(.+\.md)$/;
  for (const path of changes.files) {
    const match = overlay.exec(path);
    if (match === null) continue;
    const change = match[1]!;
    if (change === "archive") continue;
    files.push({ path, relPath: match[2]!, location: { kind: "overlay", change } });
  }
  return { files, failures: [...accepted.failures, ...changes.failures] };
}
