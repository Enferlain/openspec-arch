/**
 * Regression tests for the 2026-12-02 code review of groups 1–3. Each test
 * reproduces a reviewer's failing input.
 */
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { readConfig } from "../../src/config.js";
import { buildDocumentSet, parseDocument, readArchitecture } from "../../src/documents/index.js";
import { MemorySource, WorkingTreeSource } from "../../src/integrations/git/file-source.js";
import { parseDelta, parseMainSpec, readSpecs } from "../../src/integrations/openspec/specs.js";
import { findProjectRoot } from "../../src/model/project.js";
import { citationsInText, documentRelationships, requiresDiagnostics, resolveSpecRef, scanCode, specView } from "../../src/references/index.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo | undefined;
afterEach(() => {
  repo?.dispose();
  repo = undefined;
});

const parse = (text: string, relPath = "a.md") => parseDocument(`openspec/architecture/${relPath}`, relPath, { kind: "accepted" }, text);
const codes = (diags: { code: string }[]): string[] => diags.map((d) => d.code);

describe("file sources and the test helper", () => {
  it("does not follow symbolic links, which can loop or duplicate documents", () => {
    repo = createTestRepo({ "openspec/architecture/a/i.md": "---\nid: i\n---\n" });
    symlinkSync("../architecture", join(repo.root, "openspec/architecture/loop"));
    symlinkSync("a/i.md", join(repo.root, "openspec/architecture/alias.md"));
    symlinkSync("/nonexistent", join(repo.root, "openspec/architecture/dangling.md"));
    const snapshot = readArchitecture(new WorkingTreeSource(repo.root));
    expect([...snapshot.accepted.units.keys()]).toEqual(["i"]);
    expect(snapshot.accepted.diagnostics).toEqual([]);
    expect(snapshot.diagnostics.map((d) => [d.code, d.path])).toEqual([
      ["symlink-skipped", "openspec/architecture/alias.md"],
      ["symlink-skipped", "openspec/architecture/dangling.md"],
      ["symlink-skipped", "openspec/architecture/loop"],
    ]);
  });

  it("never lists .git or node_modules", () => {
    repo = createTestRepo({ "src/a.ts": "// §x\n", "node_modules/p/i.ts": "// §x\n" });
    const files = new WorkingTreeSource(repo.root).list("").files;
    expect(files).toContain("src/a.ts");
    expect(files.some((f) => f.startsWith(".git/") || f.startsWith("node_modules/"))).toBe(false);
  });

  it("keeps test repositories isolated when GIT_DIR points elsewhere", () => {
    const outer = createTestRepo({ "outer.md": "x\n" });
    const saved = process.env["GIT_DIR"];
    process.env["GIT_DIR"] = join(outer.root, ".git");
    try {
      repo = createTestRepo({ "inner.md": "y\n" });
      expect(repo.git("show", "HEAD:inner.md")).toBe("y");
      expect(outer.git("log", "--format=%s")).toBe("initial");
      expect(() => outer.git("show", "HEAD:inner.md")).toThrow();
    } finally {
      if (saved === undefined) delete process.env["GIT_DIR"];
      else process.env["GIT_DIR"] = saved;
      outer.dispose();
    }
  });
});

describe("document model", () => {
  it("reports an ID comment followed by stray text instead of ignoring it", () => {
    expect(codes(parse("---\nid: a\n---\n## S\n<!-- id: a.s --> trailing\n").diagnostics)).toEqual(["malformed-id-comment"]);
  });

  it("rejects a What holds nested inside another, and an ID on a What holds heading", () => {
    expect(codes(parse("---\nid: a\n---\n## What holds\n\n- x\n\n### What holds\n\n- y\n").diagnostics)).toEqual(["nested-governing"]);
    expect(codes(parse("---\nid: a\n---\n## What holds\n<!-- id: a.rules -->\n\n- x\n").diagnostics)).toEqual(["id-on-governing-heading"]);
  });

  it("never makes a unit its own parent when a document and section share an ID", () => {
    const set = buildDocumentSet([parse("---\nid: dup\n---\n## S\n<!-- id: dup -->\n")]);
    expect(set.parents.get("dup")).toBeUndefined();
    expect(codes(set.diagnostics)).toContain("duplicate-id");
  });

  it("warns when an area index.md has no ID", () => {
    const set = buildDocumentSet([parse("# Area\n", "runstate/index.md"), parse("---\nid: runstate.x\n---\n", "runstate/x.md")]);
    expect(codes(set.diagnostics)).toContain("area-index-without-id");
  });
});

const SPEC = (body: string): string => `# export Specification\n\n## Purpose\nExport.\n\n## Requirements\n### Requirement: A\nText.\n${body}\n### Requirement: B\nText.\n`;
const names = (text: string): string[] => [...parseMainSpec("export", "openspec/specs/export/spec.md", text).capability.requirements.keys()];

describe("spec parsing matches OpenSpec 2.2.0", () => {
  it("treats a backtick opener with a backtick in its info string as inline code", () => {
    expect(names(SPEC("```npm test```"))).toEqual(["A", "B"]);
  });

  it("recognizes fences indented four or more spaces, opening and closing", () => {
    expect(names(SPEC("    ```\n### Requirement: Hidden\n    ```"))).toEqual(["A", "B"]);
  });

  it("strips a byte-order mark before reading delta sections", () => {
    expect(parseDelta("c", "export", "p", "﻿## ADDED Requirements\n### Requirement: A\nText.\n").added.map((r) => r.name)).toEqual(["A"]);
  });
});

