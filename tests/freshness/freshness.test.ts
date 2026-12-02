import { afterEach, describe, expect, it } from "vitest";
import { main, type Io } from "../../src/cli/index.js";
import { computeFreshness, serializeReview, type Reviewer, type ReviewRecord } from "../../src/freshness/index.js";
import { presentReview, presentTriage, recordReview, recordTriage } from "../../src/freshness/review.js";
import { loadProject } from "../../src/model/project.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const AGENT: Reviewer = { kind: "agent", harness: "test" };
const NOW = new Date("2026-12-02T12:00:00Z");
const load = () => loadProject(repo.root, { beads: false });

const doc = (id: string, holds: string, design = "Explanation.") => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n\n## Design\n\n${design}\n`;

const BASE: Record<string, string> = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/architecture/a.md": doc("a", "- A holds."),
  "openspec/architecture/b.md": doc("b", "- B relies on §a."),
  "openspec/architecture/c.md": doc("c", "- C relies on §b."),
};

/** Present and record in one step, as an agent would after reading the presentation. */
async function review(consumer: string, outcome: "revised" | "unchanged" | "deferred" | "escalated" = "unchanged", extra: { dependencies?: string[]; obligation?: string; change?: string } = {}) {
  const project = await load();
  const token = presentReview(project, computeFreshness(project), consumer, extra.change).token;
  return recordReview(project, {
    consumer,
    dependencies: extra.dependencies ?? [],
    outcome,
    reason: "checked",
    reviewer: AGENT,
    expect: token,
    now: NOW,
    ...(extra.obligation === undefined ? {} : { obligation: extra.obligation }),
    ...(extra.change === undefined ? {} : { change: extra.change }),
  });
}

async function statusOf(consumer: string, dependency: string, change?: string) {
  const report = computeFreshness(await load());
  return report.relationships.find((r) => r.consumer === consumer && r.dependency === dependency && (r.change ?? "") === (change ?? ""));
}

describe("6.1 review records and computed suspicion", () => {
  it("starts unreviewed, becomes current after a review, and suspect when the dependency's governing text changes", async () => {
    repo = createTestRepo(BASE);
    expect((await statusOf("b", "a"))?.status).toBe("unreviewed");
    expect(await review("b")).toMatchObject({ kind: "recorded", path: "openspec/.arch/reviews/b.yaml", dependencies: ["a"] });
    expect((await statusOf("b", "a"))?.status).toBe("current");
    repo.write({ "openspec/architecture/a.md": doc("a", "- A holds, differently.") });
    expect(await statusOf("b", "a")).toMatchObject({ status: "suspect", dependencyChanged: true, consumerChanged: false });
  });

  it("is not made suspect by a detail-only change", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    repo.write({ "openspec/architecture/a.md": doc("a", "- A holds.", "A completely rewritten explanation.") });
    expect((await statusOf("b", "a"))?.status).toBe("current");
  });

  it("keeps each relationship's own consumer fingerprint when dependencies are reviewed at different times", async () => {
    repo = createTestRepo({ ...BASE, "openspec/architecture/c.md": doc("c", "- C relies on §a and §b.") });
    await review("c", "unchanged", { dependencies: ["a"] });
    const first = repo.read("openspec/.arch/reviews/c.yaml");
    repo.write({ "openspec/architecture/c.md": doc("c", "- C relies on §a and §b, revised.") });
    await review("c", "revised", { dependencies: ["b"] });
    expect(await statusOf("c", "a")).toMatchObject({ status: "suspect", consumerChanged: true, dependencyChanged: false });
    expect((await statusOf("c", "b"))?.status).toBe("current");
    const aBlock = (text: string) => text.slice(text.indexOf("  a:"), text.indexOf("  b:") === -1 ? undefined : text.indexOf("  b:"));
    expect(aBlock(repo.read("openspec/.arch/reviews/c.yaml"))).toBe(aBlock(first));
  });

  it("never treats editing as reviewing", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    repo.write({ "openspec/architecture/a.md": doc("a", "- A changed.") });
    const record = repo.read("openspec/.arch/reviews/b.yaml");
    repo.write({ "openspec/architecture/b.md": doc("b", "- B relies on §a, and was edited.") });
    expect(await statusOf("b", "a")).toMatchObject({ status: "suspect", dependencyChanged: true, consumerChanged: true });
    expect(repo.read("openspec/.arch/reviews/b.yaml")).toBe(record);
  });

  it("writes identical bytes for identical reviews, with a fixed key order", async () => {
    repo = createTestRepo(BASE);
    await review("c");
    const once = repo.read("openspec/.arch/reviews/c.yaml");
    await review("c", "unchanged", { dependencies: ["b"] });
    expect(repo.read("openspec/.arch/reviews/c.yaml")).toBe(once);
    expect(once).toMatch(/^version: 1\nconsumer: c\ndependencies:\n {2}b:\n {4}slice: contract\n {4}consumer-fingerprint: sha256:/);
    const record: ReviewRecord = { consumer: "x", dependencies: new Map() };
    expect(serializeReview(record)).toBe(serializeReview(record));
  });

  it("reports a record under an unsupported normalizer as unverifiable, never as suspect", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    repo.write({ "openspec/.arch/reviews/b.yaml": repo.read("openspec/.arch/reviews/b.yaml").replace("normalizer: 1", "normalizer: 99") });
    expect((await statusOf("b", "a"))?.status).toBe("unverifiable");
    expect(await review("b")).toMatchObject({ kind: "recorded" });
    expect((await statusOf("b", "a"))?.status).toBe("current");
  });

  it("lets a change's unchanged overlay unit keep its accepted review", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    repo.write({ "openspec/changes/x/architecture/b.md": doc("b", "- B relies on §a.", "Detail only.") });
    expect((await statusOf("b", "a", "x"))?.status).toBe("current");
    repo.write({ "openspec/changes/x/architecture/b.md": doc("b", "- B relies on §a, more strongly.") });
    expect(await statusOf("b", "a", "x")).toMatchObject({ status: "suspect", consumerChanged: true });
    expect(await review("b", "revised", { change: "x" })).toMatchObject({ kind: "recorded", path: "openspec/changes/x/.arch/reviews/b.yaml" });
    expect((await statusOf("b", "a", "x"))?.status).toBe("current");
  });
});

