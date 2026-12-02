import { describe, expect, it } from "vitest";
import {
  ancestorsOf,
  buildDocumentSet,
  discoverArchitectureFiles,
  linesOf,
  parseDocument,
  parseIdComment,
  readArchitecture,
  unitsOf,
  type ParsedDocument,
} from "../../src/documents/index.js";
import { MemorySource, WorkingTreeSource } from "../../src/integrations/git/file-source.js";
import { createTestRepo } from "../helpers/git-repo.js";

const RUNSTATE = `---
id: runstate
title: Run state
requires:
  - principles
---

# Run state

## What holds

- Ownership follows §iro.owner-seam.
- References are minted exclusively by their owner and are never reused.

## Publication
<!-- id: runstate.publication requires: principles.single-writer -->

### What holds

- A single swap installs the next generation.

### Design

Detailed mechanisms and explanation.

## Restoration
<!-- id: runstate.restoration -->

### What holds

- Identity guarantees established by §runstate.publication apply where relevant.

### Design

Detailed mechanisms.
`;

const parse = (text: string, relPath = "runstate.md"): ParsedDocument =>
  parseDocument(`openspec/architecture/${relPath}`, relPath, { kind: "accepted" }, text);
const codes = (doc: { diagnostics: { code: string }[] }): string[] => doc.diagnostics.map((d) => d.code);

describe("architecture location", () => {
  it("lists only Markdown under the architecture tree and active change overlays", () => {
    const files = discoverArchitectureFiles(
      new MemorySource({
        "docs/runstate.md": "---\nid: runstate\n---\n",
        "openspec/architecture/runstate.md": "x",
        "openspec/architecture/ids.yaml": "x",
        "openspec/changes/c1/architecture/runstate.md": "x",
        "openspec/changes/c1/design.md": "x",
        "openspec/changes/archive/2026-01-01-old/architecture/runstate.md": "x",
      }),
    );
    expect(files).toEqual({
      files: [
        { path: "openspec/architecture/runstate.md", relPath: "runstate.md", location: { kind: "accepted" } },
        { path: "openspec/changes/c1/architecture/runstate.md", relPath: "runstate.md", location: { kind: "overlay", change: "c1" } },
      ],
      failures: [],
      skipped: [],
    });
  });

  it("records an overlay as belonging to its change", () => {
    const snapshot = readArchitecture(new MemorySource({ "openspec/changes/c1/architecture/runstate.md": "---\nid: runstate\n---\n# Run state\n" }));
    expect(snapshot.accepted.units.size).toBe(0);
    expect(snapshot.overlays.get("c1")?.units.get("runstate")?.path).toBe("openspec/changes/c1/architecture/runstate.md");
  });

  it("reads a real working tree", () => {
    const repo = createTestRepo({ "openspec/architecture/runstate.md": RUNSTATE });
    try {
      const snapshot = readArchitecture(new WorkingTreeSource(repo.root));
      expect([...snapshot.accepted.units.keys()]).toEqual(["runstate", "runstate.publication", "runstate.restoration"]);
    } finally {
      repo.dispose();
    }
  });
});

describe("document identity", () => {
  it("reads id, title and requires from frontmatter", () => {
    const doc = parse(RUNSTATE);
    expect(doc.document?.id).toBe("runstate");
    expect(doc.title).toBe("Run state");
    expect(doc.document?.requires).toEqual(["principles"]);
    expect(doc.diagnostics).toEqual([]);
  });

  it("reports a missing document ID", () => {
    const doc = parse("# Run state\n");
    expect(doc.document).toBeUndefined();
    expect(doc.diagnostics).toMatchObject([{ code: "missing-document-id", severity: "error", path: "openspec/architecture/runstate.md" }]);
  });

  it("warns that status is ignored", () => {
    expect(parse("---\nid: runstate\nstatus: accepted\n---\n").diagnostics).toMatchObject([{ code: "status-ignored", severity: "warning" }]);
  });

  it("reports malformed frontmatter", () => {
    expect(codes(parse("---\nid: [unclosed\n---\n"))).toContain("malformed-frontmatter");
  });
});

