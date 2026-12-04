/** Regression tests for the external review of group 12, each from the reviewer's scenario. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";

let repo: TestRepo;
let bd: StubBd;
afterEach(() => {
  repo?.dispose();
  bd?.dispose();
});

const DESIGN = [
  "# Design", // 1
  "",
  "### D19. Run state", // 3
  "",
  "Owners publish together.",
  "",
  "#### Publication", // 7
  "",
  "One swap.",
  "",
  "#### Restoration", // 11
  "",
  "Identities survive.",
  "",
].join("\n");
const RUNSTATE = "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- Owners publish together.\n\n## Swapping\n<!-- id: runstate.swap -->\n\n### What holds\n\n- One swap.\n";
const FILES = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "sources: ['library/**']\n",
  "docs/design.md": DESIGN,
  "openspec/architecture/runstate.md": RUNSTATE,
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
type Inventory = { headings: { text: string; mapped?: string; partly?: string }[]; unmapped: { text: string }[]; notSearched: { path: string; reason: string }[]; memories: { candidates: { key: string; cites: string[]; mentions: string[] }[] } };
const inventory = async () => JSON.parse((await cli(["migrate", "inventory", "docs/design.md", "--json"])).out) as Inventory;
const heading = (inv: Inventory, text: string) => inv.headings.find((h) => h.text === text)!;

describe("external review of group 12", () => {
  it("1. imported lines that start a section but don't cover it leave it, and what's nested outside them, unaccounted for", async () => {
    bd = createStubBd();
    repo = createTestRepo(FILES);
    expect((await cli(["accept", "--import", "runstate", "--from", "docs/design.md:3-9"], ["y"])).code).toBe(0);
    const inv = await inventory();
    expect(heading(inv, "D19. Run state").mapped).toBeUndefined();
    expect(heading(inv, "D19. Run state").partly).toBe("4 of its 6 non-blank lines imported as runstate, runstate.swap");
    expect(heading(inv, "Publication").mapped).toBe("imported as runstate, runstate.swap (docs/design.md:3-9)");
    expect(heading(inv, "Restoration").mapped).toBeUndefined();
    expect(inv.unmapped.map((h) => h.text)).toEqual(["Design", "D19. Run state", "Restoration"]);
    expect((await cli(["migrate", "inventory", "docs/design.md"])).out).toContain("D19  docs/design.md:3  ### D19. Run state  (partly: 4 of its 6 non-blank lines imported as runstate, runstate.swap)");
  });

  it("1b. a legacy entry maps its own heading only, not what's nested in it", async () => {
    bd = createStubBd();
    repo = createTestRepo({ ...FILES, "openspec/architecture/ids.yaml": "legacy:\n  D19: [runstate]\n" });
    const inv = await inventory();
    expect(heading(inv, "D19. Run state").mapped).toBe("legacy D19 → runstate");
    expect(inv.unmapped.map((h) => h.text)).toEqual(["Design", "Publication", "Restoration"]);
  });

  it("2. two confirmed rewrites on one line both apply", async () => {
    bd = createStubBd();
    repo = createTestRepo({ ...FILES, "openspec/architecture/ids.yaml": "legacy:\n  D19: [runstate]\n  D6: [runstate.swap]\n", "library/a.py": "# Implements D6 and D19.\n" });
    await cli(["migrate", "rewrite-legacy", "--write-mapping", "map.yaml"]);
    writeFileSync(join(repo.root, "map.yaml"), repo.read("map.yaml").replaceAll("apply: false", "apply: true"));
    const r = await cli(["migrate", "rewrite-legacy", "--mapping", "map.yaml"]);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.out).toContain("Rewrote 2 citations in 1 file.");
    expect(repo.read("library/a.py")).toBe("# Implements §runstate.swap and §runstate.\n");
  });

  it("3. a whole-file import accounts for every heading in it", async () => {
    bd = createStubBd();
    repo = createTestRepo(FILES);
    expect((await cli(["accept", "--import", "runstate", "--from", "docs/design.md"], ["y"])).code).toBe(0);
    const inv = await inventory();
    expect(inv.unmapped).toEqual([]);
    expect(heading(inv, "Design").mapped).toBe("imported as runstate, runstate.swap (docs/design.md:1-13)");
  });

  it("3b. lines imported from a revision of the source that changed since are a hint to check, not coverage", async () => {
    bd = createStubBd();
    repo = createTestRepo(FILES);
    expect((await cli(["accept", "--import", "runstate", "--from", "docs/design.md:3-13"], ["y"])).code).toBe(0);
    const commit = repo.git("rev-parse", "HEAD").slice(0, 7);
    repo.commitFiles({ "docs/design.md": `# Design\n\nAn introduction that moves every line.\n\n${DESIGN.split("\n").slice(2).join("\n")}` }, "reword");
    const inv = await inventory();
    expect(heading(inv, "D19. Run state").mapped).toBeUndefined();
    expect(heading(inv, "D19. Run state").partly).toBe(`imported as runstate, runstate.swap from ${commit}, but docs/design.md changed since: check those lines still hold this text`);
  });

  it("4. a longer dotted ID isn't the shorter one, and ranges in memories expand only to known identifiers", async () => {
    bd = createStubBd();
    repo = createTestRepo({ ...FILES, "openspec/architecture/ids.yaml": "legacy:\n  D19: [runstate]\n" });
    bd.remember({ longer: "See runstate.swap.details for why.", exact: "runstate.swap, then publish.", range: "Decisions D17–D19 hold." });
    const mem = (await inventory()).memories.candidates;
    expect(mem.map((m) => [m.key, m.cites, m.mentions])).toEqual([
      ["exact", [], ["runstate.swap"]],
      ["range", ["D19"], []],
    ]);
  });

  it("5. files the search skipped are listed, so the report says what it can't vouch for", async () => {
    bd = createStubBd();
    repo = createTestRepo({ ...FILES, "openspec/arch.yaml": "{}\n", "assets/diagram.png": "PNG", "library/huge.py": `# D19\n${"x".repeat(5 * 1024 * 1024)}\n` });
    const inv = await inventory();
    expect(inv.notSearched).toEqual([
      { path: "assets/diagram.png", reason: "binary" },
      { path: "library/huge.py", reason: "larger than 4 MB" },
    ]);
    expect((await cli(["migrate", "inventory", "docs/design.md"])).out).toContain("Not searched for citations (2):\n  assets/diagram.png  binary\n  library/huge.py  larger than 4 MB");
  });
});
