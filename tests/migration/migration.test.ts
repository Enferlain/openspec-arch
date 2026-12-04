/** Migration (task group 12.1-12.3): inventory, the legacy crosswalk and confirmed rewrites, imported baselines. */
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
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

const DESIGN = [
  "# Trainer rework", // 1
  "",
  "## Context", // 3
  "",
  "Why the rework.",
  "",
  "### D6. One run authority owns participant state", // 7
  "",
  "The authority is single.",
  "",
  "### D19. Identities across restoration", // 11
  "",
  "Identities survive restoration; see D6.",
  "",
  "#### Notes", // 15
  "",
  "Details.",
  "",
  "### D8. Preparation is one coherent job", // 19
  "",
  "One job, two failure paths.",
  "",
].join("\n");

const RUNSTATE = "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n- Identities survive restoration.\n";
const PRINCIPLES = "---\nid: principles\n---\n# Principles\n\n## What holds\n\n- One authority.\n";
const FILES = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "sources: ['library/**']\ntests: ['tests/**']\n",
  "openspec/changes/rework/design.md": DESIGN,
  "library/runstate/__init__.py": '"""The run state (D19, D21)."""\n',
  "library/runstate/owners.py": 'def mint():\n    """Mints references, never reused (D19, Identities across restoration)."""\n',
  "tests/test_owners.py": "# Covers D19 and D190 (not D19).\n",
};
const LEGACY = "legacy:\n  D19: [runstate, runstate.restoration]\n  D6: [principles]\n";

async function cli(args: string[], options: { interactive?: boolean; answers?: string[] } = {}) {
  let out = "";
  let err = "";
  const answers = [...(options.answers ?? [])];
  const code = await main(args, {
    stdout: { write: (t) => void (out += t) },
    stderr: { write: (t) => void (err += t) },
    cwd: repo.root,
    env: bd.env({ ...process.env, OPENSPEC_ARCH_REVIEWER: "human:maintainer" }),
    interactive: options.interactive ?? false,
    ask: async () => answers.shift() ?? "",
  });
  return { code, out, err };
}

async function setup(extra: Record<string, string> = {}, accepted = true) {
  bd = createStubBd();
  const files = { ...FILES, "openspec/architecture/runstate.md": RUNSTATE, "openspec/architecture/principles.md": PRINCIPLES, ...extra };
  repo = createTestRepo(accepted ? await withAcceptance(files) : files);
}

