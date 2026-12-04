/** Regression tests for the reviews of group 11, each from the reviewer's scenario. */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { setReportStdin } from "../../src/cli/commands/maintain.js";
import { GENERATED_START, planMaintenance, type Finding } from "../../src/maintenance/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";

let repo: TestRepo;
let bd: StubBd;
afterEach(() => {
  repo?.dispose();
  bd?.dispose();
});

const RUNSTATE = (publication: string) =>
  `---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- ${publication}\n\n## Restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n- Restores the generation §runstate.publication installed.\n`;
const PATH = "openspec/architecture/runstate.md";
const SOLO = (text: string) => `---\nid: solo\n---\n# Solo\n\n## What holds\n\n- ${text}\n`;

async function cli(args: string[]) {
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: bd.env({ ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" }) });
  return { code, out, err };
}
async function setup(extra: Record<string, string> = {}) {
  bd = createStubBd();
  repo = createTestRepo(await withAcceptance({ "openspec/config.yaml": "schema: spec-driven\n", [PATH]: RUNSTATE("A single swap."), ...extra }));
  const shown = JSON.parse((await cli(["review", "runstate.restoration", "--json"])).out) as { token: string };
  expect((await cli(["review", "runstate.restoration", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token])).code).toBe(0);
}
const stubBd = (...args: string[]) => execFileSync(join(bd.dir, "bd"), args, { env: bd.env() });
const byIdentity = (identity: string) => bd.beads().filter((b) => b.metadata?.["openspec_arch.finding"] === identity);

describe("group 11 review: maintenance", () => {
  it("1. a revision bd stored as a number still matches, and revisions are never numeric-looking", () => {
    const finding = { identity: "review:a->b", revision: "1234567890123456", blocks: [] as string[] } as Finding;
    const plan = planMaintenance([finding], [{ id: "m-1", title: "", status: "open", description: "", metadata: { "openspec_arch.finding": "review:a->b", "openspec_arch.revision": 1234567890123456 }, dependsOn: [] }]);
    expect(plan.actions[0]!.kind).toBe("unchanged");
  });

  it("1b. applying, updating and applying again leaves one bead unchanged, with bd's number coercion", async () => {
    await setup();
    repo.write({ [PATH]: RUNSTATE("A two-phase swap.") });
    await cli(["maintain", "--apply"]);
    expect(String(bd.bead("m-1").metadata?.["openspec_arch.revision"])).toMatch(/^r[0-9a-f]{16}$/);
    repo.write({ [PATH]: RUNSTATE("A three-phase swap.") });
    await cli(["maintain", "--apply"]);
    expect((await cli(["maintain"])).out).toContain("unchanged review:runstate.restoration->runstate.publication bead m-1");
  });

  it("2. an impact finding cited only by a closed bead gets a new revision when the text changes again", async () => {
    await setup({ "openspec/architecture/solo.md": SOLO("S1.") });
    bd.seed([{ id: "x-9", title: "Done", status: "closed", description: "Implemented §solo." }]);
    repo.write({ "openspec/architecture/solo.md": SOLO("S2.") });
    await cli(["maintain", "--apply"]);
    expect(byIdentity("impact:solo")).toHaveLength(1);
    repo.write({ "openspec/architecture/solo.md": SOLO("S3.") });
    expect((await cli(["maintain"])).out).toMatch(/update {4}impact:solo bead m-\d+ \(new revision\)/);
  });

  it("3. a reference that wasn't committed when the bead was created has no baseline, and isn't an impact", async () => {
    await setup();
    repo.write({ "openspec/architecture/solo.md": SOLO("S1.") });
    bd.seed([
      { id: "x-12", title: "New", description: "Implements §solo." },
      { id: "x-9", title: "Done", status: "closed", description: "Implemented §solo." },
    ]);
    expect((await cli(["context", "--bead", "x-12"])).out).toContain("bead x-12 has no baseline for 'solo' (it wasn't in the last commit before the bead was created)");
    expect((await cli(["maintain"])).out).not.toContain("impact:solo");
  });

  it("4. an update keeps what was added to the bead and its title; only the generated text changes", async () => {
    await setup();
    repo.write({ [PATH]: RUNSTATE("A two-phase swap.") });
    await cli(["maintain", "--apply"]);
    const generated = bd.bead("m-1").description!;
    expect(generated.startsWith(GENERATED_START)).toBe(true);
    stubBd("update", "m-1", "--title", "My review", "--description", `Notes: started.\n\n${generated}\n\nLink: x`);
    repo.write({ [PATH]: RUNSTATE("A three-phase swap.") });
    await cli(["maintain", "--apply"]);
    const after = bd.bead("m-1");
    expect(after.title).toBe("My review");
    expect(after.description!.startsWith("Notes: started.\n\n")).toBe(true);
    expect(after.description!.endsWith("\n\nLink: x")).toBe(true);
    expect(after.description).toContain(GENERATED_START);
  });

  it("5. a package over a budget too small for what can't be left out says so and isn't complete", async () => {
    await setup();
    const r = JSON.parse((await cli(["maintain", "--package", "runstate", "--budget", "50", "--json"])).out) as { complete: boolean; text: string; budget: { used: number } };
    expect(r.complete).toBe(false);
    expect(r.budget.used).toBeGreaterThan(50);
    expect(r.text).toMatch(/Over budget: the parts that can't be left out need ~\d+ tokens, more than the budget of 50 tokens; rerun with a larger --budget\./);
  });

  it("6. reports naming unknown IDs are refused; a dismissed proposal makes no bead; titles are one line", async () => {
    await setup();
    setReportStdin(() => JSON.stringify({ findings: [{ type: "outdated", ids: ["runstate.nope"], summary: "x" }] }));
    const refused = await cli(["maintain", "--report", "-"]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain("IDs that don't resolve in accepted architecture or the specs: runstate.nope; nothing was recorded");
    setReportStdin(() => JSON.stringify({ findings: [{ type: "violation", ids: ["runstate.publication"], summary: "Swap code\nwrites twice." }] }));
    expect((await cli(["maintain", "--report", "-"])).code).toBe(0);
    expect((await cli(["maintain"])).out).toContain("Fix violation: Swap code writes twice.  [corrective; P2 bug]");
    const file = execFileSync("ls", [join(repo.root, "openspec/.arch/findings")], { encoding: "utf8" }).trim();
    repo.write({ [`openspec/.arch/findings/${file}`]: repo.read(`openspec/.arch/findings/${file}`).replace("status: proposed", "status: dismissed") });
    expect((await cli(["maintain"])).out).not.toContain("Fix violation");
  });

  it("8. context --bead for a bead bd doesn't have says so", async () => {
    await setup();
    const r = await cli(["context", "--bead", "x-404"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("bd has no bead 'x-404'");
  });
});
