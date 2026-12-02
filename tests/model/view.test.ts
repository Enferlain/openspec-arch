import { describe, expect, it } from "vitest";
import { readArchitecture } from "../../src/documents/index.js";
import { MemorySource } from "../../src/integrations/git/file-source.js";
import { loadProject } from "../../src/model/project.js";
import { buildView, ViewCache } from "../../src/model/view.js";
import { createTestRepo } from "../helpers/git-repo.js";

const RUNSTATE = `---
id: runstate
---
# Run state

## Publication
<!-- id: runstate.publication -->

### What holds

- One swap.

## Restoration
<!-- id: runstate.restoration -->

### What holds

- Identities survive.
`;
const IRO = "---\nid: iro\n---\n# IRO\n";

const snapshotOf = (files: Record<string, string>) =>
  readArchitecture(new MemorySource({ "openspec/architecture/runstate.md": RUNSTATE, "openspec/architecture/iro.md": IRO, ...files }));
const ids = (view: ReturnType<typeof buildView>): string[] => [...view.set.units.keys()].sort();

describe("overlays replace whole documents", () => {
  it("hides an ID the overlay leaves out instead of falling back to accepted text", () => {
    const snapshot = snapshotOf({
      "openspec/changes/c1/architecture/runstate.md": RUNSTATE.replace(/## Restoration[\s\S]*/, ""),
    });
    const c1 = buildView(snapshot, "c1");
    expect(ids(c1)).toEqual(["iro", "runstate", "runstate.publication"]);
    expect([...c1.removed]).toEqual(["runstate.restoration"]);
    expect(c1.set.units.get("runstate")?.path).toBe("openspec/changes/c1/architecture/runstate.md");
    expect(c1.replacements.get("runstate.md")?.accepted?.path).toBe("openspec/architecture/runstate.md");
  });

  it("resolves a section moved between two overlaid documents to its new home", () => {
    const snapshot = snapshotOf({
      "openspec/changes/c1/architecture/runstate.md": RUNSTATE.replace(/## Restoration[\s\S]*/, ""),
      "openspec/changes/c1/architecture/iro.md": `${IRO}\n## Restoration\n<!-- id: runstate.restoration -->\n\nMoved.\n`,
    });
    const c1 = buildView(snapshot, "c1");
    expect(c1.set.units.get("runstate.restoration")?.path).toBe("openspec/changes/c1/architecture/iro.md");
    expect(c1.removed.size).toBe(0);
    expect(c1.set.diagnostics.filter((d) => d.code === "duplicate-id")).toEqual([]);
  });

  it("reports a section copied into an overlay while its accepted document is not replaced", () => {
    const snapshot = snapshotOf({
      "openspec/changes/c1/architecture/iro.md": `${IRO}\n## Restoration\n<!-- id: runstate.restoration -->\n\nCopied.\n`,
    });
    const dups = buildView(snapshot, "c1").set.diagnostics.filter((d) => d.code === "duplicate-id");
    expect(dups.map((d) => d.path).sort()).toEqual(["openspec/architecture/runstate.md", "openspec/changes/c1/architecture/iro.md"]);
  });

  it("adds a new document an overlay introduces", () => {
    const c1 = buildView(snapshotOf({ "openspec/changes/c1/architecture/new.md": "---\nid: new\n---\n" }), "c1");
    expect(c1.set.units.has("new")).toBe(true);
    expect(c1.replacements.get("new.md")?.accepted).toBeUndefined();
  });
});

describe("overlay isolation", () => {
  const snapshot = snapshotOf({
    "openspec/changes/c1/architecture/runstate.md": RUNSTATE.replace("One swap.", "Two swaps (c1)."),
    "openspec/changes/c2/architecture/runstate.md": RUNSTATE.replace("One swap.", "Three swaps (c2)."),
  });
  const text = (view: ReturnType<typeof buildView>): string => {
    const unit = view.set.units.get("runstate.publication")!;
    const doc = view.set.documents.find((d) => d.path === unit.path)!;
    return doc.source.split("\n").slice(unit.governing[0]!.range.start - 1, unit.governing[0]!.range.end).join("\n");
  };

  it("shows each change only its own overlay, and accepted text without a change", () => {
    const views = new ViewCache(snapshot);
    expect(text(views.get("c1"))).toBe("- Two swaps (c1).");
    expect(text(views.get("c2"))).toBe("- Three swaps (c2).");
    expect(text(views.get())).toBe("- One swap.");
  });

  it("names the changes that propose revisions to what a view shows", () => {
    const views = new ViewCache(snapshot);
    expect(views.get().proposals.get("runstate.publication")).toEqual(["c1", "c2"]);
    expect(views.get("c1").proposals.get("runstate.publication")).toEqual(["c2"]);
    expect(views.get().proposals.has("iro")).toBe(false);
  });
});

describe("references resolve through views", () => {
  it("reports a citation of an ID a change removes, in the change's own overlay and in unchanged accepted documents", async () => {
    const repo = createTestRepo({
      "openspec/architecture/runstate.md": RUNSTATE,
      "openspec/changes/c1/architecture/runstate.md": `${RUNSTATE.replace(/## Restoration[\s\S]*/, "")}\nSee §runstate.restoration.\n`,
      "openspec/architecture/iro.md": `${IRO}\nUses §runstate.restoration.\n`,
    });
    try {
      const project = await loadProject(repo.root, { beads: false });
      const unresolved = project.references.diagnostics.filter((d) => d.code === "unresolved-reference");
      expect(unresolved.map((d) => [d.path, d.message.startsWith("in change 'c1': ")])).toEqual([
        ["openspec/changes/c1/architecture/runstate.md", false],
        ["openspec/architecture/iro.md", true],
      ]);
      // Outside the change, the accepted document's citation resolves.
      expect(project.references.relationshipsIn().find((r) => r.path === "openspec/architecture/iro.md")?.resolved).toBe("runstate.restoration");
      expect(project.references.relationshipsIn("c1").find((r) => r.path === "openspec/architecture/iro.md")?.resolved).toBeUndefined();
    } finally {
      repo.dispose();
    }
  });
});
