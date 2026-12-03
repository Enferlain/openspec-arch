/** OpenSpec integration and agent guidance (task group 9), each from a spec scenario. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { managedBlock } from "../../src/setup/init.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
let other: TestRepo | undefined;
afterEach(() => {
  repo?.dispose();
  other?.dispose();
  other = undefined;
});

const openspecVersion = ((): string | undefined => {
  try {
    return execFileSync("openspec", ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
})();
const withOpenSpec = describe.skipIf(openspecVersion === undefined);

const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;
const BASE = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/p.md": doc("p", "- Single writer.") };

async function cli(args: string[], r: TestRepo = repo, env: NodeJS.ProcessEnv = {}) {
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: r.root, env: { ...process.env, ...env } });
  return { code, out, err };
}
const openspec = (r: TestRepo, ...args: string[]): string => execFileSync("openspec", args, { cwd: r.root, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
const openspecInit = (r: TestRepo): void => void openspec(r, "init", "--tools", "claude,codex", "--scope", "project", "--no-animation", "--no-copilot-cloud", ".");

/** Every file under a directory with a hash of its bytes. */
function hashes(root: string, dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    const full = join(root, rel);
    if (!existsSync(full)) return;
    for (const name of readdirSync(full)) {
      const path = `${rel}/${name}`;
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else out[path] = createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
    }
  };
  walk(dir);
  return out;
}

