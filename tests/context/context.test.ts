/** Context (task group 8), each from a spec scenario in architecture-context. */
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const RUNSTATE = [
  "---",
  "id: runstate",
  "---",
  "# Run state",
  "",
  "## What holds",
  "",
  "- One owner per run.",
  "",
  "## Publication",
  "<!-- id: runstate.publication -->",
  "",
  "### What holds",
  "",
  "- A single swap installs the next generation.",
  "",
  "### Design",
  "",
  "The swap uses a rename barrier. See §iro.overview.",
  "",
  "### Swap",
  "<!-- id: runstate.publication.swap -->",
  "",
  "#### What holds",
  "",
  "- The swap is atomic.",
  "",
  "## Restoration",
  "<!-- id: runstate.restoration -->",
  "",
  "### What holds",
  "",
  "- Identities survive restoration, as §iro.runs keeps them.",
  "",
  "### Design",
  "",
  "Restoration replays the journal from the last checkpoint.",
  "It never rewrites identities.",
  "",
].join("\n");
const doc = (id: string, holds: string, extra = "") => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n${extra}`;
const SPEC = "# run-state Specification\n\n## Purpose\nRun state.\n\n## Requirements\n\n### Requirement: Restoration\nThe system SHALL restore runs.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n";

const FILES = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "principles: [principles]\n",
  "openspec/changes/c1/proposal.md": "# c1\n",
  "openspec/specs/run-state/spec.md": SPEC,
  "openspec/architecture/runstate.md": RUNSTATE,
  "openspec/architecture/iro.md": "---\nid: iro\n---\n# IRO\n\n## What holds\n\n- IRO owns identities.\n\n## Runs\n<!-- id: iro.runs -->\n\n### What holds\n\n- Run IDs are never reused.\n\n## Overview\n<!-- id: iro.overview -->\n\nBackground on IRO.\n",
  "openspec/architecture/principles.md": doc("principles", "- Single writer for shared state."),
};

async function cli(args: string[], env: NodeJS.ProcessEnv = {}) {
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test", ...env } });
  return { code, out, err };
}
const json = async (args: string[]) => JSON.parse((await cli([...args, "--json"])).out) as Record<string, unknown> & { items: { id: string; role: string; authority: string; text: string; overBudget?: boolean; replaces?: { id: string } }[] };
async function setup(extra: Record<string, string> = {}) {
  repo = createTestRepo(await withAcceptance({ ...FILES, ...extra }));
}

describe("8.1 index and search", () => {
  it("an area index lists the area and its direct children, not their descendants", async () => {
    await setup();
    const r = await cli(["index", "runstate"]);
    expect(r.code).toBe(0);
    const ids = r.out.split("\n").filter((l) => /^\S+ {2}/.test(l)).map((l) => l.split(" ")[0]);
    expect(ids).toEqual(["runstate", "runstate.publication", "runstate.restoration"]);
    expect(r.out).not.toContain("The swap is atomic");
    expect(r.out).toContain("runstate.publication  Publication  openspec/architecture/runstate.md:10");
    expect(r.out).toContain("(1 children)");
    const top = await cli(["index"]);
    expect(top.out).toContain("Top-level areas (3):");
  });

  it("a search hit only in explanatory text is listed with its authority and location", async () => {
    await setup();
    const r = await cli(["search", "rename", "barrier"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("runstate.publication  openspec/architecture/runstate.md:19  accepted  1 match, in explanatory text");
    const data = JSON.parse((await cli(["search", "rename barrier", "--json"])).out) as { hits: { id: string; inGoverning: boolean }[] };
    expect(data.hits).toEqual([expect.objectContaining({ id: "runstate.publication", inGoverning: false })]);
  });
});

describe("8.2 closure, levels and changes", () => {
  it("context for a bead gives the cited units' governing text, ancestors, dependencies and the cited requirement", async () => {
    await setup();
    const bin = join(repo.root, ".bin");
    repo.write({ ".bin/bd": `#!/bin/sh\ncat <<'JSON'\n${JSON.stringify([{ id: "x-12", title: "t", status: "open", description: "Restore with §runstate.restoration per §spec:run-state/restoration." }])}\nJSON\n` });
    chmodSync(join(bin, "bd"), 0o755);
    const r = await cli(["context", "--bead", "x-12"], { PATH: `${bin}:${process.env["PATH"] ?? ""}` });
    expect(r.code, r.err).toBe(0);
    for (const text of ["Identities survive restoration", "One owner per run.", "Run IDs are never reused.", "The system SHALL restore runs.", "Single writer for shared state."]) expect(r.out).toContain(text);
    expect(r.out).toContain("── runstate  [ancestor of runstate.restoration");
    expect(r.out).toContain("── iro.runs  [governing dependency of runstate.restoration");
    expect(r.out).toContain("── spec:run-state/restoration  [target of bead x-12 · spec");
  });

  it("a dependency cycle shows each ID once and is reported", async () => {
    await setup({ "openspec/architecture/a.md": doc("a", "- Needs §b."), "openspec/architecture/b.md": doc("b", "- Needs §a.") });
    const r = await cli(["context", "a"]);
    expect(r.out.match(/── a /g)).toHaveLength(1);
    expect(r.out.match(/── b /g)).toHaveLength(1);
    expect(r.out).toContain("Dependency cycles: a → b → a");
  });

  it("--full adds the complete text, and supporting references are listed by ID and size only", async () => {
    await setup();
    const r = await cli(["context", "runstate.publication", "--full"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("── runstate.publication (full text)");
    expect(r.out).toContain("The swap uses a rename barrier.");
    expect(r.out).toMatch(/Supporting references \(not included\): iro\.overview \(~\d+ tokens\)/);
    expect(r.out).not.toContain("Background on IRO.");
    const contract = await cli(["context", "runstate.publication"]);
    expect(contract.out).not.toContain("The swap uses a rename barrier.");
  });

  it("in a change, the overlay text is shown, labelled proposed, with the accepted text it replaces as ID and fingerprint", async () => {
    await setup();
    expect((await cli(["overlay", "runstate.publication", "--change", "c1"])).code).toBe(0);
    const path = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [path]: repo.read(path).replace("A single swap", "A two-phase swap") });
    const r = await cli(["context", "runstate.publication", "--change", "c1"]);
    expect(r.out).toContain("A two-phase swap installs the next generation.");
    expect(r.out).toMatch(/── runstate\.publication {2}\[requested · proposed · [0-9a-f]{12}\]/);
    expect(r.out).toMatch(/replaces accepted runstate\.publication \([0-9a-f]{12}\)/);
    // Without the change: the accepted text, and a notice naming the change.
    const accepted = await cli(["context", "runstate.publication"]);
    expect(accepted.out).toContain("A single swap installs");
    expect(accepted.out).toContain("proposed-elsewhere");
    expect(accepted.out).toContain("change 'c1' proposes revising 'runstate.publication'");
  });

  it("a change's open tasks citing the resolved IDs are listed", async () => {
    await setup({ "openspec/changes/c1/tasks.md": "## 1. Work\n\n- [ ] 1.1 Rework §runstate.restoration\n- [x] 1.2 Done with §runstate.restoration\n- [ ] 1.3 Unrelated\n" });
    repo.write({ "openspec/changes/c1/specs/run-state/spec.md": "## MODIFIED Requirements\n\n### Requirement: Restoration\nThe system SHALL restore runs faster.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n" });
    const r = await cli(["context", "--change", "c1"]);
    expect(r.out).toContain("Open tasks of change c1 citing these IDs:\n  tasks.md:3  - [ ] 1.1 Rework §runstate.restoration");
    expect(r.out).not.toContain("1.2 Done");
  });
});

