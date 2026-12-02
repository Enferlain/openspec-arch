/** Regression tests for the external review of group 7, each from the reviewer's scenario. */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planAccept } from "../../src/authority/accept.js";
import { applyWrites, TransactionError } from "../../src/authority/transaction.js";
import { main } from "../../src/cli/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;
const SPEC = (text: string) => `# export Specification\n\n## Purpose\nExport.\n\n## Requirements\n\n### Requirement: Stream\nThe system SHALL ${text}.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n`;
const CONFIG = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/changes/c1/proposal.md": "# c1\n" };

async function cli(args: string[], interactive = false) {
  let out = "";
  let err = "";
  const code = await main(args, {
    stdout: { write: (t) => void (out += t) },
    stderr: { write: (t) => void (err += t) },
    cwd: repo.root,
    env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" },
    interactive,
    ask: async () => "y",
  });
  return { code, out, err };
}
const findings = async () =>
  (JSON.parse((await cli(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; message: string }[] }).findings.filter((f) => f.type !== "unreviewed-relationships");

describe("external review of group 7", () => {
  it("1. deleting an accepted ID outright is an unaccepted removal until the maintainer accepts it", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/g.md": doc("g", "- A guarantee nothing cites.") }));
    rmSync(join(repo.root, "openspec/architecture/g.md"));
    expect((await findings()).map((f) => `${f.type}: ${f.message}`)).toEqual(["unaccepted-removal: 'g' was accepted (decision 'fixture') but is no longer declared; its removal has not been accepted"]);
    expect((await cli(["status"])).out).toContain("  g: removed without acceptance");
    const r = await cli(["accept", "g", "--decision", "drop g"], true);
    expect(r.code).toBe(0);
    expect(r.out).toContain("  removed   g");
    expect(existsSync(join(repo.root, "openspec/.arch/acceptance/g.yaml"))).toBe(false);
    expect(await findings()).toEqual([]);
  });

  it("2. a transaction planned before another writer's change is refused, and nothing changes", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/a.md": doc("a", "- A.") }));
    repo.write({ "openspec/architecture/a.md": doc("a", "- A, edited.") });
    const planned = await planAccept(repo.root, { ids: ["a"], decision: "d1", approver: "t" });
    if (planned.kind !== "planned") throw new Error(planned.kind);
    // Another writer accepts it meanwhile, with a different decision.
    const other = await planAccept(repo.root, { ids: ["a"], decision: "d2", approver: "t" });
    if (other.kind !== "planned") throw new Error(other.kind);
    applyWrites(repo.root, "accept", other.plan.writes, { expected: other.plan.expected });
    const after = repo.read("openspec/.arch/acceptance/a.yaml");
    expect(() => applyWrites(repo.root, "accept", planned.plan.writes, { expected: planned.plan.expected })).toThrow(TransactionError);
    expect(() => applyWrites(repo.root, "accept", planned.plan.writes, { expected: planned.plan.expected })).toThrow("changed after the operation was planned");
    expect(repo.read("openspec/.arch/acceptance/a.yaml")).toBe(after);
    expect(after).toContain("decision: d2");
  });

  it("2b. record writes and transactions share one lock", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/b.md": doc("b", "- Uses §a.") }));
    const { lockPath } = await import("../../src/model/lock.js");
    const { lockRecord } = await import("../../src/freshness/records.js");
    const held = lockRecord(repo.root, "openspec/.arch/reviews/b.yaml");
    if ("locked" in held) throw new Error("not taken");
    try {
      expect(() => applyWrites(repo.root, "accept", [{ path: "openspec/architecture/a.md", content: "x\n" }])).toThrow(`another openspec-arch operation is in progress (lock '${lockPath(repo.root)}')`);
    } finally {
      held.release();
    }
  });

  it("3. the archive check catches a citation broken by a removal OpenSpec already synchronized", async () => {
    repo = createTestRepo(
      await withAcceptance({
        ...CONFIG,
        "openspec/specs/export/spec.md": SPEC("stream"),
        "openspec/architecture/e.md": doc("e", "- Keeps §spec:export/stream."),
      }),
    );
    // Synchronized already: the main spec no longer has the requirement, and the change still removes it.
    repo.write({
      "openspec/specs/export/spec.md": "# export Specification\n\n## Purpose\nExport.\n\n## Requirements\n\n### Requirement: Other\nThe system SHALL other.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n",
      "openspec/changes/c1/specs/export/spec.md": "## REMOVED Requirements\n\n### Requirement: Stream\n**Reason**: gone\n**Migration**: none\n",
    });
    const r = await cli(["archive-check", "c1"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("openspec/architecture/e.md:8  §spec:export/stream does not resolve");
  });

  it("4. a spec-only change's matching reviews outlive it: the archive check keeps them as accepted records", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/specs/export/spec.md": SPEC("stream"), "openspec/architecture/b.md": doc("b", "- Follows §spec:export/stream.") }));
    const shown = JSON.parse((await cli(["review", "b", "--json"])).out) as { token: string };
    await cli(["review", "b", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
    const modified = "## MODIFIED Requirements\n\n### Requirement: Stream\nThe system SHALL stream faster.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n";
    repo.write({ "openspec/changes/c1/specs/export/spec.md": modified });
    const inChange = JSON.parse((await cli(["review", "b", "--change", "c1", "--json"])).out) as { token: string };
    expect((await cli(["review", "b", "--change", "c1", "--outcome", "unchanged", "--reason", "still holds", "--expect", inChange.token])).code).toBe(0);
    const r = await cli(["archive-check", "c1"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Reviews made in the change, kept as accepted records (1):\n  b → spec:export/stream");
    // The change's own record goes to the archive unchanged.
    expect(existsSync(join(repo.root, "openspec/changes/c1/.arch/reviews/b.yaml"))).toBe(true);
    // As OpenSpec's archive would: synchronize the spec and move the change away.
    repo.write({ "openspec/specs/export/spec.md": SPEC("stream faster") });
    rmSync(join(repo.root, "openspec/changes/c1"), { recursive: true });
    const status = JSON.parse((await cli(["status", "--json"])).out) as { relationships: { consumer: string; status: string }[] };
    expect(status.relationships.map((x) => `${x.consumer}:${x.status}`)).toEqual(["b:current"]);
  });

  it("5. a change's review under an unsupported normalizer is dropped at acceptance, not a crash", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/a.md": doc("a", "- A."), "openspec/architecture/b.md": doc("b", "- Uses §a.") }));
    expect((await cli(["overlay", "a", "--change", "c1"])).code).toBe(0);
    repo.write({ "openspec/changes/c1/architecture/a.md": repo.read("openspec/changes/c1/architecture/a.md").replace("- A.", "- A, revised.") });
    const shown = JSON.parse((await cli(["review", "b", "--change", "c1", "--json"])).out) as { token: string };
    await cli(["review", "b", "--change", "c1", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
    const path = "openspec/changes/c1/.arch/reviews/b.yaml";
    repo.write({ [path]: repo.read(path).replace("normalizer: 1", "normalizer: 9") });
    const r = await cli(["accept", "a", "--change", "c1", "--decision", "d"], true);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Reviews in the change dropped, made against other text (1):\n  b → a");
  });
});
