import { describe, expect, it } from "vitest";
import { parseDocument } from "../../src/documents/parse.js";
import {
  canonicalize,
  CURRENT_NORMALIZER,
  documentFingerprint,
  governingFingerprint,
  isSupportedNormalizer,
  requirementFingerprint,
} from "../../src/fingerprints/index.js";
import { parseMainSpec } from "../../src/integrations/openspec/specs.js";

const doc = (governing: string, extra = "", requires = "") =>
  parseDocument(
    "openspec/architecture/a.md",
    "a.md",
    { kind: "accepted" },
    `---\nid: a\n---\n# A\n\n## S\n<!-- id: a.s${requires === "" ? "" : ` requires: ${requires}`} -->\n\n### What holds\n\n${governing}\n\n### Design\n\n${extra}\n`,
  );
const fp = (governing: string, extra = "", requires = ""): string => governingFingerprint(doc(governing, extra, requires).sections[0]!).value;

describe("Markdown-aware fingerprints", () => {
  const base = "- A single swap installs the next generation.\n- References are *never* reused.";

  it("is a sha256 value under the current normalizer", () => {
    const f = governingFingerprint(doc(base).sections[0]!);
    expect(f.value).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(f.normalizer).toBe(CURRENT_NORMALIZER);
  });

  it("ignores rewrapping a paragraph", () => {
    expect(fp("One swap installs the next\ngeneration, atomically.")).toBe(fp("One swap installs the next generation,   atomically."));
  });

  it("ignores bullet characters, numbering style and emphasis markers", () => {
    expect(fp(base)).toBe(fp("* A single swap installs the next generation.\n* References are _never_ reused."));
    expect(fp("1. one\n2. two")).toBe(fp("5) one\n6) two"));
  });

  it("ignores table padding and alignment", () => {
    expect(fp("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(fp("|a|b|\n|:-|-:|\n|  1  |2|"));
  });

  it("changes when a word or punctuation mark changes", () => {
    expect(fp(base)).not.toBe(fp(base.replace("never", "rarely")));
    expect(fp(base)).not.toBe(fp(base.replace("generation.", "generation")));
  });

  it("changes when code block indentation changes", () => {
    expect(fp("```python\ndef f():\n    pass\n```")).not.toBe(fp("```python\ndef f():\n  pass\n```"));
  });

  it("changes when list nesting, order or kind changes", () => {
    expect(fp("- a\n  - b")).not.toBe(fp("- a\n- b"));
    expect(fp("- a\n- b")).not.toBe(fp("- b\n- a"));
    expect(fp("- a\n- b")).not.toBe(fp("1. a\n2. b"));
  });

  it("keeps the difference between emphasis and plain text", () => {
    expect(fp("References are *never* reused.")).not.toBe(fp("References are never reused."));
  });
});

describe("fingerprint scope", () => {
  it("covers only the governing slice, not explanatory text", () => {
    expect(fp("- rule", "Old explanation.")).toBe(fp("- rule", "A completely new explanation."));
  });

  it("covers the requires set, independent of order", () => {
    expect(fp("- rule", "", "b, c")).toBe(fp("- rule", "", "c, b"));
    expect(fp("- rule", "", "b")).not.toBe(fp("- rule", "", "b, c"));
  });

  it("excludes the unit's own ID", () => {
    const renamed = parseDocument("openspec/architecture/a.md", "a.md", { kind: "accepted" }, doc("- rule").source.replace("id: a.s", "id: a.other"));
    expect(governingFingerprint(renamed.sections[0]!).value).toBe(fp("- rule"));
  });

  it("gives a unit without What holds a stable fingerprint", () => {
    const plain = parseDocument("openspec/architecture/b.md", "b.md", { kind: "accepted" }, "---\nid: b\n---\nJust prose.\n");
    expect(governingFingerprint(plain.document!).value).toBe(governingFingerprint(plain.document!).value);
  });
});

describe("document fingerprints", () => {
  it("cover explanatory text too", () => {
    expect(documentFingerprint(doc("- rule", "One.")).value).not.toBe(documentFingerprint(doc("- rule", "Two.")).value);
  });

  it("ignore the document ID and an overlay's arch-base", () => {
    const text = doc("- rule").source;
    const a = parseDocument("x", "x", { kind: "accepted" }, text);
    const b = parseDocument("x", "x", { kind: "accepted" }, text.replace("id: a\n", "id: z\narch-base: sha256:123\n"));
    expect(documentFingerprint(a).value).toBe(documentFingerprint(b).value);
  });

  it("include other frontmatter, with requires order ignored", () => {
    const t = (fm: string) => parseDocument("x", "x", { kind: "accepted" }, `---\nid: a\n${fm}\n---\nBody.\n`);
    expect(documentFingerprint(t("requires: [b, c]")).value).toBe(documentFingerprint(t("requires: [c, b]")).value);
    expect(documentFingerprint(t("title: One")).value).not.toBe(documentFingerprint(t("title: Two")).value);
  });
});

describe("requirement fingerprints", () => {
  const req = (body: string) =>
    [...parseMainSpec("export", "s", `## Requirements\n### Requirement: Export\n${body}\n`).capability.requirements.values()][0]!;

  it("cover scenarios and ignore rewrapping", () => {
    const one = "The system SHALL export\nCSV.\n\n#### Scenario: Export\n- **WHEN** x\n- **THEN** y";
    expect(requirementFingerprint(req(one)).value).toBe(requirementFingerprint(req(one.replace("export\nCSV", "export CSV"))).value);
    expect(requirementFingerprint(req(one)).value).not.toBe(requirementFingerprint(req(one.replace("**THEN** y", "**THEN** z"))).value);
  });
});

describe("versioned normalization", () => {
  it("knows which normalizer versions it supports", () => {
    expect(isSupportedNormalizer(1)).toBe(true);
    expect(isSupportedNormalizer(99)).toBe(false);
    expect(() => canonicalize([], 99)).toThrow("unsupported normalizer version 99");
  });
});
