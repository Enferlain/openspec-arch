import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocument } from "../../src/documents/parse.js";
import { parseRegistry } from "../../src/documents/registry.js";

/** Fenced code blocks of a given language in a documentation file. */
export function fencedBlocks(path: string, lang: string): string[] {
  const text = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const blocks: string[] = [];
  const fence = new RegExp("^```" + lang + "\\n([\\s\\S]*?)^```$", "gm");
  for (let m = fence.exec(text); m !== null; m = fence.exec(text)) blocks.push(m[1] ?? "");
  return blocks;
}

describe("docs/documents.md examples", () => {
  const markdown = fencedBlocks("docs/documents.md", "markdown");
  const yaml = fencedBlocks("docs/documents.md", "yaml");

  it("has examples to check", () => {
    expect(markdown.length).toBeGreaterThanOrEqual(3);
    expect(yaml).toHaveLength(1);
  });

  it.each(markdown.map((block, i) => [i, block] as const))("markdown example %i parses without errors or warnings", (_, block) => {
    const doc = parseDocument("openspec/architecture/example.md", "example.md", { kind: "accepted" }, block);
    expect(doc.diagnostics).toEqual([]);
    expect(doc.document).toBeDefined();
  });

  it("the What holds example assigns each slice to its unit", () => {
    const doc = parseDocument("openspec/architecture/example.md", "example.md", { kind: "accepted" }, markdown[2]!);
    expect(doc.document?.governing).toHaveLength(1);
    expect(doc.sections.find((s) => s.id === "runstate.publication")?.governing).toHaveLength(1);
  });

  it("the registry example parses without errors", () => {
    expect(parseRegistry("openspec/architecture/ids.yaml", yaml[0]).diagnostics).toEqual([]);
  });
});
