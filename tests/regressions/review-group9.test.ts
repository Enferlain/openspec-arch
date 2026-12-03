/** Regression tests for the reviews of group 9, each from the reviewer's scenario. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { findBlocks } from "../../src/setup/blocks.js";
import { managedBlock } from "../../src/setup/init.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;
const BASE = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/p.md": doc("p", "- Single writer.") };

async function cli(args: string[], interactive = false) {
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env }, interactive, ask: async () => "y" });
  return { code, out, err };
}

describe("group 9 review: code", () => {
  it("1. init works on a file with a generated block, and status doesn't take it for the managed block", async () => {
    const agents = "# A\n\n<!-- BEGIN OPENSPEC-ARCH GENERATED: p -->\n<!-- END OPENSPEC-ARCH GENERATED -->\n";
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/arch.yaml": "instructions: [AGENTS.md]\n", "AGENTS.md": agents }));
    expect((await cli(["status"])).out).toContain("managed block: absent");
    const r = await cli(["init"]);
    expect(r.code, r.err).toBe(0);
    expect(repo.read("AGENTS.md")).toBe(`${agents}\n${managedBlock()}\n`);
    expect((await cli(["generate"])).code).toBe(0);
    expect((await cli(["init"])).out).toBe("Already installed; nothing changed.\n");
    expect((await cli(["status"])).out).toContain("managed block: AGENTS.md, CLAUDE.md");
  });

  it("2. markers with trailing spaces or a byte-order mark are read, and markers in fenced code are examples", () => {
    const spaced = "<!-- BEGIN OPENSPEC-ARCH v:1 -->  \nbody\n<!-- END OPENSPEC-ARCH -->\t\n";
    expect(findBlocks(spaced, "OPENSPEC-ARCH", " v:(\\d+)")).toMatchObject({ kind: "ok", blocks: [{ body: "body\n", line: 1 }] });
    const bom = "﻿<!-- BEGIN OPENSPEC-ARCH v:1 -->\nbody\n<!-- END OPENSPEC-ARCH -->\n";
    const scan = findBlocks(bom, "OPENSPEC-ARCH", " v:(\\d+)");
    expect(scan).toMatchObject({ kind: "ok", blocks: [{ start: 1, body: "body\n" }] });
    const fenced = "Example:\n\n```markdown\n<!-- BEGIN OPENSPEC-ARCH GENERATED: p -->\n```\n\n~~~\n<!-- END OPENSPEC-ARCH -->\n~~~\n";
    expect(findBlocks(fenced, "OPENSPEC-ARCH GENERATED", ":\\s*(.*?)")).toEqual({ kind: "ok", blocks: [] });
    expect(findBlocks(fenced, "OPENSPEC-ARCH", " v:(\\d+)")).toEqual({ kind: "ok", blocks: [] });
  });

  it("2b. init keeps a byte-order mark and a fenced example intact", async () => {
    const claude = "﻿# C\n\n```markdown\n<!-- BEGIN OPENSPEC-ARCH v:1 -->\n```\n";
    repo = createTestRepo({ ...BASE, "CLAUDE.md": claude });
    expect((await cli(["init"])).code).toBe(0);
    expect(repo.read("CLAUDE.md")).toBe(`${claude}\n${managedBlock()}\n`);
  });
});

describe("group 9 review: what agents are told", () => {
  const skill = (name: string): string => readFileSync(join("skills", name, "SKILL.md"), "utf8");

  it("1. removing a cited ID: the agent lists it and leaves ids.yaml to the maintainer, who adds it just before accepting", async () => {
    const design = skill("openspec-arch-design");
    expect(design).toContain("Don't add it\n  there yourself");
    expect(design).toContain("openspec-arch mv <old> <new>");
    // The documented maintainer flow works: the entry added just before accepting.
    repo = createTestRepo(
      await withAcceptance({
        ...BASE,
        "openspec/changes/c1/proposal.md": "# c1\n",
        "openspec/architecture/r.md": "---\nid: r\n---\n# r\n\n## What holds\n\n- R.\n\n## Old\n<!-- id: r.old -->\n\n### What holds\n\n- Old.\n",
        "src/x.py": "# §r.old\n",
        "openspec/arch.yaml": "sources: ['src/**']\n",
      }),
    );
    expect((await cli(["overlay", "r", "--change", "c1"])).code).toBe(0);
    const overlay = "openspec/changes/c1/architecture/r.md";
    repo.write({ [overlay]: repo.read(overlay).replace(/\n## Old[\s\S]*$/, "\n") });
    expect((await cli(["accept", "r", "--change", "c1", "--decision", "d"], true)).code).toBe(1);
    repo.write({ "openspec/architecture/ids.yaml": "removed:\n  r.old: {reason: folded into r}\n" });
    const accepted = await cli(["accept", "r", "--change", "c1", "--decision", "d"], true);
    expect(accepted.code, accepted.err).toBe(0);
    expect(accepted.out).toContain("Removed but still cited, as ids.yaml records");
  });

  it("2. the maintain skill says how to record different outcomes per dependency", () => {
    expect(skill("openspec-arch-maintain")).toContain("record each separately with\n`--dependency <id>`");
  });

  it("3. the schema says where overlays go, and never into openspec/architecture/", () => {
    const schema = readFileSync("schemas/arch/schema.yaml", "utf8");
    expect(schema).toContain("`openspec/changes/<this change>/architecture/` directory");
    expect(schema).toContain("Never edit `openspec/architecture/` itself");
  });

  it("4. archiving an arch change, by any route, points to the archive check", () => {
    expect(skill("openspec-arch-apply")).toMatch(/^description: Implement and archive OpenSpec changes that use the arch schema/m);
    expect(skill("openspec-arch-apply")).toContain("including OpenSpec's own archive workflow");
    expect(skill("openspec-arch")).toContain("archiving needs\n  `openspec-arch archive-check <change>` first");
  });

  it("5. the rules agree: editorial rewording is the one direct edit, and the apply skill says how to clear unaccepted text", () => {
    expect(skill("openspec-arch")).toContain("Pure rewording that keeps the meaning is the exception");
    expect(skill("openspec-arch-design")).toContain("It works only for text that\nwas accepted before");
    expect(skill("openspec-arch-apply")).toContain("move that edit into an overlay");
  });
});
