import { readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readConfig } from "../../src/config.js";
import { DiskParseCache, MemoryParseCache, parseDocument, readArchitecture } from "../../src/documents/index.js";
import type { FileSource } from "../../src/integrations/git/file-source.js";
import { WorkingTreeSource } from "../../src/integrations/git/file-source.js";
import { gitPath, IndexSource, RevisionSource } from "../../src/integrations/git/git-sources.js";
import { readSpecs } from "../../src/integrations/openspec/specs.js";
import { loadProject } from "../../src/model/project.js";
import { scanCode } from "../../src/references/index.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

const FILES: Record<string, string> = {
  "openspec/arch.yaml": "sources: ['src/**']\n",
  "openspec/architecture/index.md": "---\nid: architecture\n---\n# Architecture\n",
  "openspec/architecture/runstate/index.md": "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- Owners mint references (§runstate.publication).\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- One swap.\n",
  "openspec/architecture/ids.yaml": "renamed:\n  runstate.swap: runstate.publication\n",
  "openspec/specs/run-state/spec.md": "# run-state Specification\n\n## Purpose\nRun state.\n\n## Requirements\n### Requirement: Swap\nThe system SHALL swap.\n",
  "openspec/changes/c1/architecture/runstate/index.md": "---\nid: runstate\n---\n# Run state, revised\n",
  "src/a.py": "# §runstate\n",
};

let repo: TestRepo;
afterEach(() => repo.dispose());

/** Everything the model derives from a snapshot, in comparable form. */
function model(source: FileSource): unknown {
  const architecture = readArchitecture(source);
  const strip = (set: typeof architecture.accepted) => ({
    units: [...set.units.values()].map((u) => ({ ...u, governing: u.governing.map((g) => g.range) })),
    parents: [...set.parents],
    diagnostics: set.diagnostics,
  });
  return {
    accepted: strip(architecture.accepted),
    overlays: [...architecture.overlays].map(([c, s]) => [c, strip(s)]),
    registry: [...architecture.registry.renamed],
    diagnostics: architecture.diagnostics,
    specs: [...readSpecs(source).main].map(([k, cap]) => [k, [...cap.requirements.values()]]),
    code: scanCode(source, readConfig(source).config),
  };
}

describe("Git snapshot sources", () => {
  it("produce the same model as the working tree for a committed, unmodified tree", () => {
    repo = createTestRepo(FILES);
    const working = model(new WorkingTreeSource(repo.root));
    expect(model(new IndexSource(repo.root))).toEqual(working);
    expect(model(new RevisionSource(repo.root, "HEAD"))).toEqual(working);
  });

  it("each see their own content when working tree, index and HEAD differ", () => {
    repo = createTestRepo(FILES);
    const path = "openspec/architecture/runstate/index.md";
    repo.write({ [path]: "---\nid: staged\n---\n" });
    repo.stage(path);
    repo.write({ [path]: "---\nid: working\n---\n" });
    const ids = (s: FileSource) => [...readArchitecture(s).accepted.units.keys()].sort();
    expect(ids(new WorkingTreeSource(repo.root))).toEqual(["architecture", "working"]);
    expect(ids(new IndexSource(repo.root))).toEqual(["architecture", "staged"]);
    expect(ids(new RevisionSource(repo.root, "HEAD"))).toEqual(["architecture", "runstate", "runstate.publication"]);
  });

  it("read an older revision", () => {
    repo = createTestRepo(FILES);
    const first = repo.git("rev-parse", "HEAD");
    repo.commitFiles({ "openspec/architecture/new.md": "---\nid: new\n---\n" });
    expect(readArchitecture(new RevisionSource(repo.root, first)).accepted.units.has("new")).toBe(false);
    expect(readArchitecture(new RevisionSource(repo.root, "HEAD")).accepted.units.has("new")).toBe(true);
  });

  it("distinguish missing files from unreadable snapshots", () => {
    repo = createTestRepo(FILES);
    expect(new IndexSource(repo.root).read("nope.md")).toEqual({ kind: "missing" });
    const bad = new RevisionSource(repo.root, "no-such-revision");
    expect(bad.read("src/a.py").kind).toBe("error");
    expect(bad.list("openspec").failures).toHaveLength(1);
  });

  it("skip committed symbolic links, like the working tree", () => {
    repo = createTestRepo(FILES);
    symlinkSync("runstate/index.md", join(repo.root, "openspec/architecture/alias.md"));
    repo.stage();
    repo.commit("link");
    for (const source of [new IndexSource(repo.root), new RevisionSource(repo.root, "HEAD"), new WorkingTreeSource(repo.root)]) {
      const listed = source.list("openspec/architecture");
      expect(listed.files).not.toContain("openspec/architecture/alias.md");
      expect(listed.skipped.map((s) => s.path)).toEqual(["openspec/architecture/alias.md"]);
    }
  });

  it("report unmerged index entries as unreadable", () => {
    repo = createTestRepo({ "a.md": "base\n" });
    repo.git("checkout", "-q", "-b", "other");
    repo.commitFiles({ "a.md": "other\n" });
    repo.git("checkout", "-q", "main");
    repo.commitFiles({ "a.md": "main\n" });
    try {
      repo.git("merge", "-q", "other");
    } catch {
      // The conflict is the point.
    }
    const source = new IndexSource(repo.root);
    expect(source.read("a.md")).toEqual({ kind: "error", message: "unmerged (conflicted) in the index" });
    expect(source.list("").failures).toEqual([{ path: "a.md", message: "unmerged (conflicted) in the index" }]);
  });
});

