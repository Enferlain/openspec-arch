/** Paths in search output and file reads, as context resolves them. */

/**
 * Hits in search output: `path:line:` for matches (grep -n, ripgrep, git
 * grep) and `path-line-` for context lines (-C). A file name may itself
 * contain `:12:` or `-12-`, so each possible split is tried in order and the
 * first naming an existing file wins.
 */
export function parseSearchOutput(text: string, exists: (path: string) => boolean): { path: string; line: number }[] {
  const hits: { path: string; line: number }[] = [];
  for (const raw of text.split("\n")) {
    for (const m of raw.matchAll(/([:-])(\d+)\1/g)) {
      const path = raw.slice(0, m.index);
      if (path === "" || !exists(path)) continue;
      hits.push({ path, line: Number(m[2]) });
      break;
    }
  }
  return hits;
}

/** The change a repository path belongs to: anything under `openspec/changes/<c>/` (design D11). */
export const changeOfPath = (path: string): string | undefined => {
  const m = /^openspec\/changes\/([^/]+)\//.exec(path);
  return m === null || m[1] === "archive" ? undefined : m[1];
};

