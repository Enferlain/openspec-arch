import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main, type Io } from "../../src/cli/index.js";
import type { ValidationReport } from "../../src/validation/index.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

const CLI = new URL("../../dist/cli/index.js", import.meta.url).pathname;

let repo: TestRepo;
let bin: string;

beforeEach(() => {
  bin = mkdtempSync(join(tmpdir(), "openspec-arch-bin-"));
  // `openspec-arch` on PATH runs the built CLI (for Git hooks); `bd` is a stub with one bead.
  writeFileSync(join(bin, "openspec-arch"), `#!/bin/sh\nexec node ${CLI} "$@"\n`);
  writeFileSync(
    join(bin, "bd"),
    `#!/bin/sh\ncat <<'JSON'\n${JSON.stringify([{ id: "x-1", title: "t", status: "open", description: "Uses §ghost." }])}\nJSON\n`,
  );
  chmodSync(join(bin, "openspec-arch"), 0o755);
  chmodSync(join(bin, "bd"), 0o755);
});
afterEach(() => {
  repo?.dispose();
  rmSync(bin, { recursive: true, force: true });
});

const env = (): NodeJS.ProcessEnv => ({ ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` });

async function validate(args: string[], cwd = repo.root): Promise<{ code: number; out: string; err: string; report: ValidationReport }> {
  let out = "";
  let err = "";
  const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd, env: env() };
  const code = await main(["validate", ...args, "--json"], io);
  return { code, out, err, report: (out === "" ? undefined : JSON.parse(out)) as ValidationReport };
}

const types = (r: ValidationReport): string[] => [...new Set(r.findings.map((f) => f.type))].sort();

const CLEAN: Record<string, string> = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "sources: ['src/**']\n",
  "openspec/architecture/runstate.md": "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- Follows §runstate.\n",
  "openspec/architecture/ids.yaml": "renamed:\n  runstate.swap: runstate.publication\n",
  "src/a.py": "# §runstate.publication\n",
};

describe("validate: findings", () => {
  it("passes a clean project, exits 0 and writes nothing", async () => {
    repo = createTestRepo(CLEAN);
    const r = await validate(["--no-beads"]);
    expect(r.code).toBe(0);
    expect(r.report.findings).toEqual([]);
    expect(r.report.coverage).toMatchObject({ documents: { accepted: 1, overlays: 0 }, units: 2, sourceFiles: 1 });
    expect(repo.git("status", "--porcelain")).toBe("");
  });

  it("reports each error type with file, line and IDs, and exits 1", async () => {
    repo = createTestRepo({
      ...CLEAN,
      "openspec/architecture/bad.md": "---\nid: Bad\n---\n",
      "openspec/architecture/nofm.md": "# No ID\n",
      "openspec/architecture/dup.md": "---\nid: runstate\n---\n## What holds\n\n- per §does-not-exist\n\n### Inner\n<!-- id: runstate.inner -->\n",
      "openspec/architecture/comment.md": "---\nid: c\n---\n## S\n<!-- id: c.s requires: -->\n",
      "openspec/architecture/ids.yaml": "renamed:\n  a: b\n  b: a\n  runstate.swap: runstate.publication\n",
    });
    const r = await validate(["--no-beads"]);
    expect(r.code).toBe(1);
    expect(types(r.report).filter((t) => r.report.findings.find((f) => f.type === t)?.severity === "error")).toEqual([
      "alias-cycle",
      "duplicate-id",
      "id-section-in-governing",
      "invalid-id",
      "malformed-id-comment",
      "missing-document-id",
      "unresolved-reference",
    ]);
    const unresolved = r.report.findings.find((f) => f.type === "unresolved-reference")!;
    expect(unresolved).toMatchObject({ ids: ["does-not-exist"], locations: [{ path: "openspec/architecture/dup.md", line: 6 }], basis: "snapshot" });
    expect(unresolved.action).toContain("declared ID");
  });

  it("reports warnings and advisories without failing", async () => {
    repo = createTestRepo({
      ...CLEAN,
      "openspec/arch.yaml": "sources: ['src/**']\nlimits: {governingTokens: 5, fanOut: 1}\n",
      "openspec/architecture/w.md": "---\nid: w\nstatus: accepted\nrequires: [runstate]\n---\n## What holds\n\n- Old name §runstate.swap and §runstate.\n",
      "openspec/architecture/x.md": "---\nid: x\n---\n## What holds\n\n- Also §runstate.\n",
    });
    const r = await validate(["--no-beads"]);
    expect(r.code).toBe(0);
    expect(types(r.report)).toEqual(["high-fan-out", "oversized-governing", "redundant-requires", "renamed-reference", "status-ignored"]);
    expect(r.report.counts.error).toBe(0);
  });

  it("keeps a finding's identity across runs and when lines move", async () => {
    repo = createTestRepo({ ...CLEAN, "openspec/architecture/r.md": "---\nid: r\n---\n## What holds\n\n- per §ghost\n" });
    const first = (await validate(["--no-beads"])).report.findings.find((f) => f.type === "unresolved-reference")!;
    const again = (await validate(["--no-beads"])).report.findings.find((f) => f.type === "unresolved-reference")!;
    repo.write({ "openspec/architecture/r.md": "---\nid: r\n---\n\nIntro.\n\n## What holds\n\n- per §ghost\n" });
    const moved = (await validate(["--no-beads"])).report.findings.find((f) => f.type === "unresolved-reference")!;
    expect(again.id).toBe(first.id);
    expect(moved.id).toBe(first.id);
    expect(moved.locations[0]!.line).not.toBe(first.locations[0]!.line);
    expect(first.id).toMatch(/^F-[0-9a-f]{16}$/);
  });

  it("carries the format version, snapshot, checks and coverage", async () => {
    repo = createTestRepo(CLEAN);
    const { report } = await validate(["--no-beads"]);
    expect(report.version).toBe(1);
    expect(report.snapshot).toEqual({ kind: "working-tree" });
    expect(report.checks).toContain("references");
    expect(report.coverage.beads).toEqual({ kind: "unavailable", reason: "bead reading disabled" });
  });
});

describe("validate: snapshots and scopes", () => {
  it("fails the staged snapshot when only an unstaged edit fixes it", async () => {
    repo = createTestRepo(CLEAN);
    const path = "openspec/architecture/runstate.md";
    repo.write({ [path]: `${CLEAN[path]}\n- Broken §nowhere.\n` });
    repo.stage(path);
    repo.write({ [path]: CLEAN[path]! });
    expect((await validate(["--no-beads"])).code).toBe(0);
    const staged = await validate(["--staged", "--no-beads"]);
    expect(staged.code).toBe(1);
    expect(staged.report.snapshot).toEqual({ kind: "index" });
  });

  it("ignores untracked files in --ci", async () => {
    repo = createTestRepo(CLEAN);
    repo.write({ "openspec/architecture/untracked.md": "---\nid: runstate\n---\n" });
    expect((await validate(["--no-beads"])).code).toBe(1);
    const ci = await validate(["--ci", "HEAD", "--no-beads"]);
    expect(ci.code).toBe(0);
    expect(ci.report.snapshot).toMatchObject({ kind: "revision", revision: "HEAD" });
  });

  it("resolves staged architecture against staged specs", async () => {
    const spec = (reqs: string[]) =>
      `# s Specification\n\n## Purpose\nS.\n\n## Requirements\n${reqs.map((r) => `### Requirement: ${r}\nThe system SHALL ${r}.\n`).join("\n")}`;
    repo = createTestRepo({ ...CLEAN, "openspec/specs/s/spec.md": spec(["Keep"]) });
    repo.write({ "openspec/architecture/c.md": "---\nid: c\n---\n## What holds\n\n- Per §spec:s/added.\n" });
    repo.stage("openspec/architecture/c.md");
    repo.write({ "openspec/specs/s/spec.md": spec(["Keep", "Added"]) });
    expect((await validate(["--no-beads"])).code).toBe(0);
    const staged = await validate(["--staged", "--no-beads"]);
    expect(staged.report.findings.map((f) => f.type)).toEqual(["unresolved-spec-reference"]);
  });

  it("labels findings that depend on beads as live, even in --ci", async () => {
    repo = createTestRepo(CLEAN);
    const ci = await validate(["--ci", "HEAD"]);
    const bead = ci.report.findings.find((f) => f.locations[0]!.path === "bead:x-1")!;
    expect(bead).toMatchObject({ basis: "live", type: "unresolved-reference" });
    expect(bead.message).toContain("read live");
  });

  it("--since reports a duplicate introduced by a changed file, and references into it, but not old problems elsewhere", async () => {
    repo = createTestRepo({ ...CLEAN, "openspec/architecture/old.md": "---\nid: old\n---\n## What holds\n\n- Preexisting §ghost.\n- Uses §runstate.publication.\n" });
    repo.write({
      "openspec/architecture/new.md": "---\nid: runstate\n---\n",
      "openspec/architecture/runstate.md": CLEAN["openspec/architecture/runstate.md"]!.replace(/## Publication[\s\S]*/, ""),
    });
    const r = await validate(["--since", "HEAD", "--no-beads"]);
    expect(r.report.scope).toMatchObject({ kind: "since", revision: "HEAD" });
    const summary = r.report.findings.map((f) => [f.type, f.ids.join(",")]);
    expect(summary).toContainEqual(["duplicate-id", "runstate"]);
    expect(summary).toContainEqual(["unresolved-reference", "runstate.publication"]);
    expect(summary).not.toContainEqual(["unresolved-reference", "ghost"]);
  });

  it("--area reports findings in the area and references into it", async () => {
    repo = createTestRepo({
      ...CLEAN,
      "openspec/architecture/runstate.md": `${CLEAN["openspec/architecture/runstate.md"]}\n- Inside §ghost-a.\n`,
      "openspec/architecture/other.md": "---\nid: other\n---\n## What holds\n\n- Outside §ghost-b.\n",
    });
    const r = await validate(["--area", "runstate", "--no-beads"]);
    expect(r.report.findings.map((f) => f.ids[0])).toEqual(["ghost-a"]);
    expect((await validate(["--area", "nope", "--no-beads"])).code).toBe(2);
  });

  it("rejects conflicting options and unknown revisions", async () => {
    repo = createTestRepo(CLEAN);
    expect((await validate(["--staged", "--ci", "HEAD"])).code).toBe(2);
    expect((await validate(["--fix", "--staged"])).code).toBe(2);
    expect((await validate(["--ci", "no-such-rev"])).code).toBe(2);
  });
});