describe("parse cache", () => {
  const text = FILES["openspec/architecture/runstate/index.md"]!;

  it("returns the same document as an uncached parse, and is hit on the second parse", () => {
    const cache = new MemoryParseCache();
    const plain = parseDocument("p", "p", { kind: "accepted" }, text);
    const first = parseDocument("p", "p", { kind: "accepted" }, text, cache);
    const second = parseDocument("p", "p", { kind: "accepted" }, text, cache);
    expect(cache.hits).toBe(1);
    expect(second).toEqual(plain);
    expect(first).toEqual(plain);
  });

  it("persists on disk under the Git directory and survives corrupt entries", async () => {
    repo = createTestRepo(FILES);
    const dir = gitPath(repo.root, "openspec-arch/cache")!;
    expect(dir).toBe(join(repo.root, ".git/openspec-arch/cache"));
    const before = await loadProject(repo.root, { beads: false });
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) writeFileSync(join(dir, f), "{not json");
    const after = await loadProject(repo.root, { beads: false });
    expect([...after.architecture.accepted.units.keys()]).toEqual([...before.architecture.accepted.units.keys()]);
    const reread = await loadProject(repo.root, { beads: false, cache: new DiskParseCache(dir) });
    expect(reread.diagnostics).toEqual(before.diagnostics);
    expect(repo.git("status", "--porcelain")).toBe("");
  });
});

describe("review findings 2026-12-02 (group 4)", () => {
  it("reads only the project's subtree, relative to it, when the project is in a subdirectory of its repository", () => {
    repo = createTestRepo({
      "openspec/architecture/top.md": "---\nid: top\n---\n",
      "sub/proj/openspec/architecture/sub.md": "---\nid: sub\n---\n",
    });
    const root = join(repo.root, "sub/proj");
    for (const source of [new WorkingTreeSource(root), new IndexSource(root), new RevisionSource(root, "HEAD")]) {
      expect(source.list("openspec/architecture").files).toEqual(["openspec/architecture/sub.md"]);
      expect(source.read("openspec/architecture/sub.md").kind).toBe("ok");
    }
  });

  it("never takes a revision starting with '-' as a git option", () => {
    repo = createTestRepo({ "a.md": "x\n" });
    const source = new RevisionSource(repo.root, "--output=/tmp/should-not-exist");
    expect(source.list("").failures).toHaveLength(1);
  });

  it("reports accepted-document problems that appear only in a change's view", async () => {
    repo = createTestRepo({
      "openspec/architecture/area/index.md": "---\nid: area\n---\n",
      "openspec/architecture/area/a.md": "---\nid: area.a\n---\n",
      "openspec/changes/c1/architecture/area/index.md": "---\nid: area2\n---\n",
    });
    const project = await loadProject(repo.root, { beads: false });
    expect(project.diagnostics.map((d) => [d.code, d.path, d.message.startsWith("in change 'c1': ")])).toEqual([
      ["id-prefix-mismatch", "openspec/architecture/area/a.md", true],
    ]);
  });

  it("keys the parse cache on the installed parser versions", async () => {
    const { installedParserVersions } = await import("../../src/documents/cache.js");
    const versions = installedParserVersions();
    expect(versions).toContain("mdast-util-from-markdown@");
    expect(versions).not.toContain("@unknown");
  });
});
