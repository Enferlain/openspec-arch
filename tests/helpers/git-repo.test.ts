import { afterEach, describe, expect, it } from "vitest";
import { createTestRepo, type TestRepo } from "./git-repo.js";

let repo: TestRepo | undefined;
afterEach(() => repo?.dispose());

describe("createTestRepo", () => {
  it("creates a repository, commits files and reads them back from HEAD", () => {
    repo = createTestRepo({ "openspec/architecture/runstate.md": "---\nid: runstate\n---\n# Run state\n" });
    expect(repo.git("show", "HEAD:openspec/architecture/runstate.md")).toContain("id: runstate");
    expect(repo.read("openspec/architecture/runstate.md")).toContain("# Run state");
  });

  it("keeps staged, unstaged and committed content distinct", () => {
    repo = createTestRepo({ "a.md": "committed\n" });
    repo.write({ "a.md": "staged\n" });
    repo.stage("a.md");
    repo.write({ "a.md": "working\n" });
    expect(repo.git("show", "HEAD:a.md")).toBe("committed");
    expect(repo.git("show", ":a.md")).toBe("staged");
    expect(repo.read("a.md")).toBe("working\n");
  });

  it("produces deterministic commit hashes", () => {
    repo = createTestRepo({ "a.md": "x\n" });
    const other = createTestRepo({ "a.md": "x\n" });
    try {
      expect(repo.git("rev-parse", "HEAD")).toBe(other.git("rev-parse", "HEAD"));
    } finally {
      other.dispose();
    }
  });
});