describe("8.3 budgets", () => {
  it("stays within a configured budget", async () => {
    await setup({ "openspec/arch.yaml": "principles: [principles]\nbudgets: {context: 60}\n" });
    const r = await json(["context", "runstate.restoration", "--allow-incomplete"]);
    const budget = r["budget"] as { limit: number; used: number };
    expect(budget.limit).toBe(60);
    expect(budget.used).toBeLessThanOrEqual(60);
  });

  it("many notices collapse to counts by type with the command to list them, ahead of content", async () => {
    const deps = Array.from({ length: 60 }, (_, i) => `d${i}`);
    const files: Record<string, string> = { "openspec/architecture/t.md": doc("t", deps.map((d) => `- Uses §${d}.`).join("\n")) };
    for (const d of deps) files[`openspec/architecture/${d}.md`] = doc(d, `- ${d} holds.`);
    await setup(files);
    const shown = JSON.parse((await cli(["review", "t", "--json"])).out) as { token: string };
    expect((await cli(["review", "t", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token])).code).toBe(0);
    const edited: Record<string, string> = {};
    for (const d of deps) edited[`openspec/architecture/${d}.md`] = doc(d, `- ${d} holds, revised.`);
    repo.write(await withAcceptance({ ...FILES, ...files, ...edited }));
    const r = await cli(["context", "t", "--budget", "3000", "--allow-incomplete"]);
    const lines = r.out.split("\n");
    expect(lines[2]).toBe("Notices (too many to show; counts by type):");
    expect(lines[3]).toBe("  suspect: 60 → openspec-arch context --ids t --notices");
    expect(r.out.indexOf("Notices")).toBeLessThan(r.out.indexOf("── t "));
    const listed = await cli(["context", "--ids", "t", "--notices"]);
    expect(listed.out.match(/^ {2}suspect /gm)).toHaveLength(60);
  });

  it("a closure over budget ends at a slice boundary with the omitted list, exit 3; --allow-incomplete exits 0", async () => {
    await setup();
    const r = await cli(["context", "runstate.restoration", "--budget", "60"]);
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/Omitted \(mandatory\):\n {2}\S+ {2}~\d+ tokens {2}.+ → openspec-arch context --ids \S+/);
    const data = await json(["context", "runstate.restoration", "--budget", "60"]);
    expect(data["complete"]).toBe(false);
    expect((data["omitted"] as unknown[]).length).toBeGreaterThan(0);
    const allowed = await cli(["context", "runstate.restoration", "--budget", "60", "--allow-incomplete"]);
    expect(allowed.code).toBe(0);
    expect(allowed.out).toContain("Omitted (mandatory):");
  });

  it("an explicitly requested slice larger than the budget is returned whole, marked over budget", async () => {
    await setup({ "openspec/architecture/big.md": doc("big", Array.from({ length: 80 }, (_, i) => `- Rule ${i} of a very long governing section.`).join("\n")) });
    const r = await cli(["context", "--ids", "big", "--budget", "100"]);
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/── big {2}\[requested · accepted · [0-9a-f]{12} · over budget\]/);
    expect(r.out).toContain("- Rule 79 of a very long governing section.");
  });

  it("repeated calls give byte-identical output", async () => {
    await setup();
    const first = await cli(["context", "runstate.restoration", "runstate.publication", "--full"]);
    const second = await cli(["context", "runstate.restoration", "runstate.publication", "--full"]);
    expect(second.out).toBe(first.out);
    expect((await cli(["context", "runstate.publication", "--json"])).out).toBe((await cli(["context", "runstate.publication", "--json"])).out);
  });
});