describe("validate --fix and coverage", () => {
  it("rewrites citations of renamed IDs and nothing else", async () => {
    repo = createTestRepo({
      ...CLEAN,
      "openspec/architecture/a.md": "---\nid: a\nrequires: [runstate.swap]\n---\n## What holds\n\n- Per §runstate.swap, see `§runstate.swap` and §runstate.swapper.\n",
      "src/b.py": "x = 1  # §runstate.swap.\n",
    });
    const r = await validate(["--fix", "--no-beads"]);
    expect(repo.read("openspec/architecture/a.md")).toBe(
      "---\nid: a\nrequires: [runstate.swap]\n---\n## What holds\n\n- Per §runstate.publication, see `§runstate.swap` and §runstate.swapper.\n",
    );
    expect(repo.read("src/b.py")).toBe("x = 1  # §runstate.publication.\n");
    const fix = (r.report as unknown as { fix: { rewrites: unknown[]; notFixed: { reason: string }[] } }).fix;
    expect(fix.rewrites).toHaveLength(2);
    expect(fix.notFixed.map((n) => n.reason)).toEqual([expect.stringContaining("'requires' is a declaration")]);
    expect(r.report.findings.map((f) => f.type)).toEqual(["unresolved-reference", "redundant-requires", "renamed-reference"]);
  });

  it("states that nothing was verified when no architecture exists", async () => {
    repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n" });
    let out = "";
    const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: env() };
    expect(await main(["validate", "--no-beads"], io)).toBe(0);
    expect(out).toContain("Checked: 0 accepted and 0 proposed architecture documents, 0 IDs, 0 citations");
    expect(out).toContain("No architecture documents exist, so nothing about architecture was verified.");
  });

  it("states that bead citations were not checked when bd is not installed", async () => {
    repo = createTestRepo(CLEAN);
    let out = "";
    const empty = mkdtempSync(join(tmpdir(), "openspec-arch-nobd-"));
    const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: { ...process.env, PATH: empty } };
    try {
      expect(await main(["validate"], io)).toBe(0);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
    expect(out).toContain("beads not checked (bd is not installed)");
  });

  it("reports an unreadable spec file as unchecked rather than its references as valid", async () => {
    repo = createTestRepo({ ...CLEAN, "openspec/specs/s/spec.md": "# s\n", "openspec/architecture/c.md": "---\nid: c\n---\n- §spec:s\n" });
    chmodSync(join(repo.root, "openspec/specs/s/spec.md"), 0o000);
    try {
      const r = await validate(["--no-beads"]);
      expect(r.code).toBe(1);
      expect(r.report.coverage.unread).toEqual(["openspec/specs/s/spec.md"]);
      expect(types(r.report)).toContain("unreadable");
    } finally {
      chmodSync(join(repo.root, "openspec/specs/s/spec.md"), 0o644);
    }
  });
});

