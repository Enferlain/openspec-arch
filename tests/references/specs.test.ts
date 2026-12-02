import { describe, expect, it } from "vitest";
import { MemorySource } from "../../src/integrations/git/file-source.js";
import { applyDeltas, parseMainSpec, readSpecs, requirementSlug } from "../../src/integrations/openspec/specs.js";
import { resolveSpecRef, specView } from "../../src/references/resolve.js";

const mainSpec = (reqs: string[]): string =>
  `# export Specification\n\n## Purpose\nExport things.\n\n## Requirements\n${reqs
    .map((name) => `### Requirement: ${name}\nThe system SHALL do ${name}.\n\n#### Scenario: It works\n- **WHEN** x\n- **THEN** y\n`)
    .join("\n")}`;

describe("requirement slugs", () => {
  it("lowercases and joins words with hyphens", () => {
    expect(requirementSlug("Optimization-owned adapter module targeting")).toBe("optimization-owned-adapter-module-targeting");
    expect(requirementSlug("  C# & Rust: interop!  ")).toBe("c-rust-interop");
  });
});

describe("main spec parsing", () => {
  it("reads requirement blocks, ignoring fenced headers and closing hash runs", () => {
    const text = `${mainSpec(["Portable export"]).replace("### Requirement: Portable export", "### Requirement: Portable export ###")}\n### Requirement: Second\nText.\n\n\`\`\`text\n### Requirement: Not real\n\`\`\`\n\n## Notes\n### Requirement: After section\n`;
    const { capability } = parseMainSpec("export", "openspec/specs/export/spec.md", text);
    expect([...capability.requirements.keys()]).toEqual(["Portable export", "Second"]);
    expect(capability.requirements.get("Second")?.block).toContain("### Requirement: Not real");
    expect(capability.requirements.get("Portable export")?.block).toContain("#### Scenario: It works");
  });

  it("reports slug collisions", () => {
    const snapshot = readSpecs(new MemorySource({ "openspec/specs/export/spec.md": mainSpec(["Fast export", "Fast  Export"]) }));
    expect(snapshot.diagnostics).toMatchObject([{ code: "spec-slug-collision", severity: "error" }]);
  });
});

const FILES = {
  "openspec/specs/export/spec.md": mainSpec(["Portable export", "Legacy export", "Batch export"]),
  "openspec/changes/archive/2026-01-01-rename/specs/export/spec.md":
    "## RENAMED Requirements\n- FROM: `### Requirement: Old portable export`\n- TO: `### Requirement: Portable export`\n",
  "openspec/changes/c1/specs/export/spec.md": `## ADDED Requirements
### Requirement: Streaming export
The system SHALL stream.

#### Scenario: Streams
- **WHEN** x
- **THEN** y

## REMOVED Requirements
### Requirement: Legacy export
**Reason**: gone

## RENAMED Requirements
- FROM: \`### Requirement: Batch export\`
- TO: \`### Requirement: Bulk export\`
`,
  "openspec/changes/c2/specs/import/spec.md": "## ADDED Requirements\n### Requirement: Import\nThe system SHALL import.\n",
};

describe("spec references", () => {
  const snapshot = readSpecs(new MemorySource(FILES));
  const accepted = specView(snapshot);
  const c1 = specView(snapshot, "c1");

  it("resolves capabilities and requirements in the main specs", () => {
    expect(resolveSpecRef(accepted, "export")).toMatchObject({ kind: "capability" });
    expect(resolveSpecRef(accepted, "export/portable-export")).toMatchObject({ kind: "requirement", proposed: false, requirement: { name: "Portable export" } });
  });

  it("follows renames recorded in archived changes", () => {
    expect(resolveSpecRef(accepted, "export/old-portable-export")).toMatchObject({ kind: "renamed", via: "archive", requirement: { name: "Portable export" } });
  });

  it("resolves a requirement added by a change only inside that change, and reports it pending outside", () => {
    expect(resolveSpecRef(c1, "export/streaming-export")).toMatchObject({ kind: "requirement", proposed: true });
    expect(resolveSpecRef(accepted, "export/streaming-export")).toMatchObject({ kind: "pending", change: "c1" });
    expect(resolveSpecRef(accepted, "import")).toMatchObject({ kind: "pending", change: "c2" });
    expect(resolveSpecRef(specView(snapshot, "c2"), "export/streaming-export")).toEqual({ kind: "unresolved" });
  });

  it("reports a requirement the change removes as removed inside that change", () => {
    expect(resolveSpecRef(c1, "export/legacy-export")).toEqual({ kind: "removed-by-change", change: "c1", name: "Legacy export" });
    expect(resolveSpecRef(accepted, "export/legacy-export")).toMatchObject({ kind: "requirement" });
  });

  it("resolves the old slug of a requirement the change renames", () => {
    expect(resolveSpecRef(c1, "export/batch-export")).toMatchObject({ kind: "renamed", via: "change", requirement: { name: "Bulk export" } });
  });

  it("reports unknown references as unresolved", () => {
    expect(resolveSpecRef(accepted, "export/nothing")).toEqual({ kind: "unresolved" });
    expect(resolveSpecRef(accepted, "nothing")).toEqual({ kind: "unresolved" });
  });
});

describe("delta application", () => {
  it("applies RENAMED, REMOVED, MODIFIED, then ADDED", () => {
    const snapshot = readSpecs(new MemorySource(FILES));
    const { specs } = applyDeltas(snapshot.main, snapshot.deltas.get("c1")!);
    expect([...specs.get("export")!.requirements.keys()]).toEqual(["Portable export", "Bulk export", "Streaming export"]);
  });

  it("reports MODIFIED of a requirement the specs do not have", () => {
    const snapshot = readSpecs(
      new MemorySource({
        "openspec/specs/export/spec.md": mainSpec(["A"]),
        "openspec/changes/c/specs/export/spec.md": "## MODIFIED Requirements\n### Requirement: Missing\nText.\n",
      }),
    );
    expect(applyDeltas(snapshot.main, snapshot.deltas.get("c")!).diagnostics).toMatchObject([{ code: "delta-conflict", severity: "error" }]);
    expect(snapshot.diagnostics).toMatchObject([{ code: "delta-conflict" }]);
  });
});
