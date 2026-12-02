import { describe, expect, it } from "vitest";
import { parseDocument, parseMarkdown } from "../../src/documents/parse.js";
import { citationsInMarkdown, citationsInText } from "../../src/references/citations.js";
import { documentRelationships, requiresDiagnostics } from "../../src/references/relationships.js";

const ids = (text: string): string[] => citationsInMarkdown(parseMarkdown(text)).map((c) => c.raw);

describe("citation syntax", () => {
  it("ends a citation at the first character outside the ID syntax", () => {
    expect(citationsInText("Ownership follows §iro.owner-seam.")).toEqual([{ target: { kind: "id", id: "iro.owner-seam" }, raw: "§iro.owner-seam", line: 1 }]);
    expect(citationsInText("(§runstate.restoration), see §a.b.C")).toMatchObject([{ raw: "§runstate.restoration" }, { raw: "§a.b" }]);
  });

  it("reads spec references", () => {
    expect(citationsInText("per §spec:adapter-module-targeting/optimization-owned-adapter-module-targeting.")).toMatchObject([
      { target: { kind: "spec", ref: "adapter-module-targeting/optimization-owned-adapter-module-targeting" } },
    ]);
    expect(citationsInText("§spec:identity/user-auth")).toMatchObject([{ target: { kind: "spec", ref: "identity/user-auth" } }]);
  });

  it("ignores a section sign not followed by an ID, and escaped citations", () => {
    expect(citationsInText("§ 12, §Upper, \\§runstate")).toEqual([]);
  });

  it("reports the line of each citation", () => {
    expect(citationsInText("a\nb §x\n\nc §y", 10).map((c) => c.line)).toEqual([11, 13]);
  });
});

describe("ignored citations in Markdown", () => {
  it("skips fenced code, inline code, HTML comments and escapes", () => {
    const text = "Real §a.\n\n```\n§in-fence\n```\n\nInline `§in-code` and \\§escaped.\n\n<!-- §in-comment -->\n\n[link §in-link-text](x.md)\n";
    expect(ids(text)).toEqual(["§a", "§in-link-text"]);
  });

  it("reports source lines inside nested structures", () => {
    const found = citationsInMarkdown(parseMarkdown("# T\n\n- one\n- two §b\n\n> quote\n> §c\n"));
    expect(found.map((c) => [c.raw, c.line])).toEqual([["§b", 4], ["§c", 7]]);
  });
});

const DOC = `---
id: runstate
requires: [principles]
---

# Run state

## What holds

- Ownership follows §iro.owner-seam. See [IRO](../iro.md).

## Restoration
<!-- id: runstate.restoration requires: runstate.publication -->

### What holds

- Guarantees of §runstate.publication apply.

### Design

Uses §iro.runs for bookkeeping.
`;

const parse = (text: string) => parseDocument("openspec/architecture/runstate.md", "runstate.md", { kind: "accepted" }, text);

describe("relationship kind follows location", () => {
  it("classifies citations by where they sit", () => {
    const rels = documentRelationships(parse(DOC)).map((r) => [r.kind, r.source.kind === "unit" ? r.source.id : "", r.target.kind === "id" ? r.target.id : "", r.line]);
    expect(rels).toEqual([
      ["requires", "runstate", "principles", 1],
      ["governing", "runstate", "iro.owner-seam", 10],
      ["requires", "runstate.restoration", "runstate.publication", 12],
      ["governing", "runstate.restoration", "runstate.publication", 17],
      ["supporting", "runstate.restoration", "iro.runs", 21],
    ]);
  });

  it("does not turn a Markdown link inside What holds into a dependency", () => {
    const targets = documentRelationships(parse(DOC)).map((r) => (r.target.kind === "id" ? r.target.id : r.target.ref));
    expect(targets).not.toContain("../iro.md");
  });

  it("marks overlay relationships with their change", () => {
    const doc = parseDocument("openspec/changes/c1/architecture/runstate.md", "runstate.md", { kind: "overlay", change: "c1" }, DOC);
    expect(documentRelationships(doc)[0]?.source).toEqual({ kind: "unit", id: "runstate", change: "c1" });
  });
});

describe("redundant and uncited requires", () => {
  it("warns about redundant requires and notes uncited ones", () => {
    const doc = parse(DOC);
    const diags = requiresDiagnostics(doc, documentRelationships(doc));
    expect(diags.map((d) => [d.code, d.severity, d.ids])).toEqual([
      ["uncited-requires", "advisory", ["runstate", "principles"]],
      ["redundant-requires", "warning", ["runstate.restoration", "runstate.publication"]],
    ]);
  });

  it("does not flag a requires entry the unit cites in explanatory text", () => {
    const doc = parse("---\nid: a\nrequires: [b]\n---\n## Design\n\nBuilt on §b.\n");
    expect(requiresDiagnostics(doc, documentRelationships(doc))).toEqual([]);
  });
});
