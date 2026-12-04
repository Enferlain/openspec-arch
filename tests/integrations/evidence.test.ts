/** Code evidence (task group 11.4-11.5): the provider interface with a stub, and Codebase Memory on captured outputs. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { setEvidenceProvider } from "../../src/cli/commands/impact.js";
import { discoverEvidence, type Answer, type Candidate, type Coverage, type Provider } from "../../src/integrations/evidence/index.js";
import { CBM_FIXTURE_CHANGE, CBM_FIXTURE_FILES, replayCodebaseMemory } from "../helpers/codebase-memory.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
const cleanup: string[] = [];
afterEach(() => {
  repo?.dispose();
  setEvidenceProvider(undefined);
  for (const d of cleanup.splice(0)) rmSync(d, { recursive: true, force: true });
});

const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;
/** a depends on b; b's governing text changes after the commit. */
function setup() {
  repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/a.md": doc("a", "- Follows §b."), "openspec/architecture/b.md": doc("b", "- B1."), "src/run.py": "def swap(gen):\n    return gen + 1\n" });
  repo.write({ "openspec/architecture/b.md": doc("b", "- B2.") });
}

/** PATH without any directory holding a codebase-memory executable. */
const pathWithoutProvider = (): string =>
  (process.env["PATH"] ?? "")
    .split(delimiter)
    .filter((d) => !existsSync(join(d, "codebase-memory-mcp")) && !existsSync(join(d, "codebase-memory")))
    .join(delimiter);

async function impact(env: NodeJS.ProcessEnv = { ...process.env, PATH: pathWithoutProvider() }, json = false) {
  let out = "";
  let err = "";
  const code = await main(["impact", "--diff", ...(json ? ["--json"] : [])], { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env });
  return { code, out, err };
}

class StubProvider implements Provider {
  readonly name = "stub";
  calls: string[] = [];
  constructor(private readonly answers: { coverage?: Answer<Coverage>; changed?: Answer<{ base: string; symbols: Candidate[] }>; consumers?: Answer<Candidate[]>; tests?: Answer<Candidate[]>; throws?: string } = {}) {}
  async detect() {
    this.calls.push("detect");
    return { available: true as const, version: "9.9" };
  }
  async coverage() {
    this.calls.push("coverage");
    return this.answers.coverage ?? { kind: "ok" as const, value: { state: "fresh" as const, detail: "indexed just now" } };
  }
  async changedSymbols() {
    this.calls.push("changedSymbols");
    if (this.answers.throws !== undefined) throw new Error(this.answers.throws);
    return this.answers.changed ?? { kind: "ok" as const, value: { base: "HEAD", symbols: [{ kind: "symbol" as const, name: "run.swap", path: "src/run.py", line: 1 }] } };
  }
  async consumers() {
    this.calls.push("consumers");
    return this.answers.consumers ?? { kind: "ok" as const, value: [] };
  }
  async relatedSymbols() {
    this.calls.push("relatedSymbols");
    return { kind: "ok" as const, value: [] };
  }
  async affectedTests() {
    this.calls.push("affectedTests");
    return this.answers.tests ?? { kind: "ok" as const, value: [] };
  }
}

