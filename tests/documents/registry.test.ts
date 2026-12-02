import { describe, expect, it } from "vitest";
import { parseRegistry, resolveRename } from "../../src/documents/registry.js";

const PATH = "openspec/architecture/ids.yaml";

describe("ID registry", () => {
  it("reads renamed, removed and legacy entries", () => {
    const r = parseRegistry(
      PATH,
      `renamed:
  runstate.swap: runstate.publication
removed:
  runstate.legacy-handles: {reason: "folded into runstate.owners", see: runstate.owners}
legacy:
  D19: [runstate, runstate.restoration]
  "D19/Identities across restoration": runstate.restoration
`,
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.renamed.get("runstate.swap")).toBe("runstate.publication");
    expect(r.removed.get("runstate.legacy-handles")).toEqual({ reason: "folded into runstate.owners", see: "runstate.owners" });
    expect(r.legacy.get("D19")).toEqual(["runstate", "runstate.restoration"]);
    expect(r.legacy.get("D19/Identities across restoration")).toEqual(["runstate.restoration"]);
  });

  it("treats a missing or empty file as an empty registry", () => {
    expect(parseRegistry(PATH, undefined).diagnostics).toEqual([]);
    expect(parseRegistry(PATH, "").renamed.size).toBe(0);
  });

  it("collapses rename chains", () => {
    const r = parseRegistry(PATH, "renamed:\n  a: b\n  b: c\n");
    expect(resolveRename(r, "a")).toEqual({ kind: "renamed", id: "c", chain: ["b", "c"] });
    expect(resolveRename(r, "c")).toEqual({ kind: "unchanged", id: "c" });
  });

  it("reports alias cycles once", () => {
    const r = parseRegistry(PATH, "renamed:\n  a: b\n  b: a\n");
    expect(r.diagnostics).toMatchObject([{ code: "alias-cycle", severity: "error", ids: ["a", "b"] }]);
    expect(resolveRename(r, "a")).toEqual({ kind: "cycle", cycle: ["a", "b"] });
  });

  it("reports malformed entries", () => {
    const r = parseRegistry(PATH, "renamed:\n  Bad: x\n  ok: ok\nremoved:\n  gone: {}\nlegacy:\n  D1: []\nextra: 1\n");
    expect(r.diagnostics.map((d) => d.code)).toEqual(Array(5).fill("malformed-registry"));
  });

  it("refuses an ID that is both renamed and removed", () => {
    const r = parseRegistry(PATH, "renamed:\n  a: b\nremoved:\n  a: {reason: gone}\n");
    expect(r.diagnostics.map((d) => d.message)).toEqual(["'a' is listed as both renamed and removed"]);
  });
});
