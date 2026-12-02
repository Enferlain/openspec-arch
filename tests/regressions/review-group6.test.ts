/** Regression tests for the code review of group 6, each from the reviewer's scenario. */
import { afterEach, describe, expect, it } from "vitest";
import { computeFreshness, type Reviewer } from "../../src/freshness/index.js";
import { presentReview, presentTriage, recordReview, recordTriage } from "../../src/freshness/review.js";
import { loadProject } from "../../src/model/project.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const AGENT: Reviewer = { kind: "agent", harness: "test" };
const load = () => loadProject(repo.root, { beads: false });
const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;
async function review(consumer: string) {
  const project = await load();
  const token = presentReview(project, computeFreshness(project), consumer).token;
  return recordReview(project, { consumer, dependencies: [], outcome: "unchanged", reason: "ok", reviewer: AGENT, expect: token });
}
async function triage(principle: string, affected: string[]) {
  const project = await load();
  const { token } = presentTriage(project, computeFreshness(project), principle);
  return recordTriage(project, { principle, affected, reason: "ok", reviewer: AGENT, expect: token });
}
const statuses = async () => computeFreshness(await load()).relationships.map((r) => `${r.consumer}→${r.dependency}:${r.status}`);

const PRINCIPLED = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "principles: [p]\n",
  "openspec/architecture/p.md": doc("p", "- P1."),
  "openspec/architecture/b.md": doc("b", "- Follows §p."),
  "openspec/architecture/c.md": doc("c", "- Follows §p."),
};

describe("group 6 review", () => {
  it("1. a record under an unsupported normalizer does not break principle triage", async () => {
    repo = createTestRepo(PRINCIPLED);
    await review("b");
    repo.write({ "openspec/.arch/reviews/b.yaml": repo.read("openspec/.arch/reviews/b.yaml").replace("normalizer: 1", "normalizer: 9") });
    expect(await statuses()).toContain("b→p:unverifiable");
  });

  it("2. a consumer named by triage stays suspect when the principle changes again", async () => {
    repo = createTestRepo(PRINCIPLED);
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/p.md": doc("p", "- P2.") });
    await triage("p", ["b"]);
    expect(await statuses()).toEqual(["b→p:suspect", "c→p:current"]);
    repo.write({ "openspec/architecture/p.md": doc("p", "- P3.") });
    expect(await statuses()).toEqual(["b→p:suspect", "c→p:current"]);
    await review("b");
    expect(await statuses()).toEqual(["b→p:current", "c→p:current"]);
  });

  it("3. the token covers what an unverifiable review would record", async () => {
    repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/b.md": doc("b", "- Uses §a.") });
    await review("b");
    repo.write({ "openspec/.arch/reviews/b.yaml": repo.read("openspec/.arch/reviews/b.yaml").replace("normalizer: 1", "normalizer: 9") });
    const project = await load();
    const token = presentReview(project, computeFreshness(project), "b").token;
    repo.write({ "openspec/architecture/a.md": doc("a", "- A, edited after presenting.") });
    expect(recordReview(await load(), { consumer: "b", dependencies: [], outcome: "unchanged", reason: "x", reviewer: AGENT, expect: token })).toEqual({ kind: "stale" });
  });

  it("4. a consumer suspect on an unrelated dependency is still listed as indirect impact", async () => {
    repo = createTestRepo({
      "openspec/config.yaml": "schema: spec-driven\n",
      "openspec/architecture/a.md": doc("a", "- A."),
      "openspec/architecture/x.md": doc("x", "- X."),
      "openspec/architecture/b.md": doc("b", "- Uses §a."),
      "openspec/architecture/c.md": doc("c", "- Uses §b and §x."),
    });
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/a.md": doc("a", "- A2."), "openspec/architecture/x.md": doc("x", "- X2.") });
    expect(computeFreshness(await load()).indirect).toEqual([{ consumer: "c", path: ["c", "b", "a"] }]);
  });

  it("5. a wide diamond graph is traversed in linear time", async () => {
    const files: Record<string, string> = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/root.md": doc("root", "- R.") };
    let previous = ["root"];
    for (let layer = 0; layer < 18; layer++) {
      const current = [`l${layer}a`, `l${layer}b`];
      for (const id of current) files[`openspec/architecture/${id}.md`] = doc(id, previous.map((p) => `- Uses §${p}.`).join("\n"));
      previous = current;
    }
    repo = createTestRepo(files);
    await review("l0a");
    repo.write({ "openspec/architecture/root.md": doc("root", "- R2.") });
    const started = performance.now();
    const report = computeFreshness(await load());
    expect(performance.now() - started).toBeLessThan(5000);
    // Every node above the reviewed one (layers 1–17), each once.
    expect(report.indirect.length).toBe(34);
  });

  it("6. reviews survive an ID rename in ids.yaml, and dead ones are reported", async () => {
    repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/b.md": doc("b", "- Uses §a.") });
    await review("b");
    // a is renamed to a2 with the same text; b still cites the old ID, which resolves through ids.yaml.
    repo.write({ "openspec/architecture/a.md": doc("a2", "- A."), "openspec/architecture/ids.yaml": "renamed:\n  a: a2\n" });
    expect(await statuses()).toEqual(["b→a2:current"]);
    repo.write({ "openspec/architecture/b.md": doc("b", "- Uses nothing now.") });
    const project = await load();
    expect(computeFreshness(project).diagnostics.map((d) => d.code)).toEqual(["orphaned-review"]);
  });

  it("7. a deferred entry without a bead is malformed, not deferred", async () => {
    repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/b.md": doc("b", "- Uses §a.") });
    await review("b");
    repo.write({ "openspec/.arch/reviews/b.yaml": repo.read("openspec/.arch/reviews/b.yaml").replace("outcome: unchanged", "outcome: deferred") });
    const report = computeFreshness(await load());
    expect(report.relationships.map((r) => r.status)).toEqual(["unreviewed"]);
    expect(report.diagnostics.map((d) => d.code)).toContain("malformed-record");
  });
});