describe("8.4 reads, searches and sessions", () => {
  it("reading the middle of a section gives its governing text and its ancestors'", async () => {
    await setup();
    const r = await cli(["context", "--file", "openspec/architecture/runstate.md", "--lines", "38:39"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("── runstate.restoration  [target of openspec/architecture/runstate.md:38-39");
    expect(r.out).toContain("Identities survive restoration");
    expect(r.out).toContain("── runstate  [ancestor of runstate.restoration");
    // No dependency closure or principles within the hook budget.
    expect(r.out).not.toContain("Run IDs are never reused.");
  });

  it("a repeated read in one session omits what was shown, and shows it again after compaction or a change", async () => {
    await setup();
    const read = ["context", "--file", "openspec/architecture/runstate.md", "--lines", "38:39", "--session", "s1"];
    expect((await cli(read)).out).toContain("Identities survive restoration");
    const again = await cli(read);
    expect(again.out).not.toContain("Identities survive restoration");
    expect(again.out).toContain("Shown earlier in this session, unchanged: runstate.restoration, runstate");
    expect((await cli(["session", "s1", "--compacted"])).code).toBe(0);
    expect((await cli(read)).out).toContain("Identities survive restoration");
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("Identities survive restoration", "Identities always survive restoration") });
    expect((await cli(read)).out).toContain("Identities always survive restoration");
  });

  it("search output: every ID hit is listed, governing text for those that fit, and a count of the rest", async () => {
    await setup();
    const output = [
      "openspec/architecture/runstate.md:8:- One owner per run.",
      "openspec/architecture/runstate.md:15:- A single swap installs the next generation.",
      "openspec/architecture/runstate.md:26:- The swap is atomic.",
      "openspec/architecture/runstate.md:34:- Identities survive restoration, as §iro.runs keeps them.",
      "openspec/architecture/iro.md:15:- Run IDs are never reused.",
    ].join("\n");
    writeFileSync(join(repo.root, "grep.txt"), output);
    const r = await cli(["context", "--search-output", "grep.txt", "--budget", "120"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Matches (5): runstate, runstate.publication, runstate.publication.swap, runstate.restoration, iro.runs");
    expect(r.out).toMatch(/(\d+) more matches not included: /);
    const shownCount = (r.out.match(/^── /gm) ?? []).length;
    const more = Number(/(\d+) more matches/.exec(r.out)![1]);
    expect(shownCount + more).toBe(5);
    expect(shownCount).toBeGreaterThan(0);
  });

  it("use selects a session's change, and a file in a change's overlay directory selects that change", async () => {
    await setup();
    expect((await cli(["overlay", "runstate.publication", "--change", "c1"])).code).toBe(0);
    const path = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [path]: repo.read(path).replace("A single swap", "A two-phase swap") });
    expect((await cli(["use", "c1", "--session", "s2"])).out).toBe("Active change: c1\n");
    expect((await cli(["context", "runstate.publication", "--session", "s2"])).out).toContain("A two-phase swap");
    expect((await cli(["context", "--file", path, "--lines", "15:15"])).out).toContain("Context for openspec/changes/c1/architecture/runstate.md:15-15 in change c1");
    expect((await cli(["use", "--clear", "--session", "s2"])).out).toBe("Cleared the active change.\n");
    expect((await cli(["context", "runstate.publication", "--session", "s2"])).out).toContain("A single swap");
  });
});

describe("8.5 prime", () => {
  it("at session start, lists top-level areas and principles' governing text, not every document", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 30; i++) files[`openspec/architecture/area${i}/index.md`] = doc(`area${i}`, `- Area ${i} rule.`, "\n## Design\n\nLong explanation of the area.\n");
    await setup(files);
    const r = await cli(["prime"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Top-level areas (33):");
    expect(r.out).toContain("… 8 more: openspec-arch index");
    expect(r.out).toContain("Single writer for shared state.");
    expect(r.out).not.toContain("Area 3 rule.");
    expect(r.out).not.toContain("Long explanation");
    expect(r.out).toContain("openspec-arch context <id>…");
    const data = JSON.parse((await cli(["prime", "--json"])).out) as { budget: { used: number; limit: number } };
    expect(data.budget.used).toBeLessThanOrEqual(data.budget.limit);
  });
});