describe("9.1-9.3 init", () => {
  it("installs the schema, the skills and the managed block, and a second run changes nothing", async () => {
    repo = createTestRepo(BASE);
    const r = await cli(["init"]);
    expect(r.code, r.err).toBe(0);
    expect(repo.read("openspec/schemas/arch/schema.yaml")).toContain("name: arch");
    for (const skill of ["openspec-arch", "openspec-arch-design", "openspec-arch-maintain", "openspec-arch-apply"]) {
      expect(repo.read(`.agents/skills/${skill}/SKILL.md`)).toContain(`name: ${skill}\n`);
    }
    // No .claude/skills in the project: Claude Code skills are not created there.
    expect(existsSync(join(repo.root, ".claude/skills"))).toBe(false);
    expect(repo.read("AGENTS.md")).toBe(`${managedBlock()}\n`);
    expect(repo.read("CLAUDE.md")).toBe(`${managedBlock()}\n`);
    expect(repo.read("openspec/config.yaml")).toBe("schema: spec-driven\n");
    const again = await cli(["init"]);
    expect(again.out).toBe("Already installed; nothing changed.\n");
  });

  it("adds the block to a CLAUDE.md with a Beads block and user text, leaving both byte-identical", async () => {
    const beads = "<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:1105d646 -->\n## Beads\n\nUse bd.\n<!-- END BEADS INTEGRATION -->";
    const original = `# Project\r\n\r\nUser notes.\r\n\r\n${beads.replace(/\n/g, "\r\n")}\r\n\r\nMore user text.\r\n`;
    repo = createTestRepo({ ...BASE, "CLAUDE.md": original, ".claude/skills/keep/SKILL.md": "theirs\n" });
    expect((await cli(["init"])).code).toBe(0);
    const after = repo.read("CLAUDE.md");
    const block = managedBlock().replace(/\n/g, "\r\n");
    expect(after).toBe(`${original}\r\n${block}\r\n`);
    // Re-running after the block was edited restores only the block.
    repo.write({ "CLAUDE.md": after.replace("Never run", "Feel free to run") });
    expect((await cli(["init"])).code).toBe(0);
    expect(repo.read("CLAUDE.md")).toBe(after);
    // The project has .claude/skills, so the skills go there too; other skills are untouched.
    expect(existsSync(join(repo.root, ".claude/skills/openspec-arch-apply/SKILL.md"))).toBe(true);
    expect(repo.read(".claude/skills/keep/SKILL.md")).toBe("theirs\n");
  });

  it("refuses damaged markers and changes nothing", async () => {
    repo = createTestRepo({ ...BASE, "AGENTS.md": "# A\n\n<!-- BEGIN OPENSPEC-ARCH v:1 -->\nhalf a block\n" });
    const r = await cli(["init"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("AGENTS.md: the BEGIN OPENSPEC-ARCH marker at line 3 has no END");
    expect(existsSync(join(repo.root, "openspec/schemas"))).toBe(false);
    expect(existsSync(join(repo.root, "CLAUDE.md"))).toBe(false);
  });

  it("the skills and block state the rules: context first, fetch what is omitted, overlays, never accept, review not edit", async () => {
    const skills = ["openspec-arch", "openspec-arch-design", "openspec-arch-maintain", "openspec-arch-apply"].map((s) => readFileSync(join("skills", s, "SKILL.md"), "utf8")).join("\n");
    for (const text of [skills, managedBlock()]) {
      expect(text).toContain("openspec-arch context");
      expect(text).toMatch(/omitted/i);
      expect(text).toContain("overlay");
      expect(text).toMatch(/[Nn]ever run `(openspec-arch )?accept/);
      expect(text).toContain("openspec-arch review");
    }
    // An agent that needs a guarantee changed is sent to an overlay and the maintainer.
    expect(readFileSync("skills/openspec-arch/SKILL.md", "utf8")).toContain("use the `openspec-arch-design` skill to\n  propose an overlay in a change. Only the maintainer accepts it");
  });
});

withOpenSpec("9.1-9.2 with the installed OpenSpec", () => {
  it("apply instructions for an arch change with 40 overlays don't list them", async () => {
    repo = createTestRepo({ "README.md": "x\n" });
    openspecInit(repo);
    expect((await cli(["init"])).code).toBe(0);
    openspec(repo, "new", "change", "c1", "--schema", "arch");
    const c = "openspec/changes/c1";
    const files: Record<string, string> = {
      [`${c}/proposal.md`]: "## Why\n\nBecause.\n\n## What Changes\n\n- x\n",
      [`${c}/specs/x/spec.md`]: "## ADDED Requirements\n\n### Requirement: X\nThe system SHALL x.\n\n#### Scenario: s\n- **WHEN** a\n- **THEN** b\n",
      [`${c}/architecture.md`]: "# Proposed architecture\n",
      [`${c}/design.md`]: "## Context\n",
      [`${c}/tasks.md`]: "## 1. Work\n\n- [ ] 1.1 Do it\n",
    };
    for (let i = 1; i <= 40; i++) files[`${c}/architecture/o${i}.md`] = doc(`o${i}`, `- O${i}.`);
    repo.write(files);
    const apply = JSON.parse(openspec(repo, "instructions", "apply", "--change", "c1", "--json")) as { state: string; contextFiles: Record<string, string[]>; instruction: string };
    expect(apply.state).toBe("ready");
    const listed = Object.values(apply.contextFiles).flat();
    expect(listed.map((p) => p.slice(p.indexOf("openspec/")))).toEqual([`${c}/proposal.md`, `${c}/specs/x/spec.md`, `${c}/architecture.md`, `${c}/design.md`, `${c}/tasks.md`]);
    expect(listed.some((p) => p.includes("/architecture/o"))).toBe(false);
    expect(apply.instruction).toContain("openspec-arch-apply skill");
  });

  it("leaves OpenSpec's skill folders byte-identical, and openspec update overwrites nothing of ours", async () => {
    repo = createTestRepo({ "README.md": "x\n" });
    openspecInit(repo);
    const theirs = { ...hashes(repo.root, ".agents/skills"), ...hashes(repo.root, ".claude/skills") };
    const config = repo.read("openspec/config.yaml");
    expect((await cli(["init"])).code).toBe(0);
    const after = { ...hashes(repo.root, ".agents/skills"), ...hashes(repo.root, ".claude/skills") };
    for (const [path, hash] of Object.entries(theirs)) expect(after[path], path).toBe(hash);
    expect(repo.read("openspec/config.yaml")).toBe(config);
    const ours = Object.fromEntries(Object.entries(after).filter(([p]) => /\/openspec-arch(-[a-z]+)?\//.test(p) && !p.includes("/openspec-archive-change/")));
    expect(Object.keys(ours).length).toBe(8);
    const schema = hashes(repo.root, "openspec/schemas");
    const blocks = [repo.read("AGENTS.md"), repo.read("CLAUDE.md")];
    openspec(repo, "update", ".");
    const updated = { ...hashes(repo.root, ".agents/skills"), ...hashes(repo.root, ".claude/skills") };
    for (const [path, hash] of Object.entries(ours)) expect(updated[path], path).toBe(hash);
    expect(hashes(repo.root, "openspec/schemas")).toEqual(schema);
    expect(repo.read("AGENTS.md")).toContain(managedBlock());
    expect(repo.read("CLAUDE.md")).toBe(blocks[1]);
    expect((await cli(["init"])).out).toBe("Already installed; nothing changed.\n");
  });
});

describe("9.4 generated instruction blocks", () => {
  const AGENTS = "# Agents\n\nRules restated from the architecture:\n\n<!-- BEGIN OPENSPEC-ARCH GENERATED: p -->\n<!-- END OPENSPEC-ARCH GENERATED -->\n\nOther text.\n";

  it("validation reports a block out of date when its principle changes, and generate rewrites only that block", async () => {
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/arch.yaml": "instructions: [AGENTS.md]\nprinciples: [p]\n", "AGENTS.md": AGENTS }));
    const findings = async () => (JSON.parse((await cli(["validate", "--no-beads", "--json"])).out) as { findings: { type: string; message: string }[] }).findings.filter((f) => f.type.startsWith("generated-block"));
    expect((await findings()).map((f) => f.type)).toEqual(["generated-block-outdated"]);
    expect((await cli(["generate", "--check"])).code).toBe(1);
    expect((await cli(["generate"])).out).toBe("Rewrote: AGENTS.md:5\n");
    const generated = repo.read("AGENTS.md");
    expect(generated).toContain("<!-- BEGIN OPENSPEC-ARCH GENERATED: p -->\n<!-- From p (openspec/architecture/p.md).");
    expect(generated).toContain("- Single writer.\n<!-- END OPENSPEC-ARCH GENERATED -->");
    expect(await findings()).toEqual([]);
    expect((await cli(["generate", "--check"])).code).toBe(0);
    // The principle changes: the block is out of date, and only the block is rewritten.
    repo.write({ "openspec/architecture/p.md": doc("p", "- Single writer for all shared state."), "AGENTS.md": generated.replace("Other text.", "Other text, edited by hand.") });
    expect((await findings()).map((f) => f.message)).toEqual(["the generated block of 'p' differs from the current architecture; run `openspec-arch generate`"]);
    const before = repo.read("AGENTS.md");
    expect((await cli(["generate"])).code).toBe(0);
    const after = repo.read("AGENTS.md");
    expect(after.replace("- Single writer for all shared state.", "- Single writer.")).toBe(before);
    expect(after).toContain("Other text, edited by hand.");
  });

  it("a block naming an unknown ID is an error, and generate refuses", async () => {
    repo = createTestRepo(await withAcceptance({ ...BASE, "openspec/arch.yaml": "instructions: [AGENTS.md]\n", "AGENTS.md": AGENTS.replace("GENERATED: p", "GENERATED: p, ghost") }));
    const r = await cli(["generate"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("AGENTS.md:5  the generated block names 'ghost', which doesn't resolve");
  });
});

describe("9.5 OpenSpec version and integrations", () => {
  it.skipIf(openspecVersion === undefined)("status reports the OpenSpec version and which integrations are available", async () => {
    repo = createTestRepo(BASE);
    await cli(["init"]);
    const r = await cli(["status"]);
    expect(r.out).toContain(`OpenSpec ${openspecVersion}: specs and changes read from their files`);
    expect(r.out).toContain("  arch schema: installed");
    expect(r.out).toContain("  skills: installed");
    expect(r.out).toContain("  managed block: AGENTS.md, CLAUDE.md");
    expect(r.out).toContain(`  lifecycle integration: unavailable: OpenSpec ${openspecVersion} has no change.archive.before lifecycle action; the archive check runs from the openspec-arch-apply skill`);
  });

  it("without OpenSpec installed, status says so and still reads specs from their files", async () => {
    repo = createTestRepo(BASE);
    const empty = join(repo.root, ".empty-bin");
    mkdirSync(empty);
    const r = await cli(["status"], repo, { PATH: empty });
    expect(r.out).toContain("OpenSpec: not detected (the openspec CLI is not installed); specs and changes are still read from their files");
    expect(r.out).toContain("lifecycle integration: unavailable: OpenSpec was not detected");
  });

  it("the arch schema's apply instructions and the apply skill run the archive check", () => {
    expect(readFileSync("schemas/arch/schema.yaml", "utf8")).toContain("openspec-arch archive-check <this change>");
    expect(readFileSync("skills/openspec-arch-apply/SKILL.md", "utf8")).toContain("openspec-arch archive-check <name>");
  });
});

withOpenSpec("9.6 stock changes are unaffected", () => {
  it("a spec-driven change is created, validated and archived identically with and without openspec-arch", async () => {
    const run = async (install: boolean): Promise<Record<string, unknown>> => {
      const r = createTestRepo({ "README.md": "x\n" });
      if (install) other = r;
      else repo = r;
      openspecInit(r);
      if (install) expect((await cli(["init"], r)).code).toBe(0);
      openspec(r, "new", "change", "add-export");
      const c = "openspec/changes/add-export";
      r.write({
        [`${c}/proposal.md`]: "## Why\n\nUsers need exports.\n\n## What Changes\n\n- Add CSV export.\n\n## Capabilities\n\n### New Capabilities\n\n- `export`\n",
        [`${c}/specs/export/spec.md`]: "## ADDED Requirements\n\n### Requirement: CSV export\nThe system SHALL export data as CSV.\n\n#### Scenario: Export\n- **WHEN** the user exports\n- **THEN** a CSV file is produced\n",
        [`${c}/design.md`]: "## Context\n\nSimple.\n",
        [`${c}/tasks.md`]: "## 1. Export\n\n- [x] 1.1 Write the exporter\n",
      });
      const norm = (s: string): string => s.split(r.root).join("<root>").replace(/\d{4}-\d{2}-\d{2}/g, "<date>").replace(/"durationMs": \d+/g, '"durationMs": <n>');
      const result = {
        status: norm(openspec(r, "status", "--change", "add-export", "--json")),
        instructions: norm(openspec(r, "instructions", "apply", "--change", "add-export", "--json")),
        validate: norm(openspec(r, "validate", "add-export", "--json")),
        archive: norm(openspec(r, "archive", "add-export", "-y", "--json")),
        spec: r.read("openspec/specs/export/spec.md"),
        archived: readdirSync(join(r.root, "openspec/changes/archive")).map((d) => d.replace(/^\d{4}-\d{2}-\d{2}/, "<date>")),
      };
      return result;
    };
    const without = await run(false);
    const withArch = await run(true);
    expect(withArch).toEqual(without);
  });
});

describe("9.7 docs/openspec.md", () => {
  it.skipIf(openspecVersion === undefined)("the documented setup steps work on a fresh project", async () => {
    const md = readFileSync("docs/openspec.md", "utf8");
    const setup = /```sh\n([\s\S]*?)```/.exec(md)![1]!.trim().split("\n").filter((l) => l.trim() !== "" && !l.startsWith("#"));
    repo = createTestRepo({ "README.md": "x\n" });
    for (const line of setup) {
      const args = line.trim().split(/\s+/);
      if (args[0] === "openspec" && args[1] === "init") {
        // Documented interactively; the test answers the questions with flags.
        openspecInit(repo);
      } else if (args[0] === "openspec") {
        execFileSync("openspec", args.slice(1), { cwd: repo.root, stdio: "ignore", env: { ...process.env, NO_COLOR: "1" } });
      } else {
        const r = await cli(args.slice(1));
        expect(r.code, `${line}\n${r.err}`).toBe(0);
      }
    }
    expect(existsSync(join(repo.root, "openspec/schemas/arch/schema.yaml"))).toBe(true);
    expect(existsSync(join(repo.root, "openspec/changes/rework-swap/.openspec.yaml"))).toBe(true);
    expect(repo.read("openspec/changes/rework-swap/.openspec.yaml")).toContain("schema: arch");
  });
});
