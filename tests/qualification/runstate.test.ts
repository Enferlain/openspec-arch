/**
 * Qualification (task 13.1): the sd-scripts run-state fixture (design D13), migrated, then exercised end to
 * end: bounded context for a bead, a section move preserving citations, a detail-only change leaving
 * consumers current, and a governing change producing suspicion and impact.
 */
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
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

const DESIGN = "openspec/changes/rework-model-strategy-trainer/design.md";

/** Extracted from D6 and D19 (Publication). */
const RUNSTATE = (publication = "One `Publication` installs every owner's section of the next generation by swapping the current generation.", design = "Each owner builds and checks its section off to the side first.") => `---
id: runstate
---
# Run state

## What holds

- One run authority owns participant and relationship state; it does not own Trainer progress, input resources, or optimizer and backend objects.

## Publication
<!-- id: runstate.publication -->

### What holds

- ${publication}
- The swap does no fallible work and calls no observers.

### Design

${design}
`;

/** Extracted from D8. */
const PREPARATION = `---
id: preparation
---
# Preparation

## What holds

- One preparation attempt is derived atomically from coherent accepted state and its exact obligation revision.
- All ordinarily fallible work happens before final publication, which installs already-validated state through §runstate.publication.

## Design

Replacement-only work is optimistic: on failure, the unpublished candidate is discarded and the old guarantees that remain valid are kept.
`;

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
const ok = async (args: string[], answers: string[] = []) => {
  const r = await cli(args, answers);
  expect(r.code, `${args.join(" ")}\n${r.out}${r.err}`).toBe(0);
  return r.out;
};
const statusOf = async (consumer: string) =>
  (JSON.parse((await cli(["status", "--json"])).out) as { relationships: { consumer: string; dependency: string; status: string }[] }).relationships.filter((r) => r.consumer === consumer).map((r) => `${r.dependency}:${r.status}`);

/** The fixture, migrated: runstate and preparation extracted, accepted as imported baselines, crosswalked, D8 citations rewritten, preparation reviewed. */
async function migrated() {
  bd = createStubBd();
  repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/arch.yaml": "sources: ['library/**']\ntests: ['tests/**']\n" });
  cpSync("tests/fixtures/sd-scripts-runstate", repo.root, { recursive: true });
  rmSync(join(repo.root, "README.md"));
  repo.stage();
  repo.commit("sd-scripts run-state fixture");

  repo.write({
    "openspec/architecture/runstate.md": RUNSTATE(),
    "openspec/architecture/preparation.md": PREPARATION,
    "openspec/architecture/ids.yaml": "legacy:\n  D6: [runstate]\n  D19: [runstate, runstate.publication]\n  D8: [preparation]\n",
  });
  await ok(["accept", "--import", "runstate", "--from", `${DESIGN}:5-75`], ["y"]);
  await ok(["accept", "--import", "preparation", "--from", `${DESIGN}:124-177`], ["y"]);
  // Rewrite every citation of D8 in code and tests to §preparation, as a reviewed mapping would.
  await ok(["migrate", "rewrite-legacy", "D8", "--write-mapping", "map.yaml"]);
  const mapping = parseYaml(repo.read("map.yaml")) as { rewrites: Record<string, unknown>[] };
  for (const r of mapping.rewrites) r["apply"] = true;
  writeFileSync(join(repo.root, "map.yaml"), JSON.stringify(mapping));
  await ok(["migrate", "rewrite-legacy", "--mapping", "map.yaml"]);
  rmSync(join(repo.root, "map.yaml"));
  // preparation is reviewed against what it depends on.
  const shown = JSON.parse(await ok(["review", "preparation", "--json"])) as { token: string };
  await ok(["review", "preparation", "--outcome", "unchanged", "--reason", "extracted together", "--expect", shown.token]);
  repo.stage();
  repo.commit("migrate runstate and preparation");
  bd.seed([{ id: "sd-1", title: "Retry preparation on backend failure", description: "Discard the candidate and retry, per §preparation.", created_at: "2026-06-01T00:00:00Z" }]);
}

describe("13.1 the sd-scripts run-state fixture, migrated and exercised end to end", () => {
  it("migrates: both areas accepted with provenance, citations rewritten, everything valid", async () => {
    await migrated();
    expect(await ok(["validate"])).toContain("0 errors, 0 warnings");
    expect(repo.read("openspec/.arch/acceptance/preparation.yaml")).toContain(`source: ${DESIGN}`);
    expect(repo.git("grep", "-c", "§preparation", "--", "library", "tests").split("\n").length).toBeGreaterThan(3);
    expect(await statusOf("preparation")).toEqual(["runstate.publication:current"]);
  });

  it("gives a bead bounded context: its cited text and what that depends on, not the design", async () => {
    await migrated();
    const r = JSON.parse(await ok(["context", "--bead", "sd-1", "--json"])) as { items: { id: string; why: string }[]; complete: boolean; budget: { used: number; limit: number } };
    expect(r.items.map((i) => i.id)).toEqual(["preparation", "runstate.publication"]);
    expect(r.complete).toBe(true);
    // A few hundred tokens instead of the ~9,700-token design excerpt it came from.
    expect(r.budget.used).toBeLessThan(500);
  });

  it("a detail-only change leaves consumers current", async () => {
    await migrated();
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE(undefined, "Each owner builds and checks its section off to the side first, so the swap itself cannot fail.") });
    // Not governing text: still accepted, nothing to review.
    expect(await ok(["validate"])).toContain("0 errors, 0 warnings");
    expect(await statusOf("preparation")).toEqual(["runstate.publication:current"]);
  });

  it("a section move keeps every citation resolving, and the review moves with it", async () => {
    await migrated();
    const r = await cli(["mv", "runstate.publication", "runstate.swap"]);
    expect(r.code, r.out + r.err).toBe(0);
    expect(repo.read("openspec/architecture/preparation.md")).toContain("§runstate.swap");
    expect(parseYaml(repo.read("openspec/architecture/ids.yaml"))).toMatchObject({ renamed: { "runstate.publication": "runstate.swap" } });
    expect(await statusOf("preparation")).toEqual(["runstate.swap:current"]);
    expect(await ok(["validate"])).toContain("0 errors");
  });

  it("a governing change makes its consumer suspect, shows up in impact, and in the bead's context", async () => {
    await migrated();
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE("A two-phase `Publication` installs every owner's section of the next generation.") });
    expect(await statusOf("preparation")).toEqual(["runstate.publication:suspect"]);
    const impact = await ok(["impact", "--diff"]);
    expect(impact).toContain("changed  runstate.publication");
    expect(impact).toContain("Direct consumers (1):\n  preparation → runstate.publication");
    const context = await ok(["context", "--bead", "sd-1"]);
    expect(context).toContain("'preparation' depends on 'runstate.publication', which needs review since it changed");
  });
});
