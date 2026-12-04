/** Regression tests for the external review of group 11, each from the reviewer's scenario. */
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { listBeads } from "../../src/integrations/beads/index.js";
import { discoverEvidence } from "../../src/integrations/evidence/index.js";
import { applyMaintenance, detectFindings, planMaintenance } from "../../src/maintenance/index.js";
import { loadProject } from "../../src/model/project.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { CBM_FIXTURE_CHANGE, CBM_FIXTURE_FILES, replayCodebaseMemory } from "../helpers/codebase-memory.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";

let repo: TestRepo;
let bd: StubBd;
const cleanup: string[] = [];
afterEach(() => {
  repo?.dispose();
  bd?.dispose();
  for (const d of cleanup.splice(0)) rmSync(d, { recursive: true, force: true });
});

const RUNSTATE = (publication: string, restoration = "- Restores the generation §runstate.publication installed.") =>
  `---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- ${publication}\n\n## Restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n${restoration}\n`;
const PATH = "openspec/architecture/runstate.md";
const BASE = { "openspec/config.yaml": "schema: spec-driven\n" };

async function cli(args: string[], interactive = false) {
  let out = "";
  let err = "";
  const code = await main(args, {
    stdout: { write: (t) => void (out += t) },
    stderr: { write: (t) => void (err += t) },
    cwd: repo.root,
    env: bd.env({ ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" }),
    interactive,
    ask: async () => "y",
  });
  return { code, out, err };
}
const byIdentity = (identity: string) => bd.beads().filter((b) => b.metadata?.["openspec_arch.finding"] === identity);
const token = async (args: string[]) => (JSON.parse((await cli([...args, "--json"])).out) as { token: string }).token;

describe("external review of group 11", () => {
  it("1. a repair bead closed while the reference is still broken gets a successor, and new work depends on it", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, [PATH]: RUNSTATE("A single swap.", "- Restores what §runstate.handoff recorded.") }));
    await cli(["maintain", "--apply"]);
    const [repair] = byIdentity("broken:runstate.restoration->runstate.handoff");
    execFileSync(join(bd.dir, "bd"), ["close", repair!.id], { env: bd.env() });
    bd.seed([{ id: "x-20", title: "New work", description: "Implements §runstate.restoration." }]);
    const r = await cli(["maintain", "--apply"]);
    expect(r.out).toContain(`(succeeds ${repair!.id}, closed while it still holds)`);
    const open = byIdentity("broken:runstate.restoration->runstate.handoff").filter((b) => b.status !== "closed");
    expect(open).toHaveLength(1);
    expect(open[0]!.description).toContain(`Succeeds ${repair!.id}, which was closed while this still held`);
    expect(bd.bead("x-20").dependencies?.map((d) => d.depends_on_id)).toEqual([open[0]!.id]);
  });

  it("2. two maintain --apply runs at once create one bead per finding", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, [PATH]: RUNSTATE("A single swap.", "- Restores what §runstate.handoff recorded.") }));
    // Two processes, as two agents would be.
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const run = () => promisify(execFile)(process.execPath, [join(process.cwd(), "dist/cli/index.js"), "maintain", "--apply"], { cwd: repo.root, env: bd.env() });
    await Promise.all([run(), run()]);
    expect(byIdentity("broken:runstate.restoration->runstate.handoff")).toHaveLength(1);
  });

  it("2b. an update keeps an edit made to the bead after the plan was read", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, [PATH]: RUNSTATE("A single swap.") }));
    const shown = await token(["review", "runstate.restoration"]);
    await cli(["review", "runstate.restoration", "--outcome", "unchanged", "--reason", "ok", "--expect", shown]);
    repo.write({ [PATH]: RUNSTATE("A two-phase swap.") });
    await cli(["maintain", "--apply"]);
    repo.write({ [PATH]: RUNSTATE("A three-phase swap.") });
    const project = await loadProject(repo.root, { env: bd.env() });
    const beads = (await listBeads({ cwd: repo.root, env: bd.env() })) as { kind: "ok"; beads: never[] };
    const plan = planMaintenance((await detectFindings({ project, beads: beads.beads })).findings, beads.beads);
    // Someone edits the bead between the plan and the write.
    execFileSync(join(bd.dir, "bd"), ["update", "m-1", "--description", `Found the cause.\n\n${bd.bead("m-1").description}`], { env: bd.env() });
    await applyMaintenance(plan, { cwd: repo.root, env: bd.env() });
    expect(bd.bead("m-1").description!.startsWith("Found the cause.\n\n")).toBe(true);
    expect(bd.bead("m-1").description!.split("<!-- openspec-arch: generated").length).toBe(2);
    expect(bd.bead("m-1").metadata?.["openspec_arch.revision"]).toBe(plan.actions[0]!.finding.revision);
  });

  it("3. bead baselines in a change: context and review use the proposed text, and the review holds once it is accepted", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/changes/c1/proposal.md": "# c1\n", [PATH]: RUNSTATE("A single swap.") }));
    bd.seed([{ id: "x-12", title: "Swap", description: "Implements §runstate.publication." }]);
    expect((await cli(["overlay", "runstate.publication", "--change", "c1"])).code).toBe(0);
    const overlay = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [overlay]: repo.read(overlay).replace("A single swap.", "A two-phase swap.") });
    // In the change, the bead's reference changed from what it was written against (the accepted text then).
    const inChange = await cli(["context", "--bead", "x-12", "--change", "c1"]);
    expect(inChange.out).toContain("- A two-phase swap.");
    expect(inChange.out).toContain("'runstate.publication' changed since bead x-12 was written");
    expect(inChange.out).toContain("openspec-arch review --bead x-12 --change c1");
    // Accepted architecture is as it was: no notice there.
    expect((await cli(["context", "--bead", "x-12"])).out).not.toContain("bead-baseline");
    const t = await token(["review", "--bead", "x-12", "--change", "c1"]);
    expect((await cli(["review", "--bead", "x-12", "--change", "c1", "--expect", t])).code).toBe(0);
    expect(JSON.parse(bd.bead("x-12").metadata?.["openspec_arch.reviewed"] as string)).toMatchObject({ change: "c1" });
    expect((await cli(["context", "--bead", "x-12", "--change", "c1"])).out).not.toContain("bead-baseline");
    // Against accepted text it differs from what it was reviewed with...
    expect((await cli(["context", "--bead", "x-12"])).out).toContain("here differs from the proposed (change 'c1') text the bead was reviewed against");
    // ...until exactly that text is accepted.
    const accepted = await cli(["accept", "runstate.publication", "--change", "c1", "--decision", "d"], true);
    expect(accepted.code, accepted.err).toBe(0);
    expect((await cli(["context", "--bead", "x-12"])).out).not.toContain("bead-baseline");
  });

  it("3b. a bead citing an ID only a change proposes resolves in that change", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/changes/c1/proposal.md": "# c1\n", [PATH]: RUNSTATE("A single swap.") }));
    bd.seed([{ id: "x-12", title: "Handoff", description: "Implements §runstate.handoff." }]);
    expect((await cli(["overlay", "runstate", "--change", "c1"])).code).toBe(0);
    const overlay = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [overlay]: `${repo.read(overlay)}\n## Handoff\n<!-- id: runstate.handoff -->\n\n### What holds\n\n- Hand off once.\n` });
    expect((await cli(["context", "--bead", "x-12", "--change", "c1"])).out).toContain("- Hand off once.");
    expect((await cli(["review", "--bead", "x-12"])).out).toContain("Can't record yet: bead x-12 cites §runstate.handoff, which doesn't resolve; fix the bead's citations first.");
    expect((await cli(["review", "--bead", "x-12", "--change", "c1"])).out).toContain("record: openspec-arch review --bead x-12 --change c1 --expect");
  });

  it("4. recording a bead review needs the token of what was shown, and refuses while a citation doesn't resolve", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, [PATH]: RUNSTATE("A single swap.") }));
    bd.seed([
      { id: "x-12", title: "Swap", description: "Implements §runstate.publication." },
      { id: "x-13", title: "Both", description: "Implements §runstate.publication and §runstate.gone." },
    ]);
    const t = await token(["review", "--bead", "x-12"]);
    repo.write({ [PATH]: RUNSTATE("A two-phase swap.") });
    const stale = await cli(["review", "--bead", "x-12", "--expect", t]);
    expect(stale.code).toBe(1);
    expect(stale.err).toContain("changed since it was shown");
    expect(bd.bead("x-12").metadata?.["openspec_arch.reviewed"]).toBeUndefined();
    const t13 = await token(["review", "--bead", "x-13"]);
    const refused = await cli(["review", "--bead", "x-13", "--expect", t13]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("bead x-13 cites §runstate.gone, which doesn't resolve");
  });

  it("5. a review package follows the document tree, not dotted names", async () => {
    bd = createStubBd();
    repo = createTestRepo(
      await withAcceptance({
        ...BASE,
        "openspec/architecture/runstate/index.md": "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner.\n",
        "openspec/architecture/runstate/swap.md": "---\nid: swap\n---\n# Swap\n\n## What holds\n\n- Swap once.\n",
        "openspec/architecture/stray.md": "---\nid: runstate.stray\n---\n# Stray\n\n## What holds\n\n- Elsewhere.\n",
      }),
    );
    const r = JSON.parse((await cli(["maintain", "--package", "runstate", "--json"])).out) as { ids: string[] };
    expect(r.ids).toEqual(["runstate", "swap"]);
  });

  it("6. no indexing time is unknown, a truncated document query is partial, and the deadline stops the subprocesses", async () => {
    bd = createStubBd();
    repo = createTestRepo(CBM_FIXTURE_FILES);
    repo.write(CBM_FIXTURE_CHANGE);
    const root = realpathSync(repo.root);
    utimesSync(join(root, "src/run.py"), new Date("2026-12-04T06:24:10Z"), new Date("2026-12-04T06:24:10Z"));
    const fixture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/codebase-memory/${name}.json`, "utf8")) as Record<string, unknown>;
    const { indexed_at: _drop, ...noTime } = fixture("index_status");
    const cbm = replayCodebaseMemory(cleanup, root, { index_status: noTime, query_graph: { ...fixture("query_graph"), has_more: true, total: 9 } });
    let text = "";
    await main(["impact", "--diff"], { stdout: { write: (t) => void (text += t) }, stderr: { write: () => undefined }, cwd: root, env: { ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin } });
    expect(text).toContain("  index: unknown (project openspec-arch-fixture-cbm): codebase-memory gives no indexing time; not reindexing");
    expect(text).toContain("    partial: codebase-memory returned 2 of 9 document mentions");
    let cancelled = false;
    const hang = {
      name: "hang",
      detect: async () => ({ available: true as const, version: "1" }),
      coverage: () => new Promise<never>(() => undefined),
      changedSymbols: () => new Promise<never>(() => undefined),
      consumers: () => new Promise<never>(() => undefined),
      relatedSymbols: () => new Promise<never>(() => undefined),
      affectedTests: () => new Promise<never>(() => undefined),
      cancel: () => void (cancelled = true),
    };
    await discoverEvidence(hang, "HEAD", undefined, 50);
    expect(cancelled).toBe(true);
  });
  it("7. context --bead in a session uses the session's selected change for the bead's baselines", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/changes/c1/proposal.md": "# c1\n", [PATH]: RUNSTATE("A single swap.") }));
    bd.seed([{ id: "x-12", title: "Swap", description: "Implements §runstate.publication." }]);
    expect((await cli(["overlay", "runstate.publication", "--change", "c1"])).code).toBe(0);
    const overlay = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [overlay]: repo.read(overlay).replace("A single swap.", "A two-phase swap.") });
    expect((await cli(["use", "c1", "--session", "s1"])).code).toBe(0);
    const out = (await cli(["context", "--bead", "x-12", "--session", "s1"])).out;
    expect(out).toContain("- A two-phase swap.");
    expect(out).toContain("'runstate.publication' changed since bead x-12 was written");
    expect(out).toContain("openspec-arch review --bead x-12 --change c1");
  });

  it("8. a bead that can't be read again before its update is left alone and reported", async () => {
    bd = createStubBd();
    repo = createTestRepo(await withAcceptance({ ...BASE, [PATH]: RUNSTATE("A single swap.") }));
    const shown = await token(["review", "runstate.restoration"]);
    await cli(["review", "runstate.restoration", "--outcome", "unchanged", "--reason", "ok", "--expect", shown]);
    repo.write({ [PATH]: RUNSTATE("A two-phase swap.") });
    await cli(["maintain", "--apply"]);
    const before = bd.bead("m-1").description;
    repo.write({ [PATH]: RUNSTATE("A three-phase swap.") });
    // A bd whose `show` fails; everything else goes to the stub.
    const flaky = join(bd.dir, "flaky-bd");
    writeFileSync(flaky, `#!/bin/sh\nif [ "$1" = "show" ]; then echo "Error: database busy" >&2; exit 1; fi\nexec "${join(bd.dir, "bd")}" "$@"\n`);
    chmodSync(flaky, 0o755);
    const project = await loadProject(repo.root, { env: bd.env() });
    const beads = (await listBeads({ cwd: repo.root, env: bd.env() })) as { kind: "ok"; beads: never[] };
    const plan = planMaintenance((await detectFindings({ project, beads: beads.beads })).findings, beads.beads);
    const outcome = await applyMaintenance(plan, { cwd: repo.root, env: bd.env(), bin: flaky });
    expect(outcome.updated).toEqual([]);
    expect(outcome.failures[0]!.reason).toContain("m-1 could not be read again before updating it, so it was left as it is: Error: database busy");
    expect(bd.bead("m-1").description).toBe(before);
  });
});
