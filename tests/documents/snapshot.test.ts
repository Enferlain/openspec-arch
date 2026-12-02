import { chmodSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readArchitecture } from "../../src/documents/index.js";
import { MemorySource, WorkingTreeSource } from "../../src/integrations/git/file-source.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo | undefined;
afterEach(() => {
  if (repo !== undefined) {
    chmodSync(join(repo.root, "openspec/architecture"), 0o755);
    repo.dispose();
    repo = undefined;
  }
});

const canTestPermissions = typeof process.getuid === "function" && process.getuid() !== 0;

describe("read failures are not hidden", () => {
  it("distinguishes a missing file from an unreadable one", () => {
    const source = new MemorySource({ "a.md": "x" }, { "b.md": "EACCES: permission denied" });
    expect(source.read("a.md")).toEqual({ kind: "ok", text: "x" });
    expect(source.read("c.md")).toEqual({ kind: "missing" });
    expect(source.read("b.md")).toEqual({ kind: "error", message: "EACCES: permission denied" });
  });

  it("reports an unreadable architecture document as unchecked", () => {
    const snapshot = readArchitecture(
      new MemorySource({ "openspec/architecture/a.md": "---\nid: a\n---\n" }, { "openspec/architecture/b.md": "EACCES: permission denied" }),
    );
    expect(snapshot.accepted.units.has("a")).toBe(true);
    expect(snapshot.unread).toEqual([{ path: "openspec/architecture/b.md", message: "EACCES: permission denied" }]);
    expect(snapshot.diagnostics).toMatchObject([{ code: "unreadable", severity: "error", path: "openspec/architecture/b.md" }]);
  });

  it("treats a missing architecture directory as empty, not as a failure", () => {
    const snapshot = readArchitecture(new MemorySource({}));
    expect(snapshot.unread).toEqual([]);
    expect(snapshot.diagnostics).toEqual([]);
  });

  it.runIf(canTestPermissions)("reports unreadable files and directories in a real working tree", () => {
    repo = createTestRepo({
      "openspec/architecture/a.md": "---\nid: a\n---\n",
      "openspec/architecture/locked/b.md": "---\nid: b\n---\n",
      "openspec/architecture/secret.md": "---\nid: s\n---\n",
    });
    chmodSync(join(repo.root, "openspec/architecture/secret.md"), 0o000);
    chmodSync(join(repo.root, "openspec/architecture/locked"), 0o000);
    try {
      const snapshot = readArchitecture(new WorkingTreeSource(repo.root));
      expect([...snapshot.accepted.units.keys()]).toEqual(["a"]);
      expect(snapshot.unread.map((f) => f.path).sort()).toEqual(["openspec/architecture/locked", "openspec/architecture/secret.md"]);
    } finally {
      chmodSync(join(repo.root, "openspec/architecture/secret.md"), 0o644);
      chmodSync(join(repo.root, "openspec/architecture/locked"), 0o755);
    }
  });
});

describe("registry conflicts with declarations", () => {
  it("rejects a declared ID that ids.yaml renames or removes", () => {
    const snapshot = readArchitecture(
      new MemorySource({
        "openspec/architecture/a.md": "---\nid: old\n---\n## S\n<!-- id: old.gone -->\n",
        "openspec/architecture/ids.yaml": "renamed:\n  old: new\nremoved:\n  old.gone: {reason: merged}\n",
        "openspec/changes/c1/architecture/a.md": "---\nid: old\n---\n",
      }),
    );
    expect(snapshot.diagnostics.map((d) => [d.code, d.path])).toEqual([
      ["declared-id-renamed", "openspec/architecture/a.md"],
      ["declared-id-removed", "openspec/architecture/a.md"],
      ["declared-id-renamed", "openspec/changes/c1/architecture/a.md"],
    ]);
  });
});