describe("11.4 providers: optional, labelled, honest about what they can't answer", () => {
  it("provider absent: declared impact is reported in full and discovered evidence is said to be unavailable", async () => {
    setup();
    const r = await impact();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Direct consumers (1):\n  a → b");
    expect(r.out).toContain("Discovered code evidence: unavailable (the codebase-memory CLI is not installed); declared impact above is complete.");
    repo.write({ "openspec/arch.yaml": "evidence: {provider: none}\n" });
    expect((await impact({ ...process.env })).out).toContain("Discovered code evidence: unavailable (turned off in arch.yaml (evidence.provider: none))");
  });

  it("a question the provider can't answer is marked not checked, not reported as empty", async () => {
    setup();
    setEvidenceProvider(new StubProvider({ tests: { kind: "unsupported", reason: "the stub has no test data" } }));
    const r = await impact();
    expect(r.out).toContain("  affected tests: not checked (the stub has no test data)");
    expect(r.out).not.toContain("affected tests (0)");
  });

  it("a document the provider says mentions a changed function is a candidate, and no relationship becomes suspect", async () => {
    setup();
    const without = JSON.parse((await impact(undefined, true)).out) as Record<string, unknown>;
    setEvidenceProvider(
      new StubProvider({ consumers: { kind: "ok", value: [{ kind: "document", name: "Swap", path: "docs/notes.md", line: 3, via: "run.swap" }, { kind: "caller", name: "run.publish", path: "src/run.py", via: "run.swap" }] } }),
    );
    const text = (await impact()).out;
    expect(text).toContain("Discovered code evidence from stub 9.9 (candidates, not declared relationships; nothing here becomes suspect):");
    expect(text).toContain("  candidate documents (1):\n    Swap  docs/notes.md:3 mentions run.swap");
    expect(text).toContain("  candidate callers (1):\n    run.publish  src/run.py → run.swap");
    const withProvider = JSON.parse((await impact(undefined, true)).out) as Record<string, unknown>;
    for (const key of ["changes", "direct", "indirect", "cited"]) expect(withProvider[key]).toEqual(without[key]);
    const status = JSON.parse(await (async () => {
      let out = "";
      await main(["status", "--json"], { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env });
      return out;
    })()) as { relationships: { consumer: string; status: string }[] };
    expect(status.relationships.map((r) => r.consumer)).toEqual(["a"]);
  });

  it("a stale index is reported with its scope, and nothing asks for reindexing", async () => {
    setup();
    const stub = new StubProvider({ coverage: { kind: "ok", value: { state: "stale", detail: "indexed before the last commit", scope: "project p" } } });
    setEvidenceProvider(stub);
    expect((await impact()).out).toContain("  index: stale (project p): indexed before the last commit; not reindexing");
    expect([...stub.calls].sort()).toEqual(["affectedTests", "changedSymbols", "consumers", "coverage", "detect"]);
  });

  it("a failing provider reduces only the evidence reported", async () => {
    setup();
    setEvidenceProvider(new StubProvider({ throws: "index locked" }));
    const r = await impact();
    expect(r.code).toBe(0);
    expect(r.out).toContain("Direct consumers (1):");
    expect(r.out).toContain("  changed symbols: not checked (failed: index locked)");
    expect(r.out).toContain("  candidate consumers: not checked (failed: changed symbols are unknown)");
  });
});

/** The fixture project the outputs were captured on, with the uncommitted change to swap(). */
function fixtureProject() {
  repo = createTestRepo(CBM_FIXTURE_FILES);
  repo.write(CBM_FIXTURE_CHANGE);
  return realpathSync(repo.root);
}

