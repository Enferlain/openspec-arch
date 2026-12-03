/** Regression tests for the code reviews of group 8, each from the reviewer's scenario. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const doc = (id: string, holds: string, extra = "") => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n${extra}`;
const RUNSTATE = "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- A single swap.\n\n## Restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n- Identities survive.\n";
const SPEC = "# run-state Specification\n\n## Purpose\nRun state.\n\n## Requirements\n\n### Requirement: Restoration\nThe system SHALL restore runs.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n";
const BASE = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/changes/c1/proposal.md": "# c1\n", "openspec/architecture/runstate.md": RUNSTATE, "openspec/specs/run-state/spec.md": SPEC };

async function cli(args: string[]) {
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" } });
  return { code, out, err };
}
async function overlayPublication() {
  expect((await cli(["overlay", "runstate.publication", "--change", "c1"])).code).toBe(0);
  const path = "openspec/changes/c1/architecture/runstate.md";
  repo.write({ [path]: repo.read(path).replace("A single swap", "A two-phase swap") });
}

describe("group 8 review: context engine", () => {
  it("1. the fetch command for an omitted full text returns it", async () => {
    const design = Array.from({ length: 200 }, (_, i) => `Design line ${i} with some explanation of the mechanism.`).join("\n");
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/architecture/big.md": doc("big", "- Big rule.", `\n## Design\n\n${design}\n`) }));
    const first = await cli(["context", "--ids", "big", "--full", "--budget", "500"]);
    expect(first.out).toContain("Design line 199");
    expect(first.out).toMatch(/── big \(full text\) {2}\[requested full text · accepted · over budget\]/);
  });

  it("2. reading an accepted file that the active change overlays gives the change's view of its IDs", async () => {
    repo = createTestRepo(await withAcceptance(BASE));
    await overlayPublication();
    const r = await cli(["context", "--file", "openspec/architecture/runstate.md", "--lines", "15:15", "--change", "c1"]);
    expect(r.out).toContain("── runstate.publication  [target of openspec/architecture/runstate.md:15-15 · proposed");
    expect(r.out).toContain("A two-phase swap");
    // An ID the change removes is reported, not silently dropped.
    const path = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [path]: repo.read(path).replace(/\n## Restoration[\s\S]*$/, "\n") });
    const removed = await cli(["context", "--file", "openspec/architecture/runstate.md", "--lines", "22:22", "--change", "c1"]);
    expect(removed.out).toContain("Not found: runstate.restoration");
    expect(removed.code).toBe(1);
  });

  it("3. open tasks and supporting references stay within the budget, the rest counted", async () => {
    const tasks = Array.from({ length: 31 }, (_, i) => `- [ ] 1.${i} Rework §runstate.restoration, step ${i}`).join("\n");
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/changes/c1/tasks.md": `## 1. Work\n\n${tasks}\n` }));
    repo.write({ "openspec/changes/c1/specs/run-state/spec.md": "## MODIFIED Requirements\n\n### Requirement: Restoration\nThe system SHALL restore runs faster.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n" });
    const data = JSON.parse((await cli(["context", "runstate.restoration", "--change", "c1", "--budget", "300", "--allow-incomplete", "--json"])).out) as { budget: { used: number; limit: number }; moreTasks: number };
    expect(data.budget.used).toBeLessThanOrEqual(300);
    expect(data.moreTasks).toBeGreaterThan(0);
    expect((await cli(["context", "runstate.restoration", "--change", "c1", "--budget", "300", "--allow-incomplete"])).out).toMatch(/… \d+ more in openspec\/changes\/c1\/tasks\.md/);
  });

  it("4. open tasks citing a spec requirement or a renamed ID are listed", async () => {
    repo = createTestRepo(
      await withAcceptance({ ...BASE, "openspec/architecture/ids.yaml": "renamed:\n  runstate.swap: runstate.publication\n", "openspec/changes/c1/tasks.md": "- [ ] 1.1 Rework §spec:run-state/restoration\n- [ ] 1.2 Touch §runstate.swap\n" }),
    );
    repo.write({ "openspec/changes/c1/specs/run-state/spec.md": "## MODIFIED Requirements\n\n### Requirement: Restoration\nThe system SHALL restore runs faster.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n" });
    const r = await cli(["context", "--change", "c1"]);
    expect(r.out).toContain("tasks.md:1  - [ ] 1.1 Rework §spec:run-state/restoration");
    expect(r.out).toContain("tasks.md:2  - [ ] 1.2 Touch §runstate.swap");
  });

  it("5. in a change's view, open reviews of untouched accepted consumers are still noticed", async () => {
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/architecture/d0.md": doc("d0", "- D0."), "openspec/architecture/t.md": doc("t", "- Uses §d0.") }));
    const shown = JSON.parse((await cli(["review", "t", "--json"])).out) as { token: string };
    await cli(["review", "t", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
    repo.write(await withAcceptance({ ...BASE, "openspec/architecture/d0.md": doc("d0", "- D0, revised."), "openspec/architecture/t.md": doc("t", "- Uses §d0.") }));
    await overlayPublication();
    expect((await cli(["context", "t"])).out).toContain("suspect");
    expect((await cli(["context", "t", "--change", "c1"])).out).toContain("'t' depends on 'd0', which needs review since it changed");
  });
});

describe("group 8 review: commands", () => {
  it("1. search output inside a change's overlay selects that change", async () => {
    repo = createTestRepo(await withAcceptance(BASE));
    await overlayPublication();
    writeFileSync(join(repo.root, "g.txt"), "openspec/changes/c1/architecture/runstate.md:15:- A two-phase swap.\n");
    const r = await cli(["context", "--search-output", "g.txt"]);
    expect(r.out).toContain("in change c1");
    expect(r.out).toContain("A two-phase swap");
  });

  it("2. any path inside a change selects it, not only its architecture/ files", async () => {
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/changes/c1/tasks.md": "- [ ] 1.1 Rework §runstate.restoration\n" }));
    await overlayPublication();
    expect((await cli(["context", "--file", "openspec/changes/c1/tasks.md", "--lines", "1:1"])).out).toContain("in change c1");
  });

  it("3. context lines of grep -C and rg -C output count as hits, and file names with dashes and digits parse", async () => {
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/architecture/run-1-state.md": doc("rs", "- RS rule.") }));
    writeFileSync(join(repo.root, "g.txt"), "openspec/architecture/runstate.md-22-- Identities survive.\nopenspec/architecture/run-1-state.md:8:- RS rule.\n");
    const r = await cli(["context", "--search-output", "g.txt"]);
    expect(r.out).toContain("Matches (2): runstate.restoration, rs");
  });

  it("4. a file in the project whose name starts with '..' is not taken for a path outside it", async () => {
    repo = createTestRepo(await withAcceptance({ ...BASE, "..notes.md": "x\n" }));
    expect((await cli(["context", "--file", "..notes.md", "--lines", "1:1"])).code).toBe(0);
  });

  it("5. ledger updates are serialized: no write lands between another's read and write, and a held lock refuses use", async () => {
    repo = createTestRepo(await withAcceptance(BASE));
    await overlayPublication();
    const { readLedger, updateLedger, sessionsDir } = await import("../../src/context/session.js");
    // A writer trying to update while another holds the ledger is refused, not interleaved.
    let inner: unknown = "not tried";
    updateLedger(repo.root, "s9", (ledger) => {
      inner = updateLedger(repo.root, "s9", (l) => ({ ...l, change: "c1" }));
      return { ...ledger, shown: { a: "sha256:x" } };
    });
    expect(inner).toBeUndefined();
    expect(readLedger(repo.root, "s9")).toEqual({ version: 1, session: "s9", shown: { a: "sha256:x" } });
    // `use` while the ledger is held reports it and changes nothing.
    const { utimesSync } = await import("node:fs");
    const lock = join(sessionsDir(repo.root), "s9.json.lock");
    writeFileSync(lock, "");
    const busy = await cli(["use", "c1", "--session", "s9"]);
    expect(busy.code).toBe(1);
    expect(busy.err).toContain("ledger is busy; nothing was changed");
    expect(readLedger(repo.root, "s9").change).toBeUndefined();
    // A lock left behind by a process that died is taken over.
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    expect((await cli(["use", "c1", "--session", "s9"])).out).toBe("Active change: c1\n");
    expect(readLedger(repo.root, "s9")).toEqual({ version: 1, session: "s9", change: "c1", shown: { a: "sha256:x" } });
  });
});