describe("delta application and spec resolution", () => {
  const files = (delta: string, extra: Record<string, string> = {}) =>
    new MemorySource({ "openspec/specs/export/spec.md": SPEC(""), "openspec/changes/c1/specs/export/spec.md": delta, ...extra });

  it("does not resurrect a requirement MODIFIED under its old name after a rename", () => {
    const snapshot = readSpecs(
      files("## RENAMED Requirements\n- FROM: `### Requirement: A`\n- TO: `### Requirement: C`\n\n## MODIFIED Requirements\n### Requirement: A\nNew.\n"),
    );
    expect([...specView(snapshot, "c1").specs.get("export")!.requirements.keys()]).toEqual(["B", "C"]);
    expect(snapshot.diagnostics.map((d) => d.code)).toEqual(["delta-conflict"]);
    expect(snapshot.diagnostics[0]?.message).toContain("MODIFIED must use the new name");
  });

  it("reports RENAMED onto an existing name as a conflict, and an ADDED that differs from the synchronized one as out of sync", () => {
    const snapshot = readSpecs(files("## ADDED Requirements\n### Requirement: A\nAgain.\n\n## RENAMED Requirements\n- FROM: `### Requirement: A`\n- TO: `### Requirement: B`\n"));
    expect(snapshot.diagnostics.map((d) => d.code)).toEqual(["delta-conflict", "delta-out-of-sync"]);
  });

  it("checks slug collisions in each change's synchronized specs", () => {
    const snapshot = readSpecs(files("## ADDED Requirements\n### Requirement: b\nText.\n"));
    expect(snapshot.diagnostics.map((d) => d.code)).toEqual(["spec-slug-collision"]);
  });

  it("follows an archived rename chain past a name that was later reused", () => {
    const snapshot = readSpecs(
      new MemorySource({
        "openspec/specs/export/spec.md": SPEC("").replace("### Requirement: A", "### Requirement: C"),
        "openspec/changes/archive/2026-01-01-one/specs/export/spec.md": "## RENAMED Requirements\n- FROM: `### Requirement: Old`\n- TO: `### Requirement: B`\n",
        "openspec/changes/archive/2026-02-01-two/specs/export/spec.md": "## RENAMED Requirements\n- FROM: `### Requirement: B`\n- TO: `### Requirement: C`\n",
      }),
    );
    expect(resolveSpecRef(specView(snapshot), "export/old")).toMatchObject({ kind: "renamed", requirement: { name: "C" } });
  });

  it("reports the old slug of a requirement the change renames and then removes as removed", () => {
    const snapshot = readSpecs(files("## RENAMED Requirements\n- FROM: `### Requirement: A`\n- TO: `### Requirement: C`\n\n## REMOVED Requirements\n### Requirement: C\n"));
    const view = specView(snapshot, "c1");
    expect(resolveSpecRef(view, "export/a")).toEqual({ kind: "removed-by-change", change: "c1", name: "C" });
    expect(resolveSpecRef(view, "export/c")).toEqual({ kind: "removed-by-change", change: "c1", name: "C" });
  });
});

describe("references", () => {
  it("finds the project root, not a source folder named openspec", () => {
    const here = fileURLToPath(new URL("../../src/integrations/git", import.meta.url));
    expect(findProjectRoot(here)).toBe(fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, ""));
  });

  it("applies negated globs and never scans openspec/ as code", () => {
    const source = new MemorySource({
      "openspec/arch.yaml": "sources: ['**/*.md', '**/*.ts', '!src/skip.ts']\n",
      "src/keep.ts": "// §a\n",
      "src/skip.ts": "// §a\n",
      "openspec/changes/archive/2026-01-01-x/architecture/a.md": "§a\n",
      "openspec/specs/s/spec.md": "§a\n",
    });
    expect(scanCode(source, readConfig(source).config).relationships.map((r) => r.path)).toEqual(["src/keep.ts"]);
  });

  it("treats a malformed §spec: citation as a broken spec reference, not the ID 'spec'", () => {
    expect(citationsInText("see §spec:Bad/Thing.")).toEqual([{ target: { kind: "spec", ref: "Bad/Thing." }, raw: "§spec:Bad/Thing.", line: 1 }]);
  });

  it("compares requires with citations through renames", () => {
    const doc = parse("---\nid: u\nrequires: [a.two]\n---\n## What holds\n\n- per §a.old\n");
    const canonical = (id: string): string => (id === "a.old" ? "a.two" : id);
    expect(codes(requiresDiagnostics(doc, documentRelationships(doc), canonical))).toEqual(["redundant-requires"]);
  });
});

describe("found while building group 6", () => {
  it("matches a plain file path (no wildcard) in sources, tests and instructions", () => {
    const source = new MemorySource({
      "openspec/arch.yaml": "sources: ['src/main.py']\ntests: ['test_main.py']\ninstructions: ['CLAUDE.md']\n",
      "src/main.py": "# §a\n",
      "test_main.py": "# §a\n",
      "CLAUDE.md": "Follow §a.\n",
    });
    expect(scanCode(source, readConfig(source).config).relationships.map((r) => [r.kind, r.path])).toEqual([
      ["instruction", "CLAUDE.md"],
      ["implementation", "src/main.py"],
      ["verification", "test_main.py"],
    ]);
  });
});
