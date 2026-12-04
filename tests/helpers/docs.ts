import { readFileSync } from "node:fs";

/** Fenced code blocks of a given language in a documentation file (path relative to the repository root). */
export function fencedBlocks(path: string, lang: string): string[] {
  const text = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const blocks: string[] = [];
  const fence = new RegExp("^```" + lang + "\\n([\\s\\S]*?)^```$", "gm");
  for (let m = fence.exec(text); m !== null; m = fence.exec(text)) blocks.push(m[1] ?? "");
  return blocks;
}
