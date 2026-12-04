/** docs/maintenance.md: its examples, run against a fixture with a stub bd and the captured Codebase Memory outputs. */
import { realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../src/cli/index.js";
import { readConfig } from "../../src/config.js";
import { MemorySource } from "../../src/integrations/git/file-source.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { CBM_FIXTURE_CHANGE, CBM_FIXTURE_FILES, replayCodebaseMemory } from "../helpers/codebase-memory.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";
import { createStubBd, type StubBd } from "../helpers/stub-bd.js";
import { fencedBlocks } from "../helpers/docs.js";

let repo: TestRepo;
let bd: StubBd;
const cleanup: string[] = [];
afterEach(() => {
  repo?.dispose();
  bd?.dispose();
  for (const d of cleanup.splice(0)) rmSync(d, { recursive: true, force: true });
});

const RUNSTATE = (p: string) =>
  `---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- ${p}\n\n## Restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n- Restores the generation §runstate.publication installed.\n`;
const text = fencedBlocks("docs/maintenance.md", "text");
const sh = fencedBlocks("docs/maintenance.md", "sh").flatMap((b) => b.trim().split("\n")).map((l) => l.replace(/\s+#.*$/, ""));

async function cli(args: string[], env?: NodeJS.ProcessEnv) {
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: env ?? bd.env({ ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" }) });
  return { code, out, err };
}

/** runstate.restoration reviewed against publication, then publication changed; bead x-12 open and x-9 closed cite it. */
async function fixture() {
  bd = createStubBd();
  repo = createTestRepo(await withAcceptance({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/runstate.md": RUNSTATE("A single swap installs the next generation.") }));
  const shown = JSON.parse((await cli(["review", "runstate.restoration", "--json"])).out) as { token: string };
  await cli(["review", "runstate.restoration", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
  bd.seed([
    { id: "x-12", title: "Swap", description: "Implements §runstate.publication." },
    { id: "x-9", title: "Done", status: "closed", description: "Implemented §runstate.publication." },
  ]);
  repo.write({ "openspec/architecture/runstate.md": RUNSTATE("A two-phase swap installs the next generation.") });
}

describe("docs/maintenance.md examples", () => {
  it("has the examples it is checked by", () => {
    expect(text).toHaveLength(4);
    expect(sh).toEqual([
      "openspec-arch maintain",
      "openspec-arch maintain --apply",
      "openspec-arch review --bead x-12",
      "openspec-arch review --bead x-12 --expect <token>",
      "openspec-arch maintain --package runstate",
      "openspec-arch maintain --package runstate --budget 8000",
      "openspec-arch maintain --report findings.json",
    ]);
  });

  it("the dry run and the bead notice are what the commands print", async () => {
    await fixture();
    expect((await cli(["maintain"])).out).toBe(text[0]);
    expect((await cli(["context", "--bead", "x-12"])).out).toContain(text[1]!.trimEnd());
  });

  it("every command runs, and the report example is recorded as a proposal", async () => {
    await fixture();
    writeFileSync(join(repo.root, "findings.json"), fencedBlocks("docs/maintenance.md", "json")[0]!);
    for (const command of sh) {
      let args = command.split(" ").slice(1);
      if (args.includes("<token>")) {
        const shown = JSON.parse((await cli(["review", "--bead", "x-12", "--json"])).out) as { token: string };
        args = args.map((a) => (a === "<token>" ? shown.token : a));
      }
      const r = await cli(args);
      expect(r.code, `${command}: ${r.err}`).toBe(0);
    }
    expect(bd.beads().filter((b) => b.metadata?.["openspec_arch.finding"] !== undefined).map((b) => b.title)).toEqual([
      "Review runstate.restoration against runstate.publication",
      "Triage impact of runstate.publication",
    ]);
    expect((await cli(["maintain"])).out).toContain("Proposed: contradiction: Restoration assumes two generations; publication keeps one.  [proposal; P3 task]");
  });

  it("the evidence configuration parses", () => {
    const yaml = fencedBlocks("docs/maintenance.md", "yaml")[0]!;
    expect(readConfig(new MemorySource({ "openspec/arch.yaml": yaml }))).toMatchObject({ config: { evidence: { provider: "auto" } }, diagnostics: [] });
  });

  it("the evidence sections are what impact --diff prints, without a provider and with the captured Codebase Memory outputs", async () => {
    bd = createStubBd();
    repo = createTestRepo(CBM_FIXTURE_FILES);
    repo.write(CBM_FIXTURE_CHANGE);
    expect((await cli(["impact", "--diff"], { ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: "/nonexistent/codebase-memory-mcp" })).out).toContain("Discovered code evidence: unavailable (");
    // As when the outputs were captured: the change was made before the index was taken.
    utimesSync(join(repo.root, "src/run.py"), new Date("2026-12-04T06:24:10Z"), new Date("2026-12-04T06:24:10Z"));
    const cbm = replayCodebaseMemory(cleanup, realpathSync(repo.root));
    const out = (await cli(["impact", "--diff"], { ...process.env, OPENSPEC_ARCH_CODEBASE_MEMORY: cbm.bin })).out;
    expect(out.slice(out.indexOf("Discovered code evidence"))).toBe(text[3]);
    // The unavailable form, word for word, when the CLI isn't installed at all.
    const absent = (await cli(["impact", "--diff"], { ...process.env, PATH: "/nonexistent" })).out;
    expect(absent.slice(absent.indexOf("Discovered code evidence"))).toBe(text[2]);
  });
});
