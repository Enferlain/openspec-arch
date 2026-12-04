/** The code-scan cache (task 13.3 latency work): stat-keyed, never trusted for recent edits, tied to the version. */
import { readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadProject } from "../../src/model/project.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const BASE = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/arch.yaml": "sources: ['src/**']\n", "src/a.py": "# §one\n" };
const cited = async () => (await loadProject(repo.root, { beads: false })).code.relationships.map((r) => `${r.path}:${r.line} ${r.target.kind === "id" ? r.target.id : r.target.ref}`);
/** Make a file look old, so its cache entry is trusted. */
const age = (path: string) => utimesSync(join(repo.root, path), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
const cacheFile = () => join(repo.root, ".git/openspec-arch/cache/code-scan.json");

describe("code-scan cache", () => {
  it("serves unchanged files from the cache, and picks up an edit", async () => {
    repo = createTestRepo(BASE);
    age("src/a.py");
    expect(await cited()).toEqual(["src/a.py:1 one"]);
    expect(JSON.parse(readFileSync(cacheFile(), "utf8")).entries["src/a.py"].citations).toHaveLength(1);
    // Edited (and aged, so its new stamp is trusted too): the new citation, not the cached one.
    writeFileSync(join(repo.root, "src/a.py"), "# §two\n\n# §three\n");
    age("src/a.py");
    expect(await cited()).toEqual(["src/a.py:1 two", "src/a.py:3 three"]);
  });

  it("never stores an entry for a file modified in the last two seconds", async () => {
    repo = createTestRepo(BASE);
    writeFileSync(join(repo.root, "src/a.py"), "# §fresh\n");
    expect(await cited()).toEqual(["src/a.py:1 fresh"]);
    let entries: Record<string, unknown> = {};
    try {
      entries = JSON.parse(readFileSync(cacheFile(), "utf8")).entries;
    } catch {
      // no cache written at all: fine
    }
    expect(entries["src/a.py"]).toBeUndefined();
  });

  it("a cache written by another version, or a hand-edited stale entry with the old stamp, is not trusted across versions", async () => {
    repo = createTestRepo(BASE);
    age("src/a.py");
    await cited();
    const data = JSON.parse(readFileSync(cacheFile(), "utf8"));
    data.version = "0.0.0-other";
    data.entries["src/a.py"].citations = [{ target: { kind: "id", id: "bogus" }, line: 1 }];
    writeFileSync(cacheFile(), JSON.stringify(data));
    expect(await cited()).toEqual(["src/a.py:1 one"]);
  });

  it("forgets files no longer scanned", async () => {
    repo = createTestRepo({ ...BASE, "src/b.py": "# §b\n" });
    age("src/a.py");
    age("src/b.py");
    await cited();
    repo.remove("src/b.py");
    await cited();
    expect(Object.keys(JSON.parse(readFileSync(cacheFile(), "utf8")).entries)).toEqual(["src/a.py"]);
  });
});
