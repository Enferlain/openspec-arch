import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main, type Io } from "../../src/cli/index.js";
import { readConfig } from "../../src/config.js";
import { MemorySource } from "../../src/integrations/git/file-source.js";
import { loadProject } from "../../src/model/project.js";
import { scanCode } from "../../src/references/index.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

const FILES: Record<string, string> = {
  "openspec/arch.yaml": "sources:\n  - 'src/**/*.py'\ntests:\n  - 'tests/**'\n",
  "openspec/architecture/runstate.md": `---
id: runstate
---

# Run state

## Publication
<!-- id: runstate.publication -->

### What holds

- A single swap installs the next generation.

## Restoration
<!-- id: runstate.restoration -->

### What holds

- Guarantees of §runstate.publication apply.

### Design

Old notes cite §runstate.swap and §runstate.legacy-handles and §nowhere.
Requirement §spec:run-state/restoration-keeps-identities.
`,
  "openspec/architecture/ids.yaml": "renamed:\n  runstate.swap: runstate.publication\nremoved:\n  runstate.legacy-handles: {reason: merged, see: runstate.restoration}\n",
  "openspec/specs/run-state/spec.md":
    "# run-state Specification\n\n## Purpose\nRun state.\n\n## Requirements\n### Requirement: Restoration keeps identities\nThe system SHALL keep identities.\n\n#### Scenario: Restore\n- **WHEN** restored\n- **THEN** identities hold\n",
  "src/runstate/restore.py": '"""Restoration (§runstate.restoration)."""\n\n\ndef restore():\n    pass\n',
  "tests/test_restore.py": "# verifies §runstate.restoration\n",
  "README.md": "not scanned §runstate\n",
};

let repo: TestRepo;
let stubDir: string;
const env = (): NodeJS.ProcessEnv => ({ ...process.env, PATH: `${stubDir}:${process.env["PATH"] ?? ""}` });

beforeEach(() => {
  repo = createTestRepo(FILES);
  stubDir = mkdtempSync(join(tmpdir(), "openspec-arch-bd-"));
  const beads = JSON.stringify([
    { id: "x-12", title: "Restore", status: "open", description: "Implements §runstate.restoration per §spec:run-state/restoration-keeps-identities." },
    { id: "x-13", title: "Broken", status: "open", description: "Mentions §ghost." },
  ]);
  writeFileSync(join(stubDir, "bd"), `#!/bin/sh\ncat <<'JSON'\n${beads}\nJSON\n`);
  chmodSync(join(stubDir, "bd"), 0o755);
});
afterEach(() => {
  repo.dispose();
  rmSync(stubDir, { recursive: true, force: true });
});

describe("code and test citations", () => {
  it("scans configured globs, classifying tests as verification", () => {
    const source = new MemorySource(FILES);
    const scan = scanCode(source, readConfig(source).config);
    expect(scan.relationships.map((r) => [r.kind, r.path, r.line])).toEqual([
      ["implementation", "src/runstate/restore.py", 1],
      ["verification", "tests/test_restore.py", 1],
    ]);
    expect(scan.coverage).toEqual({ filesScanned: 2, skipped: [], unread: [] });
  });

  it("finds a citation at its new location after the file moves", () => {
    const moved: Record<string, string> = { ...FILES, "src/restore_moved.py": FILES["src/runstate/restore.py"]! };
    delete moved["src/runstate/restore.py"];
    const source = new MemorySource(moved);
    expect(scanCode(source, readConfig(source).config).relationships[0]?.path).toBe("src/restore_moved.py");
  });

  it("reports unreadable source files as coverage gaps", () => {
    const source = new MemorySource(FILES, { "src/secret.py": "EACCES: permission denied" });
    expect(scanCode(source, readConfig(source).config).coverage.unread).toEqual([{ path: "src/secret.py", message: "EACCES: permission denied" }]);
  });
});

describe("reference resolution and reverse lookup", () => {
  it("resolves, warns and errors per citation", async () => {
    const project = await loadProject(repo.root, { env: env() });
    const refDiags = project.references.diagnostics.map((d) => [d.code, d.severity, d.ids]);
    expect(refDiags).toEqual([
      ["renamed-reference", "warning", ["runstate.swap", "runstate.publication"]],
      ["removed-reference", "error", ["runstate.legacy-handles"]],
      ["unresolved-reference", "error", ["nowhere"]],
      ["unresolved-reference", "error", ["ghost"]],
    ]);
    expect(project.references.diagnostics.find((d) => d.code === "removed-reference")?.message).toContain("§runstate.restoration");
    expect(project.references.diagnostics.find((d) => d.ids?.[0] === "ghost")?.message).toContain("bead data read live");
  });

  it("groups everything citing an ID by relationship kind", async () => {
    const project = await loadProject(repo.root, { env: env() });
    const rels = project.references.byTarget.get("runstate.restoration")!.map((r) => [r.kind, r.path]);
    expect(rels).toEqual([
      ["implementation", "src/runstate/restore.py"],
      ["verification", "tests/test_restore.py"],
      ["work", "bead:x-12"],
    ]);
    const viaRename = project.references.byTarget.get("runstate.publication")!.map((r) => r.kind);
    expect(viaRename).toEqual(["governing", "supporting"]);
  });

  it("treats a missing bd as unchecked coverage, not as no references", async () => {
    const project = await loadProject(repo.root, { bdBin: join(stubDir, "missing-bd") });
    expect(project.references.coverage.beads).toEqual({ kind: "unavailable", reason: "bd is not installed" });
  });
});

describe("openspec-arch impact", () => {
  const run = async (args: string[]): Promise<{ code: number; out: string; err: string }> => {
    let out = "";
    let err = "";
    const io: Io = { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: join(repo.root, "src"), env: env() };
    const code = await main(["impact", ...args], io);
    return { code, out, err };
  };

  it("lists consumers grouped by kind with locations and coverage", async () => {
    const r = await run(["runstate.restoration"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("runstate.restoration (section)  openspec/architecture/runstate.md:14");
    expect(r.out).toContain("implementation (1)\n  src/runstate/restore.py  src/runstate/restore.py:1");
    expect(r.out).toContain("work (1)\n  bead x-12  bead:x-12");
    expect(r.out).toContain("Coverage: 2 source/test files scanned; 2 beads read live.");
  });

  it("accepts spec references and a leading section sign", async () => {
    const r = await run(["§spec:run-state/restoration-keeps-identities", "--json"]);
    const data = JSON.parse(r.out) as { target: string; relationships: { kind: string }[] };
    expect(data.target).toBe("spec:run-state/restoration-keeps-identities");
    expect(data.relationships.map((x) => x.kind)).toEqual(["supporting", "work"]);
  });

  it("names the replacement of a removed ID and lists the citations that still use it", async () => {
    const r = await run(["runstate.legacy-handles"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("runstate.legacy-handles (removed: merged; replaced by runstate.restoration)");
    expect(r.out).toContain("unresolved (1)\n  runstate.restoration  openspec/architecture/runstate.md:23");
  });

  it("shows an ID declared only in a change's overlay as proposed", async () => {
    repo.write({ "openspec/changes/c1/architecture/extra.md": "---\nid: extra\n---\n# Extra\n" });
    const r = await run(["extra"]);
    expect(r.out).toContain("extra (proposed in c1; not accepted)");
  });

  it("exits 1 for an ID that is not declared", async () => {
    const r = await run(["nowhere"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("nowhere (not declared)");
  });

  it("rejects bad usage", async () => {
    expect((await run([])).code).toBe(2);
  });
});