describe("6.2 the review operation", () => {
  it("records a deferred review with its bead, and requires one", async () => {
    repo = createTestRepo(BASE);
    expect(await review("b", "deferred")).toEqual({ kind: "refused", reason: "a deferred review needs --obligation <bead>" });
    await review("b", "deferred", { obligation: "x-12" });
    expect(repo.read("openspec/.arch/reviews/b.yaml")).toContain("obligation: x-12");
    expect((await statusOf("b", "a"))?.status).toBe("deferred");
  });

  it("refuses to record when a fingerprint changed after the review was presented", async () => {
    repo = createTestRepo(BASE);
    const project = await load();
    const token = presentReview(project, computeFreshness(project), "b").token;
    repo.write({ "openspec/architecture/a.md": doc("a", "- Changed while reviewing.") });
    const result = recordReview(await load(), { consumer: "b", dependencies: [], outcome: "unchanged", reason: "x", reviewer: AGENT, expect: token });
    expect(result).toEqual({ kind: "stale" });
    expect(() => repo.read("openspec/.arch/reviews/b.yaml")).toThrow();
  });

  it("refuses when the record file changed after the review was presented", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    repo.write({ "openspec/architecture/a.md": doc("a", "- Changed.") });
    const project = await load();
    const token = presentReview(project, computeFreshness(project), "b").token;
    repo.write({ "openspec/.arch/reviews/b.yaml": `${repo.read("openspec/.arch/reviews/b.yaml")}# touched\n` });
    expect(recordReview(await load(), { consumer: "b", dependencies: [], outcome: "unchanged", reason: "x", reviewer: AGENT, expect: token })).toEqual({ kind: "stale" });
  });

  it("shows the reviewed text against the current text when the review was made at a commit", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    repo.stage();
    repo.commit("review b");
    repo.write({ "openspec/architecture/a.md": doc("a", "- A holds, now differently.") });
    const project = await load();
    const item = presentReview(project, computeFreshness(project), "b").items[0]!;
    expect(item.diff).toEqual(["- - A holds.", "+ - A holds, now differently."]);
  });

  it("works end to end through the CLI", async () => {
    repo = createTestRepo(BASE);
    const run = async (args: string[]) => {
      let out = "";
      let err = "";
      const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "human:Imi" } };
      return { code: await main(args, io), out, err };
    };
    const shown = await run(["review", "b"]);
    expect(shown.out).toContain("unreviewed  a");
    const token = /--expect ([0-9a-f]+)/.exec(shown.out)![1]!;
    expect((await run(["review", "b", "--outcome", "unchanged", "--reason", "fine", "--expect", "0000"])).code).toBe(1);
    const recorded = await run(["review", "b", "--outcome", "unchanged", "--reason", "fine", "--expect", token]);
    expect(recorded.code).toBe(0);
    expect(repo.read("openspec/.arch/reviews/b.yaml")).toContain("name: Imi");
    expect((await run(["status"])).out).toContain("Unreviewed: 1 relationships in 1 consumers");
  });
});

