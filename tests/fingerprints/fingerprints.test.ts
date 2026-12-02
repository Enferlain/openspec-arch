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
const fp = (governing: string, extra = "", requires = ""): string => {
  const d = doc(governing, extra, requires);
  return governingFingerprint(d, d.sections[0]!).value;
};

describe("Markdown-aware fingerprints", () => {
  const base = "- A single swap installs the next generation.\n- References are *never* reused.";

  it("is a sha256 value under the current normalizer", () => {
    const d = doc(base);
    const f = governingFingerprint(d, d.sections[0]!);
    expect(f.value).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(f.normalizer).toBe(CURRENT_NORMALIZER);
  });

  it("ignores rewrapping a paragraph", () => {
    expect(fp("One swap installs the next\ngeneration, atomically.")).toBe(fp("One swap installs the next generation,   atomically."));
  });

  it("ignores bullet characters, numbering style and emphasis markers", () => {
    expect(fp(base)).toBe(fp("* A single swap installs the next generation.\n* References are _never_ reused."));
    expect(fp("1. one\n2. two")).toBe(fp("1) one\n2) two"));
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

describe("review findings 2026-12-02: literal text never collides with markup", () => {
  it("keeps whitespace inside code spans and URLs", () => {
    expect(fp("Use `a  b`.")).not.toBe(fp("Use `a b`."));
    expect(fp("See [x](<a  b>).")).not.toBe(fp("See [x](<a b>)."));
  });

  it("keeps link and image titles", () => {
    expect(fp('[x](http://a "t")')).not.toBe(fp("[x](http://a)"));
    expect(fp('![x](u "t")')).not.toBe(fp("![x](u)"));
  });

  it("tells escaped characters from emphasis, strike and links", () => {
    expect(fp("*a*")).not.toBe(fp("\\*a\\*"));
    expect(fp("**a**")).not.toBe(fp("\\*\\*a\\*\\*"));
    expect(fp("a*b*c")).not.toBe(fp("a\\*b\\*c"));
    expect(fp("~~a~~")).not.toBe(fp("\\~\\~a\\~\\~"));
    expect(fp("[a](b)")).not.toBe(fp("[a]\\(b)"));
  });

  it("follows a reference link to its definition outside the slice", () => {
    const withDef = (url: string) => {
      const d = doc("- See [the spec][r].", `[r]: ${url}`);
      return governingFingerprint(d, d.sections[0]!).value;
    };
    expect(withDef("https://one")).not.toBe(withDef("https://two"));
  });

  it("keeps a hard break distinct from a soft wrap", () => {
    expect(fp("a\\\nb")).not.toBe(fp("a\nb"));
  });

  it("keeps an ordered list's start number but not its delimiter", () => {
    expect(fp("3. a")).not.toBe(fp("1. a"));
    expect(fp("3. a")).toBe(fp("3) a"));
  });

  it("treats NFC and NFD spellings of the same text as equal", () => {
    expect(fp("caf\u00e9")).toBe(fp("cafe\u0301"));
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
    expect(governingFingerprint(renamed, renamed.sections[0]!).value).toBe(fp("- rule"));
  });

  it("gives a unit without What holds a stable fingerprint", () => {
    const plain = parseDocument("openspec/architecture/b.md", "b.md", { kind: "accepted" }, "---\nid: b\n---\nJust prose.\n");
    expect(governingFingerprint(plain, plain.document!).value).toBe(governingFingerprint(plain, plain.document!).value);
  });
});

describe("document fingerprints", () => {
  it("cover explanatory text too", () => {
    expect(documentFingerprint(doc("- rule", "One.")).value).not.toBe(documentFingerprint(doc("- rule", "Two.")).value);
  });

  it("ignore an overlay's arch-base but include the document ID", () => {
    const text = doc("- rule").source;
    const a = parseDocument("x", "x", { kind: "accepted" }, text);
    const based = parseDocument("x", "x", { kind: "accepted" }, text.replace("id: a\n", "id: a\narch-base: sha256:123\n"));
    const renamed = parseDocument("x", "x", { kind: "accepted" }, text.replace("id: a\n", "id: z\n"));
    expect(documentFingerprint(based).value).toBe(documentFingerprint(a).value);
    expect(documentFingerprint(renamed).value).not.toBe(documentFingerprint(a).value);
  });

  it("ignore the key order of nested frontmatter mappings, and keep NaN and dates distinct from null", () => {
    const t = (fm: string) => documentFingerprint(parseDocument("x", "x", { kind: "accepted" }, `---\nid: a\n${fm}\n---\nBody.\n`)).value;
    expect(t("meta: {x: 1, y: 2}")).toBe(t("meta: {y: 2, x: 1}"));
    expect(t("a: .nan")).not.toBe(t("a: null"));
    expect(t("requires: b")).toBe(t("requires: [b]"));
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
