/** Regression tests for the code reviews of group 7, each from the reviewer's scenario. */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyWrites, journalPath, TransactionError } from "../../src/authority/transaction.js";
import { main } from "../../src/cli/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;
const CONFIG = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/changes/c1/proposal.md": "# c1\n" };

async function cli(args: string[], options: { cwd?: string; interactive?: boolean } = {}) {
  let out = "";
  let err = "";
  const code = await main(args, {
    stdout: { write: (t) => void (out += t) },
    stderr: { write: (t) => void (err += t) },
    cwd: options.cwd ?? repo.root,
    env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" },
    interactive: options.interactive === true,
    ask: async () => "y",
  });
  return { code, out, err };
}
const types = async () => (JSON.parse((await cli(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; message: string }[] }).findings.filter((f) => f.type !== "unreviewed-relationships");

describe("group 7 review: authority and transactions", () => {
  it("1. removing a unit's whole 'What holds' is unaccepted, and accepting it removes the record", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/a.md": doc("a", "- One owner.\n- Two.") }));
    repo.write({ "openspec/architecture/a.md": "---\nid: a\n---\n# a\n\nNo guarantees any more.\n" });
    expect((await types()).map((f) => f.message)).toEqual(["the governing text of 'a' was removed since it was accepted (decision 'fixture')"]);
    expect((await cli(["editorial", "a", "--reason", "x"])).err).toContain("removing a guarantee changes its meaning");
    expect((await cli(["accept", "a", "--decision", "d"], { interactive: true })).code).toBe(0);
    expect(existsSync(join(repo.root, "openspec/.arch/acceptance/a.yaml"))).toBe(false);
    expect(await types()).toEqual([]);
  });

  it("2. each project in a repository has its own journal: an interrupted transaction is undone only in its own project", async () => {
    const files = (p: string, text: string) => ({ [`${p}/openspec/config.yaml`]: "schema: spec-driven\n", [`${p}/openspec/architecture/y.md`]: doc("y", text) });
    repo = createTestRepo({ ...files("a", "- Y for A."), ...files("b", "- Y for B, precious.") });
    const a = join(repo.root, "a");
    expect(() => applyWrites(a, "accept", [{ path: "openspec/architecture/y.md", content: "changed\n" }, { path: "openspec/architecture/z.md", content: "z\n" }], { crashAfter: 1 })).toThrow("simulated crash");
    expect(journalPath(a)).not.toBe(journalPath(join(repo.root, "b")));
    const fromB = await cli(["status"], { cwd: join(repo.root, "b") });
    expect(fromB.err).toBe("");
    expect(repo.read("b/openspec/architecture/y.md")).toBe(doc("y", "- Y for B, precious."));
    expect(repo.read("a/openspec/architecture/y.md")).toBe("changed\n");
    expect((await cli(["status"], { cwd: a })).err).toContain("an interrupted 'accept' was undone");
    expect(repo.read("a/openspec/architecture/y.md")).toBe(doc("y", "- Y for A."));
  });

  it("3. a write that fails midway restores every file before the error is reported", async () => {
    repo = createTestRepo({ ...CONFIG, "openspec/architecture/a.md": doc("a", "- A."), blocker: "a file, not a directory\n" });
    let error: unknown;
    try {
      applyWrites(repo.root, "accept", [
        { path: "openspec/architecture/a.md", content: "new\n" },
        { path: "blocker/x.md", content: "z\n" },
      ]);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(TransactionError);
    expect((error as Error).message).toContain("every file was restored");
    expect(repo.read("openspec/architecture/a.md")).toBe(doc("a", "- A."));
    expect(existsSync(journalPath(repo.root))).toBe(false);
    // The lock was released: the next transaction runs.
    applyWrites(repo.root, "accept", [{ path: "openspec/architecture/a.md", content: "next\n" }]);
    expect(repo.read("openspec/architecture/a.md")).toBe("next\n");
  });

  it("3b. a command that meets another transaction's lock reports it instead of crashing", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/runstate.md": doc("runstate", "- R.") }));
    const lock = journalPath(repo.root).replace(/\.journal$/, ".lock");
    mkdirSync(join(lock, ".."), { recursive: true });
    writeFileSync(lock, JSON.stringify({ pid: process.ppid, host: (await import("node:os")).hostname() }));
    const r = await cli(["overlay", "runstate", "--change", "c1"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("another openspec-arch operation is in progress");
  });

  it("3c. a carried-over review joins the consumer's accepted record even when that record is kept under an older ID", async () => {
    const base = await withAcceptance({ ...CONFIG, "openspec/architecture/r.md": doc("r", "- R."), "openspec/architecture/q.md": doc("q", "- Q."), "openspec/architecture/b.md": doc("b", "- Uses §r and §q.") });
    repo = createTestRepo(base);
    const shown = JSON.parse((await cli(["review", "b", "--json"])).out) as { token: string };
    await cli(["review", "b", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
    repo.write({ "openspec/.arch/reviews/b-old.yaml": repo.read("openspec/.arch/reviews/b.yaml").replace("consumer: b\n", "consumer: b-old\n"), "openspec/architecture/ids.yaml": "renamed:\n  b-old: b\n" });
    (await import("node:fs")).rmSync(join(repo.root, "openspec/.arch/reviews/b.yaml"));
    expect((await cli(["overlay", "r", "--change", "c1"])).code).toBe(0);
    repo.write({ "openspec/changes/c1/architecture/r.md": repo.read("openspec/changes/c1/architecture/r.md").replace("- R.", "- R, revised.") });
    const inChange = JSON.parse((await cli(["review", "b", "--change", "c1", "--json"])).out) as { token: string };
    expect((await cli(["review", "b", "--change", "c1", "--outcome", "unchanged", "--reason", "holds", "--expect", inChange.token])).code).toBe(0);
    expect((await cli(["accept", "r", "--change", "c1", "--decision", "d"], { interactive: true })).code).toBe(0);
    expect(existsSync(join(repo.root, "openspec/.arch/reviews/b-old.yaml"))).toBe(false);
    const record = repo.read("openspec/.arch/reviews/b.yaml");
    expect(record).toContain("consumer: b\n");
    expect(record).toContain("  q:\n");
    expect(record).toContain("  r:\n");
  });

  it("4. accept --json writes only JSON to stdout", async () => {
    repo = createTestRepo({ ...CONFIG, "openspec/architecture/a.md": doc("a", "- A.") });
    const r = await cli(["accept", "a", "--decision", "d", "--json"], { interactive: true });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ version: 1, accepted: ["a"] });
    expect(r.err).toContain("Accepting in place");
  });
});

describe("group 7 review: mv", () => {
  it("1. an empty 'renamed:' key in ids.yaml is filled in, not a crash", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/r.md": doc("r", "- R."), "openspec/architecture/ids.yaml": "renamed:\nremoved:\n  zz: {reason: y}\n" }));
    const r = await cli(["mv", "r", "rr"]);
    expect(r.code).toBe(0);
    expect(repo.read("openspec/architecture/ids.yaml")).toBe("renamed:\n  r: rr\nremoved:\n  zz: { reason: y }\n");
  });

  it("2. renames IDs in ID comments that span lines", async () => {
    const a = "---\nid: a\n---\n# a\n\n## S\n<!-- id: a.s -->\n\n### What holds\n\n- S.\n\n## T\n<!-- id: a.t requires: a,\n  a.s -->\n\n### What holds\n\n- T.\n\n## U\n<!--\n  id: a.u\n-->\n\n### What holds\n\n- U.\n";
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/architecture/a.md": a }));
    expect((await cli(["mv", "a.s", "a.z"])).code).toBe(0);
    expect(repo.read("openspec/architecture/a.md")).toContain("<!-- id: a.t requires: a,\n  a.z -->");
    expect((await cli(["mv", "a.u", "a.w"])).code).toBe(0);
    expect(repo.read("openspec/architecture/a.md")).toContain("<!--\n  id: a.w\n-->");
    // (The fixture's uncited 'requires' are advisories it had before.)
    expect((await types()).map((f) => f.type)).toEqual(["uncited-requires", "uncited-requires"]);
  });

  it("3. a consumer whose acceptance record is kept under an older ID stays accepted", async () => {
    const files = await withAcceptance({ ...CONFIG, "openspec/architecture/r.md": doc("r", "- R."), "openspec/architecture/a.md": doc("a", "- Uses §r.") });
    files["openspec/.arch/acceptance/a-old.yaml"] = files["openspec/.arch/acceptance/a.yaml"]!.replace("id: a\n", "id: a-old\n");
    delete files["openspec/.arch/acceptance/a.yaml"];
    repo = createTestRepo({ ...files, "openspec/architecture/ids.yaml": "renamed:\n  a-old: a\n" });
    expect(await types()).toEqual([]);
    const r = await cli(["mv", "r", "rr"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Editorial entries recorded for: a.");
    expect(await types()).toEqual([]);
  });

  it("4. renaming a principle changes only that entry in arch.yaml", async () => {
    repo = createTestRepo(await withAcceptance({ ...CONFIG, "openspec/arch.yaml": "sources: ['src/**']\nprinciples:\n  - p   # the one rule\n", "openspec/architecture/p.md": doc("p", "- P.") }));
    expect((await cli(["mv", "p", "principle"])).code).toBe(0);
    expect(repo.read("openspec/arch.yaml")).toBe("sources: ['src/**']\nprinciples:\n  - principle   # the one rule\n");
  });
});
