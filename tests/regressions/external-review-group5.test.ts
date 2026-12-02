/**
 * Regression tests for the external review of groups 1–5 (commit 79da5c5),
 * each built from the reviewer's scenario.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseDocument } from "../../src/documents/parse.js";
import { documentFingerprint } from "../../src/fingerprints/index.js";
import { MemorySource, WorkingTreeSource } from "../../src/integrations/git/file-source.js";
import { IndexSource, RevisionSource } from "../../src/integrations/git/git-sources.js";
import { readSpecs } from "../../src/integrations/openspec/specs.js";
import { loadProject } from "../../src/model/project.js";
import { citationsInMarkdown, resolveSpecRef, specView } from "../../src/references/index.js";
import { parseMarkdown } from "../../src/documents/parse.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo | undefined;
afterEach(() => {
  repo?.dispose();
  repo = undefined;
});

const SPEC = (reqs: Record<string, string>): string =>
  `# export Specification\n\n## Purpose\nExport.\n\n## Requirements\n${Object.entries(reqs)
    .map(([name, body]) => `### Requirement: ${name}\n${body}\n`)
    .join("\n")}`;

describe("1. inherited references resolve in the change's view", () => {
  it("reports an unchanged accepted document whose dependency a change removes", async () => {
    repo = createTestRepo({
      "openspec/config.yaml": "schema: spec-driven\n",
      "openspec/architecture/a.md": "---\nid: a\n---\n## What holds\n\n- Relies on §b.section.\n",
      "openspec/architecture/b.md": "---\nid: b\n---\n## Section\n<!-- id: b.section -->\n\nText.\n",
      "openspec/changes/c/architecture/b.md": "---\nid: b\n---\nSection removed.\n",
    });
    const project = await loadProject(repo.root, { beads: false });
    const broken = project.diagnostics.filter((d) => d.code === "unresolved-reference");
    expect(broken.map((d) => [d.path, d.message])).toEqual([
      ["openspec/architecture/a.md", "in change 'c': §b.section does not resolve to any declared ID"],
    ]);
  });
});

describe("2. synchronized but not yet archived changes", () => {
  const files = (main: Record<string, string>, delta: string) =>
    new MemorySource({ "openspec/specs/export/spec.md": SPEC(main), "openspec/changes/c/specs/export/spec.md": delta });

  it("accepts ADDED, RENAMED and REMOVED that are already in the main specs", () => {
    const snapshot = readSpecs(
      files(
        { X: "The system SHALL x.", New: "The system SHALL n." },
        "## ADDED Requirements\n### Requirement: X\nThe system SHALL x.\n\n## RENAMED Requirements\n- FROM: `### Requirement: Old`\n- TO: `### Requirement: New`\n\n## REMOVED Requirements\n### Requirement: Gone\n",
      ),
    );
    expect(snapshot.diagnostics).toEqual([]);
    const view = specView(snapshot, "c");
    expect(resolveSpecRef(view, "export/old")).toMatchObject({ kind: "renamed", requirement: { name: "New" } });
    expect(resolveSpecRef(view, "export/gone")).toEqual({ kind: "removed-by-change", change: "c", name: "Gone" });
  });

  it("warns when a synchronized ADDED requirement differs from the change's delta", () => {
    const snapshot = readSpecs(files({ X: "The system SHALL x." }, "## ADDED Requirements\n### Requirement: X\nThe system SHALL x, revised.\n"));
    expect(snapshot.diagnostics.map((d) => [d.code, d.severity])).toEqual([["delta-out-of-sync", "warning"]]);
  });
});

describe("3. ambiguous pending spec references", () => {
  it("does not bind accepted text to one of two differing proposals", () => {
    const snapshot = readSpecs(
      new MemorySource({
        "openspec/specs/export/spec.md": SPEC({ Keep: "The system SHALL keep." }),
        "openspec/changes/c1/specs/export/spec.md": "## ADDED Requirements\n### Requirement: Stream\nThe system SHALL stream one way.\n",
        "openspec/changes/c2/specs/export/spec.md": "## ADDED Requirements\n### Requirement: Stream\nThe system SHALL stream another way.\n",
      }),
    );
    expect(resolveSpecRef(specView(snapshot), "export/stream")).toEqual({ kind: "ambiguous", changes: ["c1", "c2"] });
  });

  it("names every change when they agree", () => {
    const same = "## ADDED Requirements\n### Requirement: Stream\nThe system SHALL stream.\n";
    const snapshot = readSpecs(
      new MemorySource({
        "openspec/specs/export/spec.md": SPEC({ Keep: "The system SHALL keep." }),
        "openspec/changes/c1/specs/export/spec.md": same,
        "openspec/changes/c2/specs/export/spec.md": same,
      }),
    );
    expect(resolveSpecRef(specView(snapshot), "export/stream")).toMatchObject({ kind: "pending", change: "c1, c2" });
  });
});

describe("4. citation offsets never land on an escaped occurrence", () => {
  it("leaves the offset unknown when entities make the mapping ambiguous, and maps it when escapes alone are involved", () => {
    const withEntity = "\\§old &amp; §old\n";
    const c1 = citationsInMarkdown(parseMarkdown(withEntity), withEntity);
    expect(c1).toHaveLength(1);
    expect(c1[0]!.offset === undefined || withEntity.slice(c1[0]!.offset, c1[0]!.offset + 4) === "§old").toBe(true);
    expect(c1[0]!.offset).not.toBe(1);

    const escapesOnly = "\\*x\\* \\§old then §old\n";
    const c2 = citationsInMarkdown(parseMarkdown(escapesOnly), escapesOnly);
    expect(c2.map((c) => c.offset)).toEqual([escapesOnly.lastIndexOf("§old")]);
  });

  it("gives up rather than guess when an entity produces the citation text", () => {
    const text = "&sect;old and §old\n";
    const found = citationsInMarkdown(parseMarkdown(text), text);
    expect(found).toHaveLength(2);
    expect(found.map((c) => c.offset)).toEqual([undefined, undefined]);
  });
});

describe("5. rename history composes across archive and change", () => {
  it("follows an archived rename and then the change's own", () => {
    const snapshot = readSpecs(
      new MemorySource({
        "openspec/specs/export/spec.md": SPEC({ B: "The system SHALL b." }),
        "openspec/changes/archive/2026-01-01-ab/specs/export/spec.md": "## RENAMED Requirements\n- FROM: `### Requirement: A`\n- TO: `### Requirement: B`\n",
        "openspec/changes/c/specs/export/spec.md": "## RENAMED Requirements\n- FROM: `### Requirement: B`\n- TO: `### Requirement: C`\n",
      }),
    );
    expect(resolveSpecRef(specView(snapshot, "c"), "export/a")).toMatchObject({ kind: "renamed", requirement: { name: "C" } });
    expect(resolveSpecRef(specView(snapshot), "export/a")).toMatchObject({ kind: "renamed", requirement: { name: "B" } });
  });
});

describe("6. symbolic links are never followed, at any depth or entry point", () => {
  it("refuses direct reads and listings through a link, in the working tree and in Git", () => {
    repo = createTestRepo({ "real/doc.md": "x\n", "openspec/config.yaml": "schema: spec-driven\n" });
    mkdirSync(join(repo.root, "outside"));
    writeFileSync(join(repo.root, "outside/secret.md"), "secret\n");
    symlinkSync("../real/doc.md", join(repo.root, "openspec/arch.yaml"));
    symlinkSync("../real", join(repo.root, "openspec/architecture"));
    repo.stage();
    repo.commit("links");
    for (const source of [new WorkingTreeSource(repo.root), new IndexSource(repo.root), new RevisionSource(repo.root, "HEAD")]) {
      expect(source.read("openspec/arch.yaml").kind).toBe("error");
      expect(source.read("openspec/architecture/doc.md").kind).toBe("error");
      const listed = source.list("openspec/architecture");
      expect(listed.files).toEqual([]);
      expect(listed.skipped.map((s) => s.path)).toEqual(["openspec/architecture"]);
    }
  });
});

describe("7. overlay base fingerprints include the document ID", () => {
  it("changes when only the ID changes", () => {
    const a = parseDocument("x", "x", { kind: "accepted" }, "---\nid: a\n---\nBody.\n");
    const b = parseDocument("x", "x", { kind: "accepted" }, "---\nid: b\n---\nBody.\n");
    expect(documentFingerprint(a).value).not.toBe(documentFingerprint(b).value);
  });
});

describe("follow-up review of the fixes", () => {
  it("gives a change with only spec deltas its own relationship view", async () => {
    repo = createTestRepo({
      "openspec/config.yaml": "schema: spec-driven\n",
      "openspec/specs/export/spec.md": SPEC({ Keep: "The system SHALL keep." }),
      "openspec/architecture/a.md": "---\nid: a\n---\n## What holds\n\n- Per §spec:export/keep.\n",
      "openspec/changes/c/specs/export/spec.md": "## REMOVED Requirements\n### Requirement: Keep\n",
    });
    const project = await loadProject(repo.root, { beads: false });
    const inC = project.references.relationshipsIn("c");
    expect(inC.map((r) => [r.path, r.resolved])).toEqual([["openspec/architecture/a.md", undefined]]);
    expect(project.diagnostics.find((d) => d.code === "spec-removed-by-change")?.message).toContain("in change 'c'");
  });

  it("resolves an old name from accepted architecture after an active rename is synchronized", () => {
    const snapshot = readSpecs(
      new MemorySource({
        "openspec/specs/export/spec.md": SPEC({ B: "The system SHALL b." }),
        "openspec/changes/c/specs/export/spec.md": "## RENAMED Requirements\n- FROM: `### Requirement: A`\n- TO: `### Requirement: B`\n",
      }),
    );
    expect(snapshot.diagnostics).toEqual([]);
    expect(resolveSpecRef(specView(snapshot), "export/a")).toMatchObject({ kind: "renamed", via: "change", requirement: { name: "B" } });
  });

  it("treats two changes adding the same capability with different requirements as ambiguous", () => {
    const snapshot = readSpecs(
      new MemorySource({
        "openspec/changes/c1/specs/stream/spec.md": "## ADDED Requirements\n### Requirement: Fast\nThe system SHALL be fast.\n",
        "openspec/changes/c2/specs/stream/spec.md": "## ADDED Requirements\n### Requirement: Slow\nThe system SHALL be slow.\n",
      }),
    );
    expect(resolveSpecRef(specView(snapshot), "stream")).toEqual({ kind: "ambiguous", changes: ["c1", "c2"] });
  });
});
