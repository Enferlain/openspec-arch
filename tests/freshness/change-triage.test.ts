/** Principles reworded inside a change: the change's own triage, carried over on acceptance. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";

let repo: TestRepo;
// Beads don't matter here; the stub answers at once where bd takes a second to find no workspace.
let bd: StubBd;
beforeEach(() => void (bd = createStubBd()));
afterEach(() => {
  repo?.dispose();
  bd.dispose();
});

const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;
const FILES = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "principles: [p]\n",
  "openspec/changes/c1/proposal.md": "# c1\n",
  "openspec/architecture/p.md": doc("p", "- P1."),
  "openspec/architecture/b.md": doc("b", "- Follows §p."),
  "openspec/architecture/c.md": doc("c", "- Follows §p."),
};
const OVERLAY = "openspec/changes/c1/architecture/p.md";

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

async function review(consumer: string, change?: string) {
  const at = change === undefined ? [] : ["--change", change];
  const shown = JSON.parse((await cli(["review", consumer, ...at, "--json"])).out) as { token: string };
  const r = await cli(["review", consumer, ...at, "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
  expect(r.code, r.err).toBe(0);
}

async function triage(principle: string, affected: string[], change?: string) {
  const at = change === undefined ? [] : ["--change", change];
  const shown = JSON.parse((await cli(["triage", principle, ...at, "--json"])).out) as { token: string; outstanding: string[] };
  const r = await cli(["triage", principle, ...at, ...(affected.length === 0 ? ["--none"] : ["--affected", affected.join(",")]), "--reason", "r", "--expect", shown.token]);
  expect(r.code, r.err).toBe(0);
  return shown;
}

const report = async () =>
  JSON.parse((await cli(["status", "--json"])).out) as {
    relationships: { consumer: string; dependency: string; status: string; change?: string }[];
    triage: { principle: string; change?: string; consumers: string[] }[];
  };
const statuses = async (change?: string) => (await report()).relationships.filter((r) => r.change === change).map((r) => `${r.consumer}:${r.status}`);

/** Accepted p, with b and c reviewed against it, and change c1 rewording it. */
async function proposal() {
  repo = createTestRepo(await withAcceptance(FILES));
  await review("b");
  await review("c");
  expect((await cli(["overlay", "p", "--change", "c1"])).code).toBe(0);
  repo.write({ [OVERLAY]: repo.read(OVERLAY).replace("- P1.", "- P1, reworded.") });
}