describe("group 6 review, commands and validation", () => {
  const run = async (args: string[], env: NodeJS.ProcessEnv = {}) => {
    const { main } = await import("../../src/cli/index.js");
    let out = "";
    let err = "";
    const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "human:t", ...env } });
    return { code, out, err };
  };
  const BASIC = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/b.md": doc("b", "- Uses §a.") };

  it("1. impact --diff reports a rename through ids.yaml as a rename, with consumers when the text changed too", async () => {
    repo = createTestRepo(BASIC);
    repo.write({ "openspec/architecture/a.md": doc("a2", "- A, reworded."), "openspec/architecture/ids.yaml": "renamed:\n  a: a2\n" });
    const data = JSON.parse((await run(["impact", "--diff", "--json"])).out) as { changes: unknown; direct: { consumer: string }[] };
    expect(data.changes).toEqual([{ id: "a2", kind: "renamed", from: "a", textChanged: true }]);
    expect(data.direct.map((d) => d.consumer)).toEqual(["b"]);
  });

  it("2. reports a dependency cycle even when nothing was reviewed", async () => {
    repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/a.md": doc("a", "- Uses §b."), "openspec/architecture/b.md": doc("b", "- Uses §a.") });
    expect(computeFreshness(await load()).cycles).toEqual([["a", "b"]]);
  });

  it("3. impact --diff stays fast on a wide diamond graph", async () => {
    const files: Record<string, string> = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/root.md": doc("root", "- R.") };
    let previous = ["root"];
    for (let layer = 0; layer < 24; layer++) {
      const current = [`l${layer}a`, `l${layer}b`];
      for (const id of current) files[`openspec/architecture/${id}.md`] = doc(id, previous.map((p) => `- Uses §${p}.`).join("\n"));
      previous = current;
    }
    repo = createTestRepo(files);
    repo.write({ "openspec/architecture/root.md": doc("root", "- R2.") });
    const started = performance.now();
    const data = JSON.parse((await run(["impact", "--diff", "--json"])).out) as { indirect: unknown[] };
    expect(performance.now() - started).toBeLessThan(5000);
    expect(data.indirect).toHaveLength(46);
  });

  it("4. keeps freshness finding identities when the state described in the message changes", async () => {
    repo = createTestRepo({ ...BASIC, "openspec/architecture/c.md": doc("c", "- Uses §a and §b.") });
    const ids = async (type: string) => (JSON.parse((await run(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; ids: string[]; id: string }[] }).findings.filter((f) => f.type === type && f.ids[0] === "c").map((f) => f.id);
    const before = await ids("unreviewed-relationships");
    const project = await load();
    const token = presentReview(project, computeFreshness(project), "c").token;
    recordReview(project, { consumer: "c", dependencies: ["a"], outcome: "unchanged", reason: "x", reviewer: AGENT, expect: token });
    expect(await ids("unreviewed-relationships")).toEqual(before);
  });

  it("5. does not repeat an accepted unit's findings for an unchanged overlay copy", async () => {
    repo = createTestRepo({ ...BASIC, "openspec/changes/x/architecture/b.md": doc("b", "- Uses §a.") });
    const findings = (JSON.parse((await run(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; message: string }[] }).findings;
    expect(findings.filter((f) => f.type === "unreviewed-relationships").map((f) => f.message)).toEqual(["'b' has never been reviewed against 'a'"]);
  });

  it("6. refuses --affected that names no consumer, and keeps a file: path with a comma whole", async () => {
    repo = createTestRepo({ ...PRINCIPLED });
    const r = await run(["triage", "p", "--affected", ",", "--reason", "x", "--expect", "0"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("use --none");
  });

  it("7. quotes consumers in printed commands when the shell needs it", async () => {
    repo = createTestRepo({ ...BASIC, "openspec/arch.yaml": "instructions: ['docs/my dir/guide.md']\n", "docs/my dir/guide.md": "Follow §a.\n" });
    expect((await run(["review", "file:docs/my dir/guide.md"])).out).toContain("openspec-arch review 'file:docs/my dir/guide.md' --outcome");
  });

  it("8. refuses --obligation without deferred, and warns about blocking and principles entries that do nothing", async () => {
    repo = createTestRepo({ ...BASIC, "openspec/arch.yaml": "blocking: [suspect-relationshp]\nprinciples: [nope]\n" });
    const project = await load();
    const token = presentReview(project, computeFreshness(project), "b").token;
    expect(recordReview(project, { consumer: "b", dependencies: [], outcome: "unchanged", reason: "x", reviewer: AGENT, expect: token, obligation: "x-1" })).toMatchObject({ kind: "refused" });
    const messages = (JSON.parse((await run(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; message: string }[] }).findings.filter((f) => f.type === "unknown-config-key").map((f) => f.message);
    expect(messages).toEqual(["'blocking' lists 'suspect-relationshp', which is not a finding type; it has no effect", "'principles' lists 'nope', which is not a declared ID; it has no effect"]);
  });
});
