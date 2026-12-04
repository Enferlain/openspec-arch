/** docs/migration.md, step by step, on the sd-scripts run-state fixture (task 12.4). */
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { fencedBlocks } from "../helpers/docs.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";

let repo: TestRepo;
let bd: StubBd;
afterEach(() => {
  repo?.dispose();
  bd?.dispose();
});

const FIXTURE = "tests/fixtures/sd-scripts-runstate";
const DESIGN = "openspec/changes/rework-model-strategy-trainer/design.md";

/** The fixture as a project: its files, committed, with OpenSpec set up and sources and tests configured. */
function project(): TestRepo {
  const r = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/arch.yaml": "sources: ['library/**']\ntests: ['tests/**']\n" });
  cpSync(FIXTURE, r.root, { recursive: true });
  rmSync(join(r.root, "README.md"));
  r.stage();
  r.commit("sd-scripts run-state fixture");
  return r;
}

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

const sh = fencedBlocks("docs/migration.md", "sh").map((b) => b.trim());
const text = fencedBlocks("docs/migration.md", "text");
const yaml = fencedBlocks("docs/migration.md", "yaml");
const markdown = fencedBlocks("docs/migration.md", "markdown");

describe("docs/migration.md, on the sd-scripts run-state fixture", () => {
  it("has the steps it is checked by", () => {
    expect(sh).toEqual([
      `openspec-arch migrate inventory ${DESIGN}`,
      "openspec-arch impact runstate.publication",
      `openspec-arch accept --import runstate --from ${DESIGN}:178-562`,
      "openspec-arch migrate rewrite-legacy D19 --write-mapping legacy-rewrites.yaml",
      "openspec-arch migrate rewrite-legacy --mapping legacy-rewrites.yaml",
    ]);
    expect([text.length, yaml.length, markdown.length]).toEqual([1, 2, 1]);
  });

  it("works step by step as written", async () => {
    bd = createStubBd();
    repo = project();
    const run = async (command: string, answers: string[] = []) => {
      const r = await cli(command.split(" ").slice(1), answers);
      expect(r.code, `${command}\n${r.out}${r.err}`).toBe(0);
      return r.out;
    };

    // 1. Inventory: D19 as shown, and every heading unmapped.
    const before = await run(sh[0]!);
    expect(before).toContain(text[0]!.trimEnd());
    expect(before).toContain("Unmapped (21):");
    expect(repo.git("status", "--porcelain")).toBe("");

    // 2. Extract: valid, and unaccepted.
    repo.write({ "openspec/architecture/runstate.md": markdown[0]! });
    const unaccepted = (await cli(["validate"])).out;
    expect(unaccepted.match(/^error +\S+/gm)).toEqual(["error    unaccepted-governing", "error    unaccepted-governing", "error    unaccepted-governing"]);
    expect((await cli(["status"])).out).toContain("Unaccepted governing text (3)\n  runstate: never accepted");

    // 3. Crosswalk: impact lists D19's citations as legacy references.
    repo.write({ "openspec/architecture/ids.yaml": yaml[0]! });
    const impact = await run(sh[1]!);
    expect(impact).toContain("legacy (39): citations of D19, which ids.yaml maps to it");
    expect(impact).toContain("  D19 (also a candidate: runstate, runstate.restoration)  library/runstate/owners.py:2");
    expect(repo.git("status", "--porcelain", "--", "library", "tests")).toBe("");

    // 4. The maintainer accepts the area as an imported baseline.
    const head = repo.git("rev-parse", "HEAD");
    await run(sh[2]!, ["y"]);
    expect(readdirSync(join(repo.root, "openspec/.arch/acceptance")).sort()).toEqual(["runstate.publication.yaml", "runstate.restoration.yaml", "runstate.yaml"]);
    const record = parseYaml(repo.read("openspec/.arch/acceptance/runstate.yaml")) as { accepted: Record<string, unknown> };
    expect(record.accepted).toMatchObject({ method: "imported-baseline", provenance: { source: DESIGN, lines: "178-562", commit: head } });
    const after = await run(sh[0]!);
    expect(after).toContain(`[imported as runstate, runstate.publication, runstate.restoration (${DESIGN}:178-562)]`);
    expect(after).toContain("Unmapped (8):");

    // 5. Rewrites: the mapping's first entry is the documented one; confirming it changes exactly that citation.
    await run(sh[3]!);
    const mapping = parseYaml(repo.read("legacy-rewrites.yaml")) as { rewrites: Record<string, unknown>[] };
    expect(mapping.rewrites[0]).toEqual((parseYaml(yaml[1]!) as { rewrites: unknown[] }).rewrites[0]);
    expect(mapping.rewrites.every((r) => r["apply"] === false)).toBe(true);
    mapping.rewrites[0]!["to"] = "runstate";
    mapping.rewrites[0]!["apply"] = true;
    writeFileSync(join(repo.root, "legacy-rewrites.yaml"), JSON.stringify(mapping));
    const init = readFileSync(join(FIXTURE, "library/runstate/__init__.py"), "utf8");
    const rewritten = await run(sh[4]!);
    expect(rewritten).toContain("Rewrote 1 citation in 1 file.");
    expect(repo.read("library/runstate/__init__.py")).toBe(init.replace("(D19, D21)", "(§runstate, D21)"));
    expect(repo.git("status", "--porcelain", "--", "library", "tests").trim()).toBe("M library/runstate/__init__.py");
    expect((await cli(["validate"])).out).toContain("0 errors, 0 warnings");
  });
});