describe("6.3 indirect impact", () => {
  it("lists C as indirect impact via B when A changes and B's contract does not", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/a.md": doc("a", "- A changed.") });
    const report = computeFreshness(await load());
    expect(report.relationships.filter((r) => r.status === "suspect").map((r) => [r.consumer, r.dependency])).toEqual([["b", "a"]]);
    expect(report.indirect).toEqual([{ consumer: "c", path: ["c", "b", "a"] }]);
  });

  it("makes C directly suspect once B's contract changes", async () => {
    repo = createTestRepo(BASE);
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/b.md": doc("b", "- B relies on §a, and more.") });
    const report = computeFreshness(await load());
    expect(report.relationships.filter((r) => r.status === "suspect").map((r) => r.consumer).sort()).toEqual(["b", "c"]);
    expect(report.indirect).toEqual([]);
  });

  it("reports dependency cycles instead of looping", async () => {
    repo = createTestRepo({ ...BASE, "openspec/architecture/a.md": doc("a", "- A relies on §c.") });
    await review("a");
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/c.md": doc("c", "- C relies on §b, changed.") });
    const report = computeFreshness(await load());
    // In dependency direction: a depends on c, c on b, b on a.
    expect(report.cycles).toEqual([["a", "c", "b"]]);
  });

  it("impact --diff lists governing changes, direct and indirect consumers", async () => {
    repo = createTestRepo(BASE);
    repo.write({ "openspec/architecture/a.md": doc("a", "- A changed.", "Also new detail.") });
    let out = "";
    const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env };
    expect(await main(["impact", "--diff", "--json"], io)).toBe(0);
    const data = JSON.parse(out) as { changes: unknown; direct: { consumer: string }[]; indirect: unknown };
    expect(data.changes).toEqual([{ id: "a", kind: "changed" }]);
    expect(data.direct.map((d) => d.consumer)).toEqual(["b"]);
    expect(data.indirect).toEqual([{ consumer: "c", path: ["c", "b", "a"] }]);
  });
});

describe("6.4 principles and triage", () => {
  const PRINCIPLED: Record<string, string> = {
    ...BASE,
    "openspec/arch.yaml": "principles: [principles]\n",
    "openspec/architecture/principles.md": "---\nid: principles\n---\n# Principles\n\n## Single writer\n<!-- id: principles.single-writer -->\n\n### What holds\n\n- One writer per state.\n",
    "openspec/architecture/x.md": doc("x", "- Follows §principles.single-writer."),
    "openspec/architecture/y.md": doc("y", "- Follows §principles.single-writer."),
    "openspec/architecture/z.md": doc("z", "- Follows §principles.single-writer."),
  };

  it("creates one triage obligation instead of making every consumer suspect", async () => {
    repo = createTestRepo(PRINCIPLED);
    for (const c of ["x", "y", "z"]) await review(c);
    repo.write({ "openspec/architecture/principles.md": PRINCIPLED["openspec/architecture/principles.md"]!.replace("One writer per state.", "Exactly one writer per state.") });
    const report = computeFreshness(await load());
    expect(report.triage.map((t) => [t.principle, t.consumers])).toEqual([["principles.single-writer", ["x", "y", "z"]]]);
    expect(report.relationships.filter((r) => r.status === "suspect")).toEqual([]);
  });

  it("makes only the consumers named in the triage suspect, and clears the obligation", async () => {
    repo = createTestRepo(PRINCIPLED);
    for (const c of ["x", "y", "z"]) await review(c);
    repo.write({ "openspec/architecture/principles.md": PRINCIPLED["openspec/architecture/principles.md"]!.replace("One writer per state.", "Exactly one writer per state.") });
    const project = await load();
    const { token } = presentTriage(project, computeFreshness(project), "principles.single-writer");
    expect(recordTriage(project, { principle: "principles.single-writer", affected: ["y"], reason: "only y writes", reviewer: AGENT, expect: token, now: NOW })).toMatchObject({ kind: "recorded" });
    const report = computeFreshness(await load());
    expect(report.triage).toEqual([]);
    expect(report.relationships.filter((r) => r.status === "suspect").map((r) => r.consumer)).toEqual(["y"]);
    await review("y");
    expect(computeFreshness(await load()).relationships.filter((r) => r.status === "suspect")).toEqual([]);
  });
});

describe("6.5 instruction files", () => {
  it("tracks enrolled instruction files as consumers and lists them in impact", async () => {
    repo = createTestRepo({ ...BASE, "openspec/arch.yaml": "instructions: ['CLAUDE.md']\n", "CLAUDE.md": "# Rules\n\nAlways follow §a.\n\n```\n§not-a-citation\n```\n" });
    expect((await statusOf("file:CLAUDE.md", "a"))?.status).toBe("unreviewed");
    expect(await review("file:CLAUDE.md")).toMatchObject({ kind: "recorded", path: "openspec/.arch/reviews/files/CLAUDE.md.yaml" });
    repo.write({ "openspec/architecture/a.md": doc("a", "- A changed.") });
    expect((await statusOf("file:CLAUDE.md", "a"))?.status).toBe("suspect");
    let out = "";
    const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env };
    await main(["impact", "a"], io);
    expect(out).toContain("instruction (1)\n  CLAUDE.md  CLAUDE.md:3");
  });
});