describe("principle triage inside a change", () => {
  it("a change that rewords a principle opens a triage in its own view, and nothing changes in accepted architecture", async () => {
    await proposal();
    const r = await report();
    expect(r.triage).toEqual([{ change: "c1", principle: "p", fingerprint: expect.any(String), consumers: ["b", "c"] }]);
    expect(await statuses()).toEqual(["b:current", "c:current"]);
    const findings = (JSON.parse((await cli(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; message: string }[] }).findings;
    expect(findings.filter((f) => f.type === "principle-triage").map((f) => f.message)).toEqual([
      "in change 'c1': the change rewords principle 'p'; triage which of its consumers the proposed text affects (openspec-arch triage p --change c1)",
    ]);
    expect((await cli(["status"])).out).toContain("p [in change c1]: 2 consumers reviewed against other text → openspec-arch triage p --change c1");
    expect((await cli(["triage", "p"])).out).toContain("'p' has no open triage obligation; it has one in change 'c1' (--change c1).");
  });

  it("the consumers the change's triage names become suspect in the change only, and are reviewed there", async () => {
    await proposal();
    await triage("p", ["b"], "c1");
    expect(existsSync(join(repo.root, "openspec/changes/c1/.arch/triage/p.yaml"))).toBe(true);
    expect((await report()).triage).toEqual([]);
    expect(await statuses("c1")).toEqual(["b:suspect", "c:current"]);
    expect(await statuses()).toEqual(["b:current", "c:current"]);
    await review("b", "c1");
    expect(await statuses("c1")).toEqual(["b:current", "c:current"]);
  });

  it("accepting the change carries its triage and reviews over", async () => {
    await proposal();
    await triage("p", ["b"], "c1");
    await review("b", "c1");
    const r = await cli(["accept", "p", "--change", "c1", "--decision", "d"], true);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Principle triage made in the change, carried over: p");
    expect(r.out).toContain("Reviews carried over from the change (1):\n  b → p");
    expect(r.out).not.toContain("Opens a triage");
    expect(existsSync(join(repo.root, "openspec/changes/c1/.arch/triage/p.yaml"))).toBe(false);
    expect(repo.read("openspec/.arch/triage/p.yaml")).toContain("affected:\n  - b\n");
    const after = await report();
    expect(after.triage).toEqual([]);
    // b was reviewed against the accepted text; c was judged unaffected.
    expect(await statuses()).toEqual(["b:current", "c:current"]);
  });

  it("a triage made against text the overlay no longer has is dropped, and accepting opens the usual triage", async () => {
    await proposal();
    await triage("p", ["b"], "c1");
    repo.write({ [OVERLAY]: repo.read(OVERLAY).replace("- P1, reworded.", "- P1, reworded again.") });
    // In the change the earlier triage still binds b, and the new wording is open again.
    expect((await report()).triage.map((t) => `${t.change}:${t.principle}`)).toEqual(["c1:p"]);
    const r = await cli(["accept", "p", "--change", "c1", "--decision", "d"], true);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Principle triage made in the change against other text, dropped: p");
    expect(r.out).toContain("Opens a triage of principle p: 2 consumers reviewed against older text (openspec-arch triage p)");
    expect(existsSync(join(repo.root, "openspec/.arch/triage/p.yaml"))).toBe(false);
    expect((await report()).triage.map((t) => `${t.change ?? ""}:${t.principle}:${t.consumers.join(",")}`)).toEqual([":p:b,c"]);
  });

  it("consumers still owing a review under the accepted triage stay owed through the change's triage", async () => {
    repo = createTestRepo(await withAcceptance(FILES));
    await review("b");
    await review("c");
    // The principle changes in accepted architecture, and the accepted triage names b.
    repo.write({ "openspec/architecture/p.md": doc("p", "- P2.") });
    expect((await cli(["accept", "p", "--decision", "d1"], true)).code).toBe(0);
    await triage("p", ["b"]);
    expect(await statuses()).toEqual(["b:suspect", "c:current"]);
    // The change rewords it further; its triage names c, and b is carried as still owed.
    expect((await cli(["overlay", "p", "--change", "c1"])).code).toBe(0);
    repo.write({ [OVERLAY]: repo.read(OVERLAY).replace("- P2.", "- P3.") });
    const shown = await triage("p", ["c"], "c1");
    expect(shown.outstanding).toEqual(["b"]);
    expect(await statuses("c1")).toEqual(["b:suspect", "c:suspect"]);
    expect((await cli(["accept", "p", "--change", "c1", "--decision", "d2"], true)).code).toBe(0);
    const record = repo.read("openspec/.arch/triage/p.yaml");
    expect(record).toContain("affected:\n  - c\noutstanding:\n  - b\n");
    expect(await statuses()).toEqual(["b:suspect", "c:suspect"]);
  });

  it("a change that leaves the principle alone shows the accepted triage once, not again", async () => {
    repo = createTestRepo(await withAcceptance({ ...FILES, "openspec/architecture/q.md": doc("q", "- Q.") }));
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/p.md": doc("p", "- P2.") });
    expect((await cli(["accept", "p", "--decision", "d1"], true)).code).toBe(0);
    expect((await cli(["overlay", "q", "--change", "c1"])).code).toBe(0);
    repo.write({ "openspec/changes/c1/architecture/q.md": repo.read("openspec/changes/c1/architecture/q.md").replace("- Q.", "- Q2.") });
    expect((await report()).triage.map((t) => `${t.change ?? ""}:${t.principle}`)).toEqual([":p"]);
  });

  it("withdrawing the overlay drops the change's triage of it", async () => {
    await proposal();
    await triage("p", ["b"], "c1");
    const r = await cli(["withdraw", "--change", "c1", "p"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("triage of p");
    expect(existsSync(join(repo.root, "openspec/changes/c1/.arch/triage/p.yaml"))).toBe(false);
  });

  it("mv renames the change's triage of a principle", async () => {
    await proposal();
    await triage("p", ["b"], "c1");
    const r = await cli(["mv", "p", "principle"]);
    expect(r.code, r.err).toBe(0);
    expect(existsSync(join(repo.root, "openspec/changes/c1/.arch/triage/p.yaml"))).toBe(false);
    expect(repo.read("openspec/changes/c1/.arch/triage/principle.yaml")).toContain("principle: principle\n");
    expect(await statuses("c1")).toEqual(["b:suspect", "c:current"]);
  });

  it("a change's triage left behind after the overlay is reverted is reported as no longer applying", async () => {
    await proposal();
    await triage("p", ["b"], "c1");
    repo.write({ [OVERLAY]: repo.read(OVERLAY).replace("- P1, reworded.", "- P1.") });
    const findings = (JSON.parse((await cli(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; message: string }[] }).findings;
    expect(findings.filter((f) => f.type === "orphaned-triage").map((f) => f.message)).toEqual(["in change 'c1': the triage of 'p' no longer applies: the change no longer rewords it; remove it"]);
  });

  it("recording a triage is refused when the consumers carried as still owed changed since it was shown", async () => {
    repo = createTestRepo(await withAcceptance(FILES));
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/p.md": doc("p", "- P2.") });
    expect((await cli(["accept", "p", "--decision", "d1"], true)).code).toBe(0);
    await triage("p", ["b"]);
    expect((await cli(["overlay", "p", "--change", "c1"])).code).toBe(0);
    repo.write({ [OVERLAY]: repo.read(OVERLAY).replace("- P2.", "- P3.") });
    const shown = JSON.parse((await cli(["triage", "p", "--change", "c1", "--json"])).out) as { token: string; outstanding: string[] };
    expect(shown.outstanding).toEqual(["b"]);
    // b is reviewed against the accepted text meanwhile: it no longer owes a review there, nor in the change.
    await review("b");
    const r = await cli(["triage", "p", "--change", "c1", "--affected", "c", "--reason", "r", "--expect", shown.token]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Refused: something changed since");
  });
});
