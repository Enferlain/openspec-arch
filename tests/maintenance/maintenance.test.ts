/** Maintenance (task group 11.1-11.3): findings to beads against a stub bd, bead baselines, review packages. */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeAuthority } from "../../src/authority/index.js";
import { main } from "../../src/cli/index.js";
import { setReportStdin } from "../../src/cli/commands/maintain.js";
import { loadProject } from "../../src/model/project.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";

let repo: TestRepo;
let bd: StubBd;
afterEach(() => {
  repo?.dispose();
  bd?.dispose();
});

const RUNSTATE = (publication: string, restoration = "- Restores the generation §runstate.publication installed.") =>
  `---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- ${publication}\n\n## Restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n${restoration}\n`;
const PATH = "openspec/architecture/runstate.md";
const BASE = { "openspec/config.yaml": "schema: spec-driven\n" };

async function cli(args: string[]) {
  let out = "";
  let err = "";
  const code = await main(args, {
    stdout: { write: (t) => void (out += t) },
    stderr: { write: (t) => void (err += t) },
    cwd: repo.root,
    env: bd.env({ ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" }),
  });
  return { code, out, err };
}

async function review(consumer: string) {
  const shown = JSON.parse((await cli(["review", consumer, "--json"])).out) as { token: string };
  const r = await cli(["review", consumer, "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
  expect(r.code, r.err).toBe(0);
}

/** The project with restoration reviewed against publication, and bd empty. */
async function setup(extra: Record<string, string> = {}, publication = "A single swap installs the next generation.") {
  bd = createStubBd();
  repo = createTestRepo(await withAcceptance({ ...BASE, [PATH]: RUNSTATE(publication), ...extra }));
  await review("runstate.restoration");
}
const editPublication = (text: string) => repo.write({ [PATH]: RUNSTATE(text) });
const findingBeads = (identity: string) => bd.beads().filter((b) => b.metadata?.["openspec_arch.finding"] === identity);
const writes = () => bd.calls().filter((c) => c[0] !== "list" && c[0] !== "show");

describe("11.1 maintain: dry run, apply, identity and handling", () => {
  it("a dry run lists the beads it would create and modifies nothing", async () => {
    await setup();
    editPublication("A two-phase swap installs the next generation.");
    const r = await cli(["maintain"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("create    review:runstate.restoration->runstate.publication");
    expect(r.out).toContain("Review runstate.restoration against runstate.publication  [review; P2 task]");
    expect(r.out).toContain("Dry run: nothing changed");
    expect(writes()).toEqual([]);
    expect(bd.beads()).toEqual([]);
  });

  it("repeated maintenance: applied twice while the relationship stays suspect, exactly one bead exists", async () => {
    await setup();
    editPublication("A two-phase swap installs the next generation.");
    expect((await cli(["maintain", "--apply"])).code).toBe(0);
    const again = await cli(["maintain", "--apply"]);
    expect(again.out).toContain("unchanged review:runstate.restoration->runstate.publication bead m-1");
    expect(findingBeads("review:runstate.restoration->runstate.publication")).toHaveLength(1);
    expect(bd.beads()).toHaveLength(1);
    expect(bd.bead("m-1").description).toContain("§runstate.restoration depends on §runstate.publication");
  });

  it("a new revision of the same finding updates its bead; no second bead", async () => {
    await setup();
    editPublication("A two-phase swap installs the next generation.");
    await cli(["maintain", "--apply"]);
    const first = bd.bead("m-1").metadata?.["openspec_arch.revision"];
    editPublication("A three-phase swap installs the next generation.");
    const r = await cli(["maintain", "--apply"]);
    expect(r.out).toContain("update    review:runstate.restoration->runstate.publication bead m-1 (new revision)");
    expect(bd.beads()).toHaveLength(1);
    expect(bd.bead("m-1").metadata?.["openspec_arch.revision"]).not.toBe(first);
    expect(writes().filter((c) => c[0] === "create")).toHaveLength(1);
  });

  it("a broken required reference: the repair bead is created and the bead citing the consumer depends on it", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, [PATH]: RUNSTATE("A single swap.", "- Restores what §runstate.handoff recorded.") }));
    bd.seed([{ id: "x-12", title: "Restore after crash", description: "Implements §runstate.restoration." }]);
    const dry = await cli(["maintain"]);
    expect(dry.out).toContain("create    broken:runstate.restoration->runstate.handoff");
    expect(dry.out).toContain("would make x-12 depend on it");
    const r = await cli(["maintain", "--apply"]);
    expect(r.code, r.err).toBe(0);
    const repair = findingBeads("broken:runstate.restoration->runstate.handoff");
    expect(repair).toHaveLength(1);
    expect(repair[0]!.title).toBe("Repair broken reference: runstate.restoration → runstate.handoff");
    expect(bd.bead("x-12").dependencies?.map((d) => d.depends_on_id)).toEqual([repair[0]!.id]);
    // Again: no second dependency.
    await cli(["maintain", "--apply"]);
    expect(writes().filter((c) => c[0] === "dep")).toHaveLength(1);
  });

  it("an open maintenance bead whose finding no longer holds is reported, not closed", async () => {
    await setup();
    editPublication("A two-phase swap installs the next generation.");
    await cli(["maintain", "--apply"]);
    await review("runstate.restoration");
    const r = await cli(["maintain", "--apply"]);
    expect(r.out).toContain("Open maintenance beads whose finding no longer holds (close them when done):\n  m-1  review:runstate.restoration->runstate.publication");
    expect(bd.bead("m-1").status).toBe("open");
  });

  it("without bd it refuses rather than pretending there is nothing to do", async () => {
    await setup();
    let err = "";
    const code = await main(["maintain"], { stdout: { write: () => undefined }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, PATH: "/nonexistent" } });
    expect(code).toBe(1);
    expect(err).toContain("beads could not be read (bd is not installed)");
  });
});

describe("11.2 principle triage and bead baselines", () => {
  const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;

  it("principle triaged: one triage bead per principle revision, and only the named consumers become review findings", async () => {
    bd = createStubBd();
    repo = createTestRepo(
      await withAcceptance({
        ...BASE,
        "openspec/arch.yaml": "principles: [p]\n",
        "openspec/architecture/p.md": doc("p", "- P1."),
        "openspec/architecture/a.md": doc("a", "- Follows §p."),
        "openspec/architecture/b.md": doc("b", "- Follows §p."),
        "openspec/architecture/c.md": doc("c", "- Follows §p."),
      }),
    );
    for (const c of ["a", "b", "c"]) await review(c);
    repo.write({ "openspec/architecture/p.md": doc("p", "- P1, reworded.") });
    const first = await cli(["maintain", "--apply"]);
    expect(first.out).toContain("create    triage:p");
    expect(first.out).not.toContain("review:");
    expect(bd.bead("m-1").description).toContain("- a\n- b\n- c");
    // The triage names two consumers.
    const shown = JSON.parse((await cli(["triage", "p", "--json"])).out) as { token: string };
    expect((await cli(["triage", "p", "--affected", "a,b", "--reason", "r", "--expect", shown.token])).code).toBe(0);
    const second = await cli(["maintain", "--apply"]);
    expect(findingBeads("review:a->p")).toHaveLength(1);
    expect(findingBeads("review:b->p")).toHaveLength(1);
    expect(findingBeads("review:c->p")).toHaveLength(0);
    expect(second.out).toContain("m-1  triage:p");
  });

  it("progress updates don't reset a bead's baseline: its changed reference is still reported", async () => {
    await setup();
    bd.seed([{ id: "x-12", title: "Swap", description: "Implements §runstate.publication.", created_at: "2026-06-01T00:00:00Z" }]);
    editPublication("A two-phase swap installs the next generation.");
    execFileSync(join(bd.dir, "bd"), ["update", "x-12", "--status", "in_progress", "--notes", "halfway"], { env: bd.env() });
    const r = await cli(["context", "--bead", "x-12"]);
    expect(r.out).toContain("'runstate.publication' changed since bead x-12 was written: its governing text changed since the bead was created");
    const head = repo.git("rev-parse", "HEAD").slice(0, 12);
    expect(r.out).toContain(`git diff ${head} -- ${PATH}; then openspec-arch review --bead x-12`);
  });

  it("a reviewed bead's reference is current until the section's governing text changes again", async () => {
    await setup();
    bd.seed([{ id: "x-12", title: "Swap", description: "Implements §runstate.publication." }]);
    editPublication("A two-phase swap installs the next generation.");
    const shown = await cli(["review", "--bead", "x-12"]);
    expect(shown.out).toContain("changed     runstate.publication (its governing text changed since the bead was created)");
    expect(shown.out).toContain("- A two-phase swap installs the next generation.");
    expect(bd.bead("x-12").metadata?.["openspec_arch.reviewed"]).toBeUndefined();
    const token = (JSON.parse((await cli(["review", "--bead", "x-12", "--json"])).out) as { token: string }).token;
    const reviewed = await cli(["review", "--bead", "x-12", "--expect", token]);
    expect(reviewed.code, reviewed.err).toBe(0);
    expect(reviewed.out).toContain("runstate.publication (was changed:");
    expect(JSON.parse(bd.bead("x-12").metadata?.["openspec_arch.reviewed"] as string)).toMatchObject({ normalizer: 1, refs: { "runstate.publication": expect.stringMatching(/^sha256:/) } });
    expect((await cli(["context", "--bead", "x-12"])).out).not.toContain("bead-baseline");
    // A progress update leaves the reviewed baseline alone.
    execFileSync(join(bd.dir, "bd"), ["update", "x-12", "--status", "in_progress"], { env: bd.env() });
    expect((await cli(["context", "--bead", "x-12"])).out).not.toContain("bead-baseline");
    editPublication("A three-phase swap installs the next generation.");
    expect((await cli(["context", "--bead", "x-12"])).out).toContain("'runstate.publication' changed since bead x-12 was reviewed against it");
  });

  it("a bead created before the section changed in a later commit is reported against the commit before its creation", async () => {
    await setup();
    repo.commitFiles({}, "records");
    bd.seed([{ id: "x-12", title: "Swap", description: "Implements §runstate.publication.", created_at: "2026-03-01T00:00:00Z" }]);
    repo.setDate("2026-04-01T00:00:00Z");
    const before = repo.git("rev-parse", "HEAD");
    repo.commitFiles({ [PATH]: RUNSTATE("A two-phase swap installs the next generation.") }, "change publication");
    const out = (await cli(["context", "--bead", "x-12"])).out;
    expect(out).toContain("changed since bead x-12 was written");
    expect(out).toContain(`git diff ${before.slice(0, 12)} -- ${PATH}`);
    // A bead created after that commit: current.
    bd.seed([{ id: "x-13", title: "Later", description: "Implements §runstate.publication.", created_at: "2026-05-01T00:00:00Z" }]);
    expect((await cli(["context", "--bead", "x-13"])).out).not.toContain("bead-baseline");
  });

  it("a closed bead's contract changes: it stays closed and appears as an indirect impact finding", async () => {
    await setup();
    bd.seed([{ id: "x-9", title: "Done", status: "closed", description: "Implemented §runstate.publication." }]);
    editPublication("A two-phase swap installs the next generation.");
    const r = await cli(["maintain", "--apply"]);
    expect(r.out).toContain("create    impact:runstate.publication");
    const impact = findingBeads("impact:runstate.publication");
    expect(impact[0]!.description).toContain("Closed beads citing it (they stay closed):\n- x-9");
    expect(bd.bead("x-9").status).toBe("closed");
    expect(writes().filter((c) => c.includes("x-9"))).toEqual([]);
  });
});

describe("11.3 review packages and reported findings", () => {
  it("a package for an area stays within the budget and says what it omitted", async () => {
    const code = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`src/m${i}.py`, `# implements §runstate.publication (module ${i})\n`]));
    await setup({ ...code, "openspec/arch.yaml": "sources: ['src/**']\n" });
    const full = JSON.parse((await cli(["maintain", "--package", "runstate", "--json"])).out) as { text: string; complete: boolean; budget: { limit: number; used: number } };
    expect(full.complete).toBe(true);
    expect(full.budget.used).toBeLessThanOrEqual(full.budget.limit);
    expect(full.text).toContain("# Review package: runstate");
    expect(full.text).toContain("3 sections: runstate, runstate.publication, runstate.restoration");
    expect(full.text).toContain("A single swap installs the next generation.");
    expect(full.text).toContain("src/m0.py:1  implementation → runstate.publication");
    expect(full.text).toContain("Nothing was omitted.");
    expect(full.text).toContain("openspec-arch maintain --report <file>");
    const small = JSON.parse((await cli(["maintain", "--package", "runstate", "--budget", "900", "--json"])).out) as typeof full & { omitted: { part: string; count: number }[] };
    expect(small.complete).toBe(false);
    expect(small.budget.used).toBeLessThanOrEqual(900);
    expect(small.omitted.find((o) => o.part === "code citations")?.count).toBeGreaterThan(0);
    expect(small.text).toMatch(/Omitted to stay within the budget:\n- \d+ code citations: openspec-arch impact runstate/);
  });

  it("a package for a section whose text changed shows the diff its dependents are suspect over", async () => {
    await setup();
    editPublication("A two-phase swap installs the next generation.");
    const text = (await cli(["maintain", "--package", "runstate.publication"])).out;
    expect(text).toContain("## Changes since the last review\n\nrunstate.restoration → runstate.publication (changed since its review):\n    - - A single swap installs the next generation.\n    + - A two-phase swap installs the next generation.");
  });

  it("an agent's reported contradiction is recorded as a proposal and changes neither section's authority", async () => {
    await setup();
    const before = computeAuthority(await loadProject(repo.root, { beads: false }));
    setReportStdin(() =>
      JSON.stringify({ package: "runstate", findings: [{ type: "contradiction", ids: ["§runstate.publication", "runstate.restoration"], summary: "Restoration assumes two generations; publication keeps one.", evidence: "runstate.md:12, :19" }] }),
    );
    const r = await cli(["maintain", "--report", "-"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Recorded 1 proposed finding.");
    const files = readdirSync(join(repo.root, "openspec/.arch/findings"));
    expect(files).toHaveLength(1);
    expect(repo.read(`openspec/.arch/findings/${files[0]}`)).toContain("status: proposed\ntype: contradiction\n");
    // The same report again: already recorded.
    expect((await cli(["maintain", "--report", "-"])).out).toContain("(1 already recorded)");
    const after = computeAuthority(await loadProject(repo.root, { beads: false }));
    expect([...after.units.values()].map((u) => [u.id, u.authority])).toEqual([...before.units.values()].map((u) => [u.id, u.authority]));
    // Maintenance makes a proposal bead of it that blocks nothing.
    bd.seed([{ id: "x-12", title: "Work", description: "Implements §runstate.restoration." }]);
    const dry = await cli(["maintain"]);
    expect(dry.out).toContain(`create    reported:${files[0]!.replace(/\.yaml$/, "")}`);
    expect(dry.out).toContain("Proposed: contradiction: Restoration assumes two generations; publication keeps one.  [proposal; P3 task]");
    expect(dry.out).not.toContain("depend on it");
    expect(existsSync(join(repo.root, "openspec/.arch/reviews/runstate.publication.yaml"))).toBe(false);
  });

  it("an invalid report is refused and records nothing", async () => {
    await setup();
    setReportStdin(() => JSON.stringify({ findings: [{ type: "rumor", ids: ["runstate"], summary: "x" }] }));
    const r = await cli(["maintain", "--report", "-"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("'type' must be one of contradiction, outdated, violation, opportunity");
    expect(existsSync(join(repo.root, "openspec/.arch/findings"))).toBe(false);
  });
});