describe("section identity", () => {
  it("reads a section ID and its requires from the comment after the heading", () => {
    const publication = parse(RUNSTATE).sections.find((s) => s.id === "runstate.publication");
    expect(publication).toMatchObject({ kind: "section", requires: ["principles.single-writer"], heading: { text: "Publication", depth: 2 } });
  });

  it("gives a heading without an ID comment no ID", () => {
    const doc = parse("---\nid: a\n---\n## Plain\n\nText.\n\n## Other\n<!-- just a note -->\n");
    expect(doc.sections).toEqual([]);
    expect(doc.diagnostics).toEqual([]);
  });

  it("only accepts the comment directly after the heading", () => {
    const doc = parse("---\nid: a\n---\n## Late\n\nText first.\n\n<!-- id: a.late -->\n");
    expect(doc.sections).toEqual([]);
  });

  it("reports malformed ID comments", () => {
    expect(codes(parse("---\nid: a\n---\n## S\n<!-- id: a.s requires: -->\n"))).toEqual(["malformed-id-comment"]);
    expect(parseIdComment("<!-- id: a.s requires: b, c.d -->")).toEqual({ kind: "ok", comment: { id: "a.s", requires: ["b", "c.d"] } });
  });
});

describe("ID syntax", () => {
  it("rejects invalid document and section IDs", () => {
    expect(parse("---\nid: RunState\n---\n").diagnostics).toMatchObject([{ code: "invalid-id", severity: "error" }]);
    expect(codes(parse("---\nid: a\n---\n## S\n<!-- id: a..s -->\n"))).toEqual(["invalid-id"]);
    expect(codes(parse("---\nid: a\nrequires: [Bad]\n---\n"))).toEqual(["invalid-requires"]);
  });
});