describe("git-hooks", () => {
  const hooks = async (action: string): Promise<string> => {
    let out = "";
    const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (out += t) }, cwd: repo.root, env: env() };
    await main(["git-hooks", action], io);
    return out;
  };
  const commit = (message: string): { ok: boolean; output: string } => {
    try {
      repo.git("-c", `core.hooksPath=${repo.git("rev-parse", "--git-path", "hooks")}`, "commit", "-q", "-m", message);
      return { ok: true, output: "" };
    } catch (error) {
      return { ok: false, output: String((error as { stderr?: string }).stderr ?? error) };
    }
  };

  it("chains with an existing Beads-style hook in core.hooksPath, and both run on commit", async () => {
    repo = createTestRepo(CLEAN);
    const marker = join(repo.root, "beads-ran");
    repo.write({
      ".beads/hooks/pre-commit": `#!/usr/bin/env sh\n# --- BEGIN BEADS INTEGRATION ---\ntouch ${marker}\n# --- END BEADS INTEGRATION ---\n`,
    });
    chmodSync(join(repo.root, ".beads/hooks/pre-commit"), 0o755);
    repo.git("config", "core.hooksPath", ".beads/hooks");
    expect(await hooks("install")).toContain("added");
    expect(await hooks("install")).toContain("unchanged");
    const hookText = readFileSync(join(repo.root, ".beads/hooks/pre-commit"), "utf8");
    expect(hookText).toContain("# --- BEGIN BEADS INTEGRATION ---");
    expect(hookText).toContain("openspec-arch validate --staged");

    const prevPath = process.env["PATH"];
    process.env["PATH"] = env()["PATH"];
    try {
      repo.write({ "openspec/architecture/bad.md": "---\nid: bad\n---\n## What holds\n\n- §nowhere\n" });
      repo.stage("openspec/architecture/bad.md");
      const blocked = commit("bad");
      expect(blocked.ok).toBe(false);
      expect(readFileSync(marker, "utf8")).toBe("");
      repo.write({ "openspec/architecture/bad.md": "---\nid: bad\n---\n" });
      repo.stage("openspec/architecture/bad.md");
      expect(commit("good").ok).toBe(true);
    } finally {
      process.env["PATH"] = prevPath;
    }
  });

  it("places the block before a top-level exec, and uninstall leaves the rest unchanged", async () => {
    repo = createTestRepo(CLEAN);
    const path = join(repo.root, ".git/hooks/pre-commit");
    const original = "#!/bin/sh\necho before\nexec other-tool \"$@\"\n";
    writeFileSync(path, original);
    await hooks("install");
    const installed = readFileSync(path, "utf8");
    expect(installed.indexOf("openspec-arch validate")).toBeLessThan(installed.indexOf("exec other-tool"));
    expect(await hooks("status")).toContain("installed");
    await hooks("uninstall");
    expect(readFileSync(path, "utf8")).toBe(original);
  });
});