describe("11.5 Codebase Memory provider (captured from codebase-memory-mcp 0.12.1-fork.1)", () => {
  it("impact --diff includes changed symbols, their callers and documents mentioning them as candidates, with the provider version", async () => {
    const root = fixtureProject();
    const cbm = replayCodebaseMemory(cleanup, root);
    const r = await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Discovered code evidence from codebase-memory 0.12.1-fork.1 (candidates, not declared relationships; nothing here becomes suspect):");
    expect(r.out).toContain("  changed symbols (1) (compared with the provider's own base, master, not HEAD; callers and affected tests use it too):\n    openspec-arch-fixture-cbm.src.run.swap  src/run.py:1");
    expect(r.out).toContain("  candidate callers (1):\n    openspec-arch-fixture-cbm.src.run.publish  src/run.py");
    expect(r.out).toContain("    Swap  docs/notes.md:3 mentions openspec-arch-fixture-cbm.src.run.swap");
    expect(r.out).toContain("    Swap  docs/notes.md:3 mentions src/run.py");
    expect(r.out).toContain("  affected tests: not checked (codebase-memory has no test coverage data for this project (its test impact is experimental))");
  });

  it("an index older than the working tree is reported stale, and the provider never runs index_repository", async () => {
    const root = fixtureProject();
    const cbm = replayCodebaseMemory(cleanup, root, { index_status: { ...JSON.parse(readFileSync("tests/fixtures/codebase-memory/index_status.json", "utf8")), indexed_at: "2026-01-01T00:00:00Z" } });
    writeFileSync(join(root, "src/run.py"), "def swap(gen):\n    return gen + 3\n");
    const r = await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin });
    expect(r.out).toMatch(/ {2}index: stale \(project openspec-arch-fixture-cbm\): indexed at 2026-01-01T00:00:00Z, older than the working tree \(src\/run.py at .*\); not reindexing/);
    expect(cbm.calls().some((c) => c.includes("index_repository"))).toBe(false);
    expect(cbm.calls().map((c) => c.split(" ")[2] ?? c).sort()).toEqual(["--version", "detect_changes", "detect_changes", "index_status", "list_projects", "query_graph"]);
  });

  it("without an index for the project, coverage is unknown and its questions are not checked", async () => {
    const root = fixtureProject();
    const cbm = replayCodebaseMemory(cleanup, root, { list_projects: { projects: [{ name: "elsewhere", root_path: "/somewhere/else" }] } });
    const r = await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin });
    expect(r.out).toContain("  index: unknown: no codebase-memory index covers this project (codebase-memory-mcp cli index_repository creates one); not reindexing");
    expect(r.out).toContain("  changed symbols: not checked (no codebase-memory index covers this project)");
  });

  const captured = (name: string): Record<string, unknown> => JSON.parse(readFileSync(`tests/fixtures/codebase-memory/${name}.json`, "utf8")) as Record<string, unknown>;
  /** As when the outputs were captured: the change was made before the index was taken. */
  const asCaptured = (root: string) => utimesSync(join(root, "src/run.py"), new Date("2026-12-04T06:24:10Z"), new Date("2026-12-04T06:24:10Z"));

  it("an index taken after the last change is reported fresh", async () => {
    const root = fixtureProject();
    asCaptured(root);
    const cbm = replayCodebaseMemory(cleanup, root);
    expect((await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin })).out).toContain("  index: fresh (project openspec-arch-fixture-cbm): indexed at 2026-12-04T06:24:38Z\n");
  });

  it("partly parsed files are named, with the index's scope", async () => {
    const root = fixtureProject();
    asCaptured(root);
    const cbm = replayCodebaseMemory(cleanup, root, { index_status: { ...captured("index_status"), parse_partial: { files: ["src/odd.py"], count: 1, truncated: false } } });
    expect((await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin })).out).toContain("  index: partial (project openspec-arch-fixture-cbm): 1 files parsed partly or not at all (src/odd.py); not reindexing");
  });

  it("an answer codebase-memory truncated is reported as partial, not as complete", async () => {
    const root = fixtureProject();
    asCaptured(root);
    const truncated = { ...captured("detect_changes"), seeds: [], changed_files: [], changed_total: 42, changed_returned: 0, seed_total: 317, seed_returned: 0, truncated: true, truncation_reason: "output_budget" };
    const cbm = replayCodebaseMemory(cleanup, root, { detect_changes: truncated });
    const out = (await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin })).out;
    expect(out).toContain("    partial: codebase-memory truncated its answer (output_budget): 0 of 317 changed symbols, 0 of 42 changed files");
  });

  it("an index made through a symbolic link to the project still covers it", async () => {
    const root = fixtureProject();
    asCaptured(root);
    const links = mkdtempSync(join(tmpdir(), "openspec-arch-link-"));
    cleanup.push(links);
    symlinkSync(root, join(links, "project"));
    const cbm = replayCodebaseMemory(cleanup, root, { list_projects: { projects: [{ name: "openspec-arch-fixture-cbm", root_path: `${join(links, "project")}/` }] } });
    expect((await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin })).out).toContain("changed symbols (1)");
  });

  it("an error from codebase-memory makes that question not checked", async () => {
    const root = fixtureProject();
    const cbm = replayCodebaseMemory(cleanup, root, { query_graph: { error: "graph locked" } });
    expect((await impact({ ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin })).out).toContain("  candidate consumers: not checked (failed: query_graph: graph locked)");
  });

  it("a provider that hangs is cut off at the overall deadline", async () => {
    const hang = new StubProvider();
    hang.changedSymbols = () => new Promise(() => undefined);
    const e = await discoverEvidence(hang, "HEAD", undefined, 100);
    expect(e).toMatchObject({ kind: "ok", changed: { kind: "failed", reason: "the provider took longer than 0 s in all" }, coverage: { kind: "ok" } });
  });

  it.runIf(process.env["OPENSPEC_ARCH_LIVE_CODEBASE_MEMORY"] === "1")("live: against the installed codebase-memory-mcp on the fixture project (indexes it, then deletes the index)", async () => {
    const root = fixtureProject();
    repo.commitFiles({ "src/run.py": repo.read("src/run.py") }, "change swap");
    repo.write({ "src/run.py": "def swap(gen):\n    # §runstate\n    return gen + 5\n\ndef publish(gen):\n    return swap(gen)\n" });
    const name = `openspec-arch-live-${process.pid}`;
    execFileSync("codebase-memory-mcp", ["cli", "--quiet", "index_repository", "--repo-path", root, "--name", name], { stdio: "ignore", timeout: 300_000 });
    try {
      const { OPENSPEC_ARCH_CODEBASE_MEMORY: _unused, ...env } = process.env;
      const r = await impact(env);
      expect(r.out).toMatch(/Discovered code evidence from codebase-memory \S+/);
      expect(r.out).toContain(`${name}.src.run.swap  src/run.py`);
      expect(r.out).toContain(`${name}.src.run.publish`);
      expect(r.out).toContain("    Swap  docs/notes.md:3 mentions");
    } finally {
      execFileSync("codebase-memory-mcp", ["cli", "--quiet", "delete_project", "--project", name], { stdio: "ignore" });
    }
  }, 600_000);
});
