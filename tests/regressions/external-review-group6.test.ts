/** Regression tests for the external review of group 6, each from the reviewer's scenario. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeFreshness, findCycles, readRecords, readState, writeRecord, type Reviewer } from "../../src/freshness/index.js";
import { presentReview, presentTriage, recordReview, recordTriage } from "../../src/freshness/review.js";
import { WorkingTreeSource } from "../../src/integrations/git/file-source.js";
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
const statuses = async (change?: string) =>
  computeFreshness(await load())
    .relationships.filter((r) => r.change === change)
    .map((r) => `${r.consumer}→${r.dependency}:${r.status}`);

const SPEC = (text: string) =>
  `# export Specification\n\n## Purpose\nExport.\n\n## Requirements\n\n### Requirement: Stream\nThe system SHALL ${text}.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n`;

const run = async (args: string[]) => {
  const { main } = await import("../../src/cli/index.js");
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "human:t" } });
  return { code, out, err };
};

describe("external review of group 6", () => {
  it("1. a later triage of the principle does not clear an earlier triage's unreviewed obligation", async () => {
    repo = createTestRepo({
      "openspec/config.yaml": "schema: spec-driven\n",
      "openspec/arch.yaml": "principles: [p]\n",
      "openspec/architecture/p.md": doc("p", "- P1."),
      "openspec/architecture/b.md": doc("b", "- Follows §p."),
      "openspec/architecture/c.md": doc("c", "- Follows §p."),
    });
    await review("b");
    await review("c");
    repo.write({ "openspec/architecture/p.md": doc("p", "- P2.") });
    await triage("p", ["b"]);
    repo.write({ "openspec/architecture/p.md": doc("p", "- P3.") });
    const project = await load();
    expect(presentTriage(project, computeFreshness(project), "p").outstanding).toEqual(["b"]);
    // The second triage names only c; b's obligation from the first is carried, not dropped.
    expect(await triage("p", ["c"])).toMatchObject({ kind: "recorded" });
    expect(repo.read("openspec/.arch/triage/p.yaml")).toContain("outstanding:\n  - b\n");
    expect(await statuses()).toEqual(["b→p:suspect", "c→p:suspect"]);
    // Only a review clears it.
    await review("b");
    expect(await statuses()).toEqual(["b→p:current", "c→p:suspect"]);
  });

  describe("2. freshness inside a change covers inherited consumers and spec-only changes", () => {
    it("an overlay that changes a dependency makes the accepted consumer suspect in the change's view", async () => {
      repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/b.md": doc("b", "- Uses §a.") });
      await review("b");
      repo.write({ "openspec/changes/x/architecture/a.md": doc("a", "- A, as proposed.") });
      expect(await statuses("x")).toEqual(["b→a:suspect"]);
      expect(await statuses()).toEqual(["b→a:current"]);
    });

    it("a change that leaves an inherited relationship alone does not repeat it", async () => {
      repo = createTestRepo({
        "openspec/config.yaml": "schema: spec-driven\n",
        "openspec/architecture/a.md": doc("a", "- A."),
        "openspec/architecture/b.md": doc("b", "- Uses §a."),
        "openspec/changes/x/architecture/z.md": doc("z", "- Z."),
      });
      expect(await statuses("x")).toEqual([]);
      expect(await statuses()).toEqual(["b→a:unreviewed"]);
    });

    it("a spec-only change that modifies a cited requirement makes its consumer suspect in that change", async () => {
      repo = createTestRepo({
        "openspec/config.yaml": "schema: spec-driven\n",
        "openspec/specs/export/spec.md": SPEC("stream"),
        "openspec/architecture/b.md": doc("b", "- Follows §spec:export/stream."),
      });
      await review("b");
      repo.write({ "openspec/changes/c/specs/export/spec.md": "## MODIFIED Requirements\n\n### Requirement: Stream\nThe system SHALL stream faster.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n" });
      expect(await statuses("c")).toEqual(["b→spec:export/stream:suspect"]);
    });
  });

  describe("3. record writes cannot lose a concurrent update", () => {
    it("a write based on what was read is refused if the file changed since that read", () => {
      repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/.arch/reviews/b.yaml": "version: 1\nconsumer: b\ndependencies: {}\n" });
      const records = readRecords(new WorkingTreeSource(repo.root), []);
      const path = "openspec/.arch/reviews/b.yaml";
      writeFileSync(join(repo.root, path), "version: 1\nconsumer: b\ndependencies: {}\n# concurrent\n");
      expect(writeRecord(repo.root, path, "x", readState(records, path))).toBe("stale");
      expect(repo.read(path)).toContain("# concurrent");
    });

    it("writers are serialized by the project lock", async () => {
      repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n" });
      const { lockPath } = await import("../../src/model/lock.js");
      const { hostname } = await import("node:os");
      const { mkdirSync } = await import("node:fs");
      const { dirname } = await import("node:path");
      // Held by a live process (the test runner's parent).
      mkdirSync(dirname(lockPath(repo.root)), { recursive: true });
      writeFileSync(lockPath(repo.root), JSON.stringify({ pid: process.ppid, host: hostname() }));
      expect(writeRecord(repo.root, "openspec/.arch/reviews/b.yaml", "x", "absent", { waitMs: 50 })).toEqual({ locked: lockPath(repo.root) });
    });
  });

  describe("5. impact --diff includes cited spec requirements", () => {
    const FILES = {
      "openspec/config.yaml": "schema: spec-driven\n",
      "openspec/specs/export/spec.md": SPEC("stream"),
      "openspec/architecture/b.md": doc("b", "- Follows §spec:export/stream."),
      "openspec/architecture/c.md": doc("c", "- Uses §b."),
    };

    it("a changed requirement lists its consumers and their indirect impact", async () => {
      repo = createTestRepo(FILES);
      repo.write({ "openspec/specs/export/spec.md": SPEC("stream in chunks") });
      const data = JSON.parse((await run(["impact", "--diff", "--json"])).out) as { changes: unknown; direct: { consumer: string }[]; indirect: { path: string[] }[] };
      expect(data.changes).toEqual([{ id: "spec:export/stream", kind: "changed" }]);
      expect(data.direct.map((d) => d.consumer)).toEqual(["b"]);
      expect(data.indirect.map((i) => i.path)).toEqual([["c", "b", "spec:export/stream"]]);
    });

    it("a removed requirement lists the consumers whose citation it broke", async () => {
      repo = createTestRepo(FILES);
      repo.write({ "openspec/specs/export/spec.md": "# export Specification\n\n## Purpose\nExport.\n\n## Requirements\n\n### Requirement: Other\nThe system SHALL other.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n" });
      const data = JSON.parse((await run(["impact", "--diff", "--json"])).out) as { changes: unknown; direct: { consumer: string }[] };
      expect(data.changes).toEqual([{ id: "spec:export/stream", kind: "removed" }]);
      expect(data.direct.map((d) => d.consumer)).toEqual(["b"]);
    });
  });

  it("6. cycle search handles a very long dependency chain without exhausting the stack", () => {
    const edges: [string, string][] = [];
    for (let i = 0; i < 50000; i++) edges.push([`n${i}`, `n${i + 1}`]);
    edges.push(["n50000", "n0"]);
    const cycles = findCycles(edges);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toHaveLength(50001);
  });

  describe("follow-up", () => {
    const SPEC_ONLY = {
      "openspec/config.yaml": "schema: spec-driven\n",
      "openspec/specs/export/spec.md": SPEC("stream"),
      "openspec/architecture/a.md": doc("a", "- A."),
      "openspec/architecture/b.md": doc("b", "- Follows §spec:export/stream and §a."),
    };
    const MODIFIED = "## MODIFIED Requirements\n\n### Requirement: Stream\nThe system SHALL stream faster.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n";

    it("1. review --change presents and records a review in a spec-only change", async () => {
      repo = createTestRepo(SPEC_ONLY);
      await review("b");
      repo.write({ "openspec/changes/c/specs/export/spec.md": MODIFIED });
      const shown = JSON.parse((await run(["review", "b", "--change", "c", "--json"])).out) as { token: string; items: { dependency: string; status: string }[] };
      expect(shown.items.map((i) => `${i.dependency}:${i.status}`)).toEqual(["spec:export/stream:suspect"]);
      const recorded = await run(["review", "b", "--change", "c", "--outcome", "unchanged", "--reason", "holds", "--expect", shown.token]);
      expect(recorded.code).toBe(0);
      expect(repo.read("openspec/changes/c/.arch/reviews/b.yaml")).toContain("spec:export/stream:");
      expect(await statuses("c")).toEqual(["b→spec:export/stream:current"]);
      // Recording took and released the record's lock.
      expect(() => repo.read("openspec/changes/c/.arch/reviews/b.yaml.lock")).toThrow();
    });

    it("2. review --change on a consumer the change does not affect points to the accepted review", async () => {
      repo = createTestRepo({ ...SPEC_ONLY, "openspec/changes/c/specs/other/spec.md": "## ADDED Requirements\n\n### Requirement: X\nThe system SHALL x.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n" });
      const r = await run(["review", "b", "--change", "c"]);
      expect(r.err).toContain("change 'c' changes nothing 'b' depends on; review it without --change");
      expect((await run(["review", "b", "--change", "nope"])).err).toContain("'nope' is not an active change");
    });

    it("3. a triage is recorded through the CLI under the record's lock", async () => {
      repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/arch.yaml": "principles: [p]\n", "openspec/architecture/p.md": doc("p", "- P1."), "openspec/architecture/b.md": doc("b", "- Follows §p.") });
      await review("b");
      repo.write({ "openspec/architecture/p.md": doc("p", "- P2.") });
      const shown = JSON.parse((await run(["triage", "p", "--json"])).out) as { token: string };
      expect((await run(["triage", "p", "--affected", "b", "--reason", "r", "--expect", shown.token])).code).toBe(0);
      expect(await statuses()).toEqual(["b→p:suspect"]);
    });
  });
});
