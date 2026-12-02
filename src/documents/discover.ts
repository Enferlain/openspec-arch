import type { FileSource } from "../integrations/git/file-source.js";
import type { DocumentLocation } from "./parse.js";

export const ARCHITECTURE_DIR = "openspec/architecture";
export const CHANGES_DIR = "openspec/changes";
export const REGISTRY_PATH = `${ARCHITECTURE_DIR}/ids.yaml`;

export interface ArchitectureFile {
  path: string;
  relPath: string;
  location: DocumentLocation;
}

/**
 * Markdown files that are architecture: accepted documents under
 * `openspec/architecture/` and each active change's overlays under
 * `openspec/changes/<change>/architecture/`. Archived changes are not active.
 */
export function discoverArchitectureFiles(source: FileSource): ArchitectureFile[] {
  const files: ArchitectureFile[] = [];
  for (const path of source.list(ARCHITECTURE_DIR)) {
    if (path.endsWith(".md")) files.push({ path, relPath: path.slice(ARCHITECTURE_DIR.length + 1), location: { kind: "accepted" } });
  }
  const overlay = /^openspec\/changes\/([^/]+)\/architecture\/(.+\.md)$/;
  for (const path of source.list(CHANGES_DIR)) {
    const match = overlay.exec(path);
    if (match === null) continue;
    const change = match[1]!;
    if (change === "archive") continue;
    files.push({ path, relPath: match[2]!, location: { kind: "overlay", change } });
  }
  return files;
}
