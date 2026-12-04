/** Regression tests for the reviews of group 12, each from the reviewer's scenario. */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";

let repo: TestRepo;
let bd: StubBd;
afterEach(() => {
  repo?.dispose();
  bd?.dispose();
});

const RUNSTATE = "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n- Identities survive restoration.\n";
const BASE = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "sources: ['library/**']\n",
  "openspec/architecture/runstate.md": RUNSTATE,
  "openspec/architecture/ids.yaml": "legacy:\n  D19: [runstate]\n  D7: [runstate.restoration]\n",
  "docs/design.md": "# Design\n\n### D6. Authority\n\nText.\n\n### D7. Obligations\n\nSee D6.\n\n### D8. Preparation\n\nText.\n\n### D9. Optimization\n\nText.\n",
};

async function cli(args: string[], answers: string[] = []) {
  let out = "";
  let err = "";
  const code = await main(args, {
    stdout: { write: (t) => void (out += t) },
    stderr: { write: (t) => void (err += t) },
    cwd: repo.root,
    env: bd.env({ ...process.env, OPENSPEC_ARCH_REVIEWER: "human:maintainer" }),
    interactive: answers.length > 0,
    ask: async () => answers.shift() ?? "",
  });
  return { code, out, err };
}
async function setup(extra: Record<string, string> = {}, accepted = true) {
  bd = createStubBd();
  const files = { ...BASE, ...extra };
  repo = createTestRepo(accepted ? await withAcceptance(files) : files);
}
const inventory = async (path = "docs/design.md") =>
  JSON.parse((await cli(["migrate", "inventory", path, "--json"])).out) as {
    headings: { text: string; depth: number; line: number; mapped?: string }[];
    identifiers: { identifier: string; citations: { path: string; line: number; range?: string }[] }[];
    unmapped: { text: string }[];
    memories: { candidates: { key: string; content: string; cites: string[]; mentions: string[]; candidates: string[] }[]; unmatched: number };
  };