describe("12.1 migrate inventory", () => {
  it("lists each historical identifier with its heading, size and every citing location, and changes nothing", async () => {
    await setup();
    bd.seed([{ id: "x-1", title: "Restore", description: "Implements D19 for restoration." }]);
    const r = await cli(["migrate", "inventory", "openspec/changes/rework/design.md"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("  openspec/changes/rework/design.md  21 lines");
    expect(r.out).toContain("  D19  D19. Identities across restoration  openspec/changes/rework/design.md:11  8 lines");
    expect(r.out).toContain("    cited 5 times (code 2, test 2, bead 1):");
    expect(r.out).toContain('      library/runstate/__init__.py:1  """The run state (D19, D21)."""');
    expect(r.out).toContain("      library/runstate/owners.py:2");
    expect(r.out).toContain("      tests/test_owners.py:1  # Covers D19 and D190 (not D19).");
    expect(r.out).toContain("      bead:x-1  Implements D19 for restoration.");
    // D6 is cited from the design text itself.
    expect(r.out).toContain("    cited 1 time (markdown 1):\n      openspec/changes/rework/design.md:13  Identities survive restoration; see D6.");
    expect(repo.git("status", "--porcelain")).toBe("");
    expect(bd.calls().map((c) => c[0])).toEqual(["list", "memories"]);
  });

  it("reports headings and identifiers nothing in the architecture accounts for", async () => {
    await setup({ "openspec/architecture/ids.yaml": LEGACY });
    const r = JSON.parse((await cli(["migrate", "inventory", "openspec/changes/rework/design.md", "--json"])).out) as { unmapped: { text: string; identifier?: string }[]; headings: { text: string; mapped?: string }[] };
    expect(r.unmapped.map((h) => h.text)).toEqual(["Trainer rework", "Context", "D8. Preparation is one coherent job"]);
    expect(r.headings.find((h) => h.text === "Notes")?.mapped).toBe('within D19 (openspec/changes/rework/design.md:11)');
    expect(r.headings.find((h) => h.text.startsWith("D19"))?.mapped).toBe("legacy D19 → runstate, runstate.restoration");
    const text = (await cli(["migrate", "inventory", "openspec/changes/rework/design.md"])).out;
    expect(text).toContain("  D8  openspec/changes/rework/design.md:19  ### D8. Preparation is one coherent job");
  });

  it("a section of the same title, or an imported baseline from its lines, accounts for a heading", async () => {
    await setup({ "openspec/architecture/prep.md": "---\nid: prep\n---\n# Preparation is one coherent job\n\n## What holds\n\n- One job.\n" });
    const r = JSON.parse((await cli(["migrate", "inventory", "openspec/changes/rework/design.md", "--json"])).out) as { headings: { text: string; mapped?: string }[] };
    expect(r.headings.find((h) => h.text.startsWith("D8"))?.mapped).toBe("same title as prep (check it holds this content)");
  });

  it("a Beads memory citing a legacy identifier mapped to principles is a migration candidate for principles", async () => {
    await setup({ "openspec/architecture/ids.yaml": LEGACY });
    bd.remember({ "one-authority": "Only the run authority may write participant state (D6); two writers corrupted run 41." });
    const r = await cli(["migrate", "inventory", "openspec/changes/rework/design.md"]);
    expect(r.out).toContain("  one-authority: cites D6 → candidate for principles");
    expect(bd.calls().filter((c) => c[0] !== "list" && c[0] !== "memories")).toEqual([]);
  });

  it("memories mentioning a dotted ID without §, or repeating a source heading's title, are candidates; the rest are counted", async () => {
    await setup({ "openspec/architecture/ids.yaml": LEGACY });
    bd.remember({
      bare: "runstate.restoration decides what survives; not runstate.restorations.",
      title: "Remember: identities   across RESTORATION are never reused (run 41).",
      plain: "Run state matters, and Context too.",
      other: "Use uv, not pip.",
    });
    const r = JSON.parse((await cli(["migrate", "inventory", "openspec/changes/rework/design.md", "--json"])).out) as { memories: { candidates: { key: string; mentions: string[]; candidates: string[] }[]; unmatched: number } };
    expect(r.memories.candidates.map((m) => [m.key, m.mentions, m.candidates])).toEqual([
      ["bare", ["runstate.restoration"], ["runstate.restoration"]],
      ["title", ['"Identities across restoration" (openspec/changes/rework/design.md:11)'], ["runstate", "runstate.restoration"]],
    ]);
    expect(r.memories.unmatched).toBe(2);
    const text = (await cli(["migrate", "inventory", "openspec/changes/rework/design.md"])).out;
    expect(text).toContain('  title: mentions "Identities across restoration" (openspec/changes/rework/design.md:11) → candidate for runstate, runstate.restoration');
    expect(text).toContain("  2 other memories cite or mention nothing here; one may still restate a rule: review them with bd memories");
  });

  it("a memory repeating the title of a heading nothing accounts for points at that heading", async () => {
    await setup();
    bd.remember({ prep: "Preparation is one coherent job, so retry the whole of it." });
    const text = (await cli(["migrate", "inventory", "openspec/changes/rework/design.md"])).out;
    expect(text).toContain('  prep: mentions "Preparation is one coherent job" (openspec/changes/rework/design.md:19) → candidate for (unmapped openspec/changes/rework/design.md:19)');
  });

  it("a custom identifier pattern, and refusals", async () => {
    await setup({ "docs/adr.md": "# ADRs\n\n## ADR-7: Use one queue\n\nText.\n" });
    const r = JSON.parse((await cli(["migrate", "inventory", "docs/adr.md", "--json"])).out) as { identifiers: { identifier: string }[] };
    expect(r.identifiers.map((i) => i.identifier)).toEqual(["ADR-7"]);
    expect((await cli(["migrate", "inventory", "docs/adr.md", "--identifier", "^ADR"])).err).toContain("needs a capturing group");
    expect((await cli(["migrate", "inventory", "nope.md"])).code).toBe(1);
  });
});

describe("12.2 legacy crosswalk and confirmed rewrites", () => {
  it("a legacy citation with two candidates is listed under both by impact, and nothing changes", async () => {
    await setup({ "openspec/architecture/ids.yaml": LEGACY });
    for (const id of ["runstate", "runstate.restoration"]) {
      const r = await cli(["impact", id]);
      expect(r.out).toContain("legacy (4): citations of D19, which ids.yaml maps to it");
      expect(r.out).toContain(`  D19 (also a candidate: ${id === "runstate" ? "runstate.restoration" : "runstate"})  library/runstate/__init__.py:1`);
    }
    expect(repo.git("status", "--porcelain")).toBe("");
  });

  it("partial confirmation in a mapping file: exactly the confirmed citations change", async () => {
    await setup({ "openspec/architecture/ids.yaml": LEGACY });
    const draft = await cli(["migrate", "rewrite-legacy", "D19", "--write-mapping", "map.yaml"]);
    expect(draft.out).toContain("Wrote 4 proposed rewrites to map.yaml, none confirmed.");
    const mapping = parseYaml(repo.read("map.yaml")) as { rewrites: { at: string; to: string | null; apply: boolean; candidates: string[] }[] };
    expect(mapping.rewrites.map((r) => r.at)).toEqual(["library/runstate/__init__.py:1:19", "library/runstate/owners.py:2:40", "tests/test_owners.py:1:10", "tests/test_owners.py:1:28"]);
    expect(mapping.rewrites[0]).toMatchObject({ to: null, apply: false, candidates: ["runstate", "runstate.restoration"] });
    mapping.rewrites[0]!.to = "runstate";
    mapping.rewrites[0]!.apply = true;
    mapping.rewrites[2]!.to = "runstate.restoration";
    mapping.rewrites[2]!.apply = true;
    writeFileSync(join(repo.root, "map.yaml"), JSON.stringify(mapping));
    const r = await cli(["migrate", "rewrite-legacy", "--mapping", "map.yaml"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Rewrote 2 citations in 2 files.");
    expect(repo.read("library/runstate/__init__.py")).toBe('"""The run state (§runstate, D21)."""\n');
    expect(repo.read("tests/test_owners.py")).toBe("# Covers §runstate.restoration and D190 (not D19).\n");
    expect(repo.read("library/runstate/owners.py")).toBe(FILES["library/runstate/owners.py"]);
  });

  it("at a terminal, each rewrite is asked about; only those answered with a candidate change", async () => {
    await setup({ "openspec/architecture/ids.yaml": LEGACY });
    const r = await cli(["migrate", "rewrite-legacy", "D19"], { interactive: true, answers: ["2", "s", "1"] });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("[1/4] library/runstate/__init__.py:1");
    expect(repo.read("library/runstate/__init__.py")).toBe('"""The run state (§runstate.restoration, D21)."""\n');
    expect(repo.read("library/runstate/owners.py")).toBe(FILES["library/runstate/owners.py"]);
    expect(repo.read("tests/test_owners.py")).toBe("# Covers §runstate and D190 (not D19).\n");
  });

  it("without a terminal or mapping, it only proposes; a confirmed rewrite whose citation moved is skipped", async () => {
    await setup({ "openspec/architecture/ids.yaml": LEGACY });
    const listed = await cli(["migrate", "rewrite-legacy"]);
    // D19 four times; D6 only in the design under openspec/, which isn't rewritten.
    expect(listed.out).toContain("Proposed rewrites (4); nothing was changed:");
    expect(repo.git("status", "--porcelain")).toBe("");
    writeFileSync(join(repo.root, "map.yaml"), JSON.stringify({ rewrites: [{ at: "library/runstate/__init__.py:1:19", from: "D19", to: "runstate", apply: true }] }));
    repo.write({ "library/runstate/__init__.py": '"""Run state (D19, D21)."""\n' });
    const r = await cli(["migrate", "rewrite-legacy", "--mapping", "map.yaml"]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/library\/runstate\/__init__\.py:1:19  .*propose again/);
    expect(repo.read("library/runstate/__init__.py")).toBe('"""Run state (D19, D21)."""\n');
  });
});

describe("12.3 accept --import", () => {
  it("extracted content is unaccepted; a baseline for the area records imported-baseline with the source, lines and commit", async () => {
    await setup({}, false);
    const status = await cli(["status"]);
    expect(status.out).toContain("Unaccepted governing text (3)\n  principles: never accepted  openspec/architecture/principles.md\n  runstate: never accepted");
    const head = repo.git("rev-parse", "HEAD");
    const r = await cli(["accept", "--import", "runstate", "--from", "openspec/changes/rework/design.md:11-18"], { interactive: true, answers: ["y"] });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`Imported baseline from openspec/changes/rework/design.md:11-18 at ${head.slice(0, 7)}.`);
    const record = parseYaml(repo.read("openspec/.arch/acceptance/runstate.yaml")) as { accepted: Record<string, unknown> };
    expect(record.accepted).toMatchObject({ method: "imported-baseline", decision: "none recorded (imported baseline)", provenance: { source: "openspec/changes/rework/design.md", lines: "11-18", commit: head } });
    expect(readdirSync(join(repo.root, "openspec/.arch/acceptance")).sort()).toEqual(["runstate.restoration.yaml", "runstate.yaml"]);
    // The inventory now accounts for the imported lines.
    const inv = JSON.parse((await cli(["migrate", "inventory", "openspec/changes/rework/design.md", "--json"])).out) as { headings: { text: string; mapped?: string }[] };
    expect(inv.headings.find((h) => h.text.startsWith("D19"))?.mapped).toBe("imported as runstate, runstate.restoration (openspec/changes/rework/design.md:11-18)");
  });

  it("decision references are kept with the provenance; a bad range or a missing --from is refused", async () => {
    await setup({}, false);
    const r = await cli(["accept", "--import", "principles", "--from", "openspec/changes/rework/design.md:7-10", "--decision", "D6"], { interactive: true, answers: ["y"] });
    expect(r.code, r.err).toBe(0);
    expect(parseYaml(repo.read("openspec/.arch/acceptance/principles.yaml"))).toMatchObject({ accepted: { decision: "D6", provenance: { decisions: "D6", lines: "7-10" } } });
    expect((await cli(["accept", "--import", "runstate", "--from", "openspec/changes/rework/design.md:20-99"], { interactive: true })).err).toContain("aren't within openspec/changes/rework/design.md (21 lines)");
    expect((await cli(["accept", "--import", "runstate"], { interactive: true })).err).toContain("--import and --from go together");
    expect((await cli(["accept", "--import", "runstate", "--from", "openspec/changes/rework/design.md"])).err).toContain("requires an interactive terminal");
  });
});