describe("IDs are independent of location", () => {
  it("keeps an ID when a section is promoted to its own document", () => {
    const before = buildDocumentSet([parse(RUNSTATE)]);
    const promoted = buildDocumentSet([
      parse(RUNSTATE.replace(/## Publication[\s\S]*?(?=## Restoration)/, ""), "runstate/index.md"),
      parse("---\nid: runstate.publication\n---\n# Publication\n\n## What holds\n\n- A single swap installs the next generation.\n", "runstate/publication.md"),
    ]);
    expect(before.units.has("runstate.publication")).toBe(true);
    expect(promoted.units.get("runstate.publication")?.kind).toBe("document");
    expect(promoted.parents.get("runstate.publication")).toBe("runstate");
    expect(promoted.diagnostics).toEqual([]);
  });

  it("keeps an ID when its heading is renamed", () => {
    const set = buildDocumentSet([parse(RUNSTATE.replace("## Restoration", "## Identities across restoration"))]);
    expect(set.units.get("runstate.restoration")?.heading?.text).toBe("Identities across restoration");
    expect(set.diagnostics).toEqual([]);
  });
});

describe("duplicate IDs", () => {
  it("reports every declaration of a duplicated ID", () => {
    const set = buildDocumentSet([parse("---\nid: runstate\n---\n", "a.md"), parse("---\nid: runstate\n---\n", "b.md")]);
    const dups = set.diagnostics.filter((d) => d.code === "duplicate-id");
    expect(dups.map((d) => d.path)).toEqual(["openspec/architecture/a.md", "openspec/architecture/b.md"]);
    expect(dups[0]?.message).toContain("openspec/architecture/a.md");
    expect(dups[0]?.message).toContain("openspec/architecture/b.md");
  });

  it("checks accepted architecture and each change separately", () => {
    const snapshot = readArchitecture(
      new MemorySource({
        "openspec/architecture/runstate.md": "---\nid: runstate\n---\n",
        "openspec/changes/c1/architecture/runstate.md": "---\nid: runstate\n---\n",
      }),
    );
    expect(snapshot.accepted.diagnostics).toEqual([]);
    expect(snapshot.overlays.get("c1")?.diagnostics).toEqual([]);
  });
});

describe("parentage follows containment", () => {
  it("makes the containing document the parent and warns about a mismatched prefix", () => {
    const iro = parse("---\nid: iro\n---\n# IRO\n\n## Publication\n<!-- id: runstate.publication -->\n\nText.\n", "iro.md");
    const set = buildDocumentSet([iro]);
    expect(set.parents.get("runstate.publication")).toBe("iro");
    expect(set.diagnostics).toMatchObject([{ code: "id-prefix-mismatch", severity: "warning", ids: ["runstate.publication"] }]);
    expect(set.diagnostics[0]?.message).toContain("'iro.publication'");
  });

  it("nests sections by heading level and links documents to area index documents", () => {
    const set = buildDocumentSet([
      parse("---\nid: architecture\n---\n# Architecture\n", "index.md"),
      parse(RUNSTATE, "runstate/index.md"),
      parse("---\nid: runstate.ownership\n---\n# Ownership\n\n## Owners\n<!-- id: runstate.ownership.owners -->\n\n### Kinds\n<!-- id: runstate.ownership.owners.kinds -->\n", "runstate/ownership.md"),
    ]);
    expect(ancestorsOf(set, "runstate.ownership.owners.kinds")).toEqual(["runstate.ownership.owners", "runstate.ownership", "runstate", "architecture"]);
    expect(set.parents.get("runstate.restoration")).toBe("runstate");
    expect(set.diagnostics).toEqual([]);
  });
});

describe("governing parts", () => {
  it("takes a section's What holds up to the next heading of the same level", () => {
    const doc = parse(RUNSTATE);
    const publication = doc.sections.find((s) => s.id === "runstate.publication")!;
    expect(publication.governing).toHaveLength(1);
    expect(linesOf(doc, publication.governing[0]!.range)).toBe("- A single swap installs the next generation.");
  });

  it("takes the document's What holds at document level", () => {
    const doc = parse(RUNSTATE);
    const text = linesOf(doc, doc.document!.governing[0]!.range);
    expect(text).toContain("Ownership follows §iro.owner-seam.");
    expect(text).not.toContain("swap");
  });

  it("includes deeper headings inside a What holds", () => {
    const doc = parse("---\nid: a\n---\n## What holds\n\n- one\n\n### Detail of the rule\n\n- two\n\n## Design\n\nprose\n");
    expect(linesOf(doc, doc.document!.governing[0]!.range)).toBe("- one\n\n### Detail of the rule\n\n- two");
  });

  it("gives a What holds inside an unidentified section to the nearest identified unit", () => {
    const doc = parse("---\nid: a\n---\n## Background\n\n### What holds\n\n- rule\n");
    expect(doc.document!.governing).toHaveLength(1);
  });

  it("rejects an ID-bearing section inside a What holds", () => {
    const doc = parse("---\nid: a\n---\n## What holds\n\n- rule\n\n### Nested\n<!-- id: a.nested -->\n\n- more\n");
    expect(doc.diagnostics).toMatchObject([{ code: "id-section-in-governing", severity: "error", ids: ["a", "a.nested"] }]);
  });

  it("warns about empty or repeated What holds", () => {
    expect(codes(parse("---\nid: a\n---\n## What holds\n\n## Design\n"))).toEqual(["empty-governing"]);
    expect(codes(parse("---\nid: a\n---\n## What holds\n\n- x\n\n## What holds\n\n- y\n"))).toEqual(["multiple-governing"]);
  });

  it("lists every unit of a document", () => {
    expect(unitsOf(parse(RUNSTATE)).map((u) => u.id)).toEqual(["runstate", "runstate.publication", "runstate.restoration"]);
  });
});