describe("group 12 review: code", () => {
  it("1. a mapping entry pointing outside the project, or at a file not proposed, writes nothing", async () => {
    await setup({ "library/a.py": "# uses D19\n" });
    writeFileSync(join(repo.root, "..", "outside.txt"), "D19\n");
    writeFileSync(join(repo.root, "map.yaml"), JSON.stringify({ rewrites: [
      { at: "../outside.txt:1:1", from: "D19", to: "runstate", apply: true },
      { at: "openspec/architecture/ids.yaml:2:3", from: "D19", to: "runstate", apply: true },
    ] }));
    const r = await cli(["migrate", "rewrite-legacy", "--mapping", "map.yaml"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Rewrote 0 citations in 0 files.");
    expect(r.out).toContain("../outside.txt:1:1  no legacy citation rewrite-legacy would propose is there");
    expect(repo.read("../outside.txt")).toBe("D19\n");
    expect(repo.read("openspec/architecture/ids.yaml")).toBe(BASE["openspec/architecture/ids.yaml"]);
  });

  it("2. ids.yaml is never a citing location, nor proposed for rewriting; nor is anything under openspec/", async () => {
    // With no sources configured, every file Git knows of is searched: ids.yaml included, before the fix.
    await setup({ "openspec/arch.yaml": "{}\n", "library/a.py": "# uses D19\n", "openspec/architecture/notes.md": "---\nid: notes\n---\n# Notes\n\nFrom D19.\n" });
    const proposals = JSON.parse((await cli(["migrate", "rewrite-legacy", "--json"])).out) as { proposals: { at: string }[] };
    expect(proposals.proposals.map((p) => p.at)).toEqual(["library/a.py:1:8"]);
    const impact = (await cli(["impact", "runstate"])).out;
    expect(impact).toContain("  D19  library/a.py:1");
    expect(impact).not.toContain("openspec/architecture/ids.yaml:");
  });

  it("3. a comment line starting with # in code is a citation, not a heading declaring the identifier", async () => {
    await setup({ "library/a.py": "# D19 says one owner\n" });
    const proposals = JSON.parse((await cli(["migrate", "rewrite-legacy", "--json"])).out) as { proposals: { at: string }[] };
    expect(proposals.proposals.map((p) => p.at)).toEqual(["library/a.py:1:3"]);
  });

  it("3b. on a heading, only the identifier that opens it declares it; a later one is a citation", async () => {
    await setup({ "docs/design.md": "# Design\n\n### D7. Obligations (after D7 was split)\n\nText.\n" });
    const inv = await inventory();
    expect(inv.identifiers.find((i) => i.identifier === "D7")?.citations.map((c) => c.line)).toEqual([3]);
  });

  it("4. --import refuses text that was accepted and then edited, and never sweeps such sections in", async () => {
    await setup({}, false);
    // runstate.restoration accepted earlier, then edited; runstate never accepted.
    expect((await cli(["accept", "runstate.restoration", "--decision", "d"], ["y"])).code).toBe(0);
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("Identities survive restoration.", "Identities survive every restoration.") });
    repo.stage();
    repo.commit("edit");
    const named = await cli(["accept", "--import", "runstate.restoration", "--from", "docs/design.md:3-5"], ["y"]);
    expect(named.code).toBe(1);
    expect(named.err).toContain("'runstate.restoration' has an acceptance record (edited since it was accepted); --import is only for text never accepted");
    const area = await cli(["accept", "--import", "runstate", "--from", "docs/design.md:3-5"], ["y"]);
    expect(area.code, area.err).toBe(0);
    expect(area.out).toContain("Accepted: runstate.");
    expect(repo.read("openspec/.arch/acceptance/runstate.restoration.yaml")).not.toContain("imported-baseline");
  });

  it("5. --from a source with uncommitted changes is refused: the provenance commit must hold the text", async () => {
    await setup({}, false);
    repo.write({ "docs/design.md": `${BASE["docs/design.md"]}More.\n` });
    const r = await cli(["accept", "--import", "runstate", "--from", "docs/design.md:3-5"], ["y"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("'docs/design.md' has changes not committed: commit it first");
    repo.write({ "docs/new.md": "# New\n" });
    expect((await cli(["accept", "--import", "runstate", "--from", "docs/new.md"], ["y"])).err).toContain("'docs/new.md' isn't committed");
  });

  it("6. --from takes a single line, and a file named like ..foo is inside the project", async () => {
    await setup({ "..notes.md": "# Notes\n\nD19 rules.\n" }, false);
    const r = await cli(["accept", "--import", "runstate", "--from", "..notes.md:3"], ["y"]);
    expect(r.code, r.err).toBe(0);
    expect(repo.read("openspec/.arch/acceptance/runstate.yaml")).toContain("lines: 3-3");
  });

  it("7. a range like D6–D8 cites the identifiers it spans, and isn't proposed for rewriting", async () => {
    await setup({ "library/a.py": "# follows D6–D8 and (D6-D9)\n" });
    const inv = await inventory();
    for (const id of ["D7", "D8"]) expect(inv.identifiers.find((i) => i.identifier === id)?.citations.some((c) => c.path === "library/a.py" && c.range !== undefined)).toBe(true);
    expect(inv.identifiers.find((i) => i.identifier === "D9")?.citations.map((c) => c.range)).toEqual(["D6-D9"]);
    const proposals = JSON.parse((await cli(["migrate", "rewrite-legacy", "--json"])).out) as { proposals: unknown[] };
    expect(proposals.proposals).toEqual([]);
  });

  it("8. headings: C# keeps its #, setext headings count, front matter and fenced lines don't", async () => {
    await setup({ "docs/design.md": "---\ntitle: x\n# not a heading\n---\n# Learning C#\n\nD10. Setext\n----------\n\n```js\n# in code\n```js\n# still code\n```\n\n## After ##\n" });
    const inv = await inventory();
    expect(inv.headings.map((h) => [h.line, h.depth, h.text])).toEqual([
      [5, 1, "Learning C#"],
      [7, 2, "D10. Setext"],
      [16, 2, "After"],
    ]);
  });

  it("9. a heading matched only by title is marked as weak and accounts for nothing nested in it", async () => {
    await setup({ "docs/design.md": "# Design\n\n## Run state\n\n### Details\n\nText.\n" });
    const inv = await inventory();
    expect(inv.headings.find((h) => h.text === "Run state")?.mapped).toBe("same title as runstate (check it holds this content)");
    expect(inv.unmapped.map((h) => h.text)).toEqual(["Design", "Details"]);
  });

  it("11. a confirmed rewrite whose line changed since it was reviewed is skipped", async () => {
    await setup({ "library/a.py": "x = 1  # D19\n" });
    expect((await cli(["migrate", "rewrite-legacy", "--write-mapping", "map.yaml"])).code).toBe(0);
    const draft = repo.read("map.yaml");
    expect(draft).not.toMatch(/[&*]a\d/);
    writeFileSync(join(repo.root, "map.yaml"), draft.replace("apply: false", "apply: true"));
    repo.write({ "library/a.py": "y = 2  # D19\n" });
    const r = await cli(["migrate", "rewrite-legacy", "--mapping", "map.yaml"]);
    expect(r.out).toContain("library/a.py:1:10  the line changed since it was reviewed; propose again");
    expect(repo.read("library/a.py")).toBe("y = 2  # D19\n");
  });

  it("12. an unknown legacy identifier and an --identifier without a capturing group are refused", async () => {
    await setup();
    expect((await cli(["migrate", "rewrite-legacy", "D99"])).err).toContain("D99 isn't under 'legacy' in ids.yaml");
    expect((await cli(["migrate", "inventory", "docs/design.md", "--identifier", "^\\(D\\d+"])).err).toContain("needs a capturing group");
    expect(existsSync(join(repo.root, "map.yaml"))).toBe(false);
  });
});

describe("group 12 review: memories", () => {
  it("memories citing a §id, or an identifier with no legacy entry, are candidates too", async () => {
    await setup();
    bd.remember({ a: "Keep §runstate.restoration in mind.", b: "D8 bit us twice.", c: "Nothing relevant." });
    const inv = await inventory();
    expect(inv.memories).toEqual({
      candidates: [
        { key: "a", content: "Keep §runstate.restoration in mind.", cites: ["§runstate.restoration"], mentions: [], candidates: ["runstate.restoration"] },
        { key: "b", content: "D8 bit us twice.", cites: ["D8"], mentions: [], candidates: ["(unmapped D8)"] },
      ],
      unmatched: 1,
    });
  });
});
