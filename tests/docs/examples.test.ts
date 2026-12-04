import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocument } from "../../src/documents/parse.js";
import { parseRegistry } from "../../src/documents/registry.js";

/** Fenced code blocks of a given language in a documentation file. */
export function fencedBlocks(path: string, lang: string): string[] {
  const text = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const blocks: string[] = [];
  const fence = new RegExp("^```" + lang + "\\n([\\s\\S]*?)^```$", "gm");
  for (let m = fence.exec(text); m !== null; m = fence.exec(text)) blocks.push(m[1] ?? "");
  return blocks;
}

describe("docs/documents.md examples", () => {
  const markdown = fencedBlocks("docs/documents.md", "markdown");
  const yaml = fencedBlocks("docs/documents.md", "yaml");

  it("has examples to check", () => {
    expect(markdown.length).toBeGreaterThanOrEqual(3);
    expect(yaml).toHaveLength(1);
  });

  it.each(markdown.map((block, i) => [i, block] as const))("markdown example %i parses without errors or warnings", (_, block) => {
    const doc = parseDocument("openspec/architecture/example.md", "example.md", { kind: "accepted" }, block);
    expect(doc.diagnostics).toEqual([]);
    expect(doc.document).toBeDefined();
  });

  it("the What holds example assigns each slice to its unit", () => {
    const doc = parseDocument("openspec/architecture/example.md", "example.md", { kind: "accepted" }, markdown[2]!);
    expect(doc.document?.governing).toHaveLength(1);
    expect(doc.sections.find((s) => s.id === "runstate.publication")?.governing).toHaveLength(1);
  });

  it("the registry example parses without errors", () => {
    expect(parseRegistry("openspec/architecture/ids.yaml", yaml[0]).diagnostics).toEqual([]);
  });
});

describe("docs/references.md examples", () => {
  const markdown = fencedBlocks("docs/references.md", "markdown");

  it("cites what the text says it cites", async () => {
    const { citationsInText, citationsInMarkdown, documentRelationships } = await import("../../src/references/index.js");
    const { parseMarkdown } = await import("../../src/documents/parse.js");
    expect(citationsInText(markdown[0]!).map((c) => c.raw)).toEqual(["§iro.owner-seam"]);
    expect(citationsInMarkdown(parseMarkdown(markdown[1]!))[0]?.target).toEqual({ kind: "spec", ref: "run-state/restoration-keeps-identities" });
    const doc = parseDocument("openspec/architecture/restoration.md", "restoration.md", { kind: "accepted" }, markdown[2]!);
    expect(documentRelationships(doc).map((r) => [r.kind, r.target.kind === "id" ? r.target.id : ""])).toEqual([
      ["governing", "runstate.publication"],
      ["supporting", "iro.runs"],
    ]);
  });

  it("the arch.yaml example configures sources and tests", async () => {
    const { readConfig } = await import("../../src/config.js");
    const { MemorySource } = await import("../../src/integrations/git/file-source.js");
    const result = readConfig(new MemorySource({ "openspec/arch.yaml": fencedBlocks("docs/references.md", "yaml")[0]! }));
    expect(result).toEqual({ config: { sources: ["src/**/*.py"], tests: ["tests/**"], instructions: [], principles: [], blocking: [], limits: { governingTokens: 2000, fanOut: 25 }, budgets: { context: 24000, hook: 2000, prime: 3000 }, hooks: { beadWrites: "block" } }, diagnostics: [] });
  });

  it("the python example's citation is found by the scanner", async () => {
    const { citationsInText } = await import("../../src/references/index.js");
    expect(citationsInText(fencedBlocks("docs/references.md", "python")[0]!).map((c) => c.raw)).toEqual(["§runstate.restoration"]);
  });

  it("every slug example matches the slug rule", async () => {
    const { requirementSlug } = await import("../../src/integrations/openspec/specs.js");
    expect(requirementSlug("Restoration keeps identities")).toBe("restoration-keeps-identities");
  });
});

describe("docs/validation.md example", () => {
  it("matches validate's real output for its fixture", async () => {
    const { createTestRepo } = await import("../helpers/git-repo.js");
    const { main } = await import("../../src/cli/index.js");
    const fixture = fencedBlocks("docs/validation.md", "markdown")[0]!;
    const repo = createTestRepo({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/runstate.md": fixture });
    try {
      const run = async (args: string[]) => {
        let out = "";
        await main(["validate", "--no-beads", ...args], { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env });
        return out;
      };
      expect(JSON.parse(await run(["--json"]))).toEqual(JSON.parse(fencedBlocks("docs/validation.md", "json")[0]!));
      expect(await run([])).toBe(fencedBlocks("docs/validation.md", "text")[0]);
    } finally {
      repo.dispose();
    }
  });

  it("shows the hook block the installer writes", async () => {
    const { hookBlock } = await import("../../src/integrations/git/hooks.js");
    expect(fencedBlocks("docs/validation.md", "sh")[1]!.trimEnd()).toBe(hookBlock());
  });
});

describe("docs/freshness.md examples", () => {
  it("runs every documented command against the documented fixture", async () => {
    const { createTestRepo } = await import("../helpers/git-repo.js");
    const { main } = await import("../../src/cli/index.js");
    const markdown = fencedBlocks("docs/freshness.md", "markdown");
    const repo = createTestRepo({
      "openspec/config.yaml": "schema: spec-driven\n",
      "openspec/architecture/a.md": markdown[0]!,
      "openspec/architecture/b.md": markdown[1]!,
    });
    const run = async (line: string) => {
      const args = (line.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"|"$/g, "")).slice(1);
      let out = "";
      let err = "";
      const code = await main(args, {
        stdout: { write: (t) => void (out += t) },
        stderr: { write: (t) => void (err += t) },
        cwd: repo.root,
        env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "human:Imi" },
      });
      return { code, out, err };
    };
    try {
      const commands = fencedBlocks("docs/freshness.md", "sh").flatMap((b) => b.trim().split("\n"));
      let token = "";
      const results: Record<string, { code: number; out: string; err: string }> = {};
      for (const command of commands) {
        if (command.includes("principles.single-writer") || command.includes("file:CLAUDE.md") || command.includes("--change my-change")) continue;
        const r = await run(command.replace("<token>", token));
        results[command] = r;
        const m = /--expect ([0-9a-f]+)/.exec(r.out);
        if (m !== null) token = m[1]!;
        expect(r.code, `${command}\n${r.err}`).toBe(0);
      }
      expect(results["openspec-arch status"]!.out).toContain("Unreviewed: 1 relationships in 1 consumers");
      expect(results["openspec-arch review b"]!.out).toContain("unreviewed  a");
      expect(repo.read("openspec/.arch/reviews/b.yaml")).toContain("reason: b's rule holds as written");
      expect(Object.keys(results)).toContain("openspec-arch impact --diff");
    } finally {
      repo.dispose();
    }
  });
});

describe("docs/acceptance.md examples", () => {
  it("documents the acceptance record format exactly as it is written", async () => {
    const { parseAcceptance, serializeAcceptance } = await import("../../src/authority/records.js");
    const example = fencedBlocks("docs/acceptance.md", "yaml")[0]!;
    const parsed = parseAcceptance("openspec/.arch/acceptance/runstate.publication.yaml", example);
    expect(parsed.diagnostics).toEqual([]);
    expect(serializeAcceptance(parsed.record!)).toBe(example);
  });

  it("runs every documented command against a fixture", async () => {
    const { createTestRepo } = await import("../helpers/git-repo.js");
    const { withAcceptance } = await import("../helpers/acceptance.js");
    const { main } = await import("../../src/cli/index.js");
    const runstate = (swap: string, holds: string) =>
      `---\nid: runstate\n---\n# Run state\n\n## Publication\n<!-- id: ${swap} -->\n\n### What holds\n\n- ${holds}\n`;
    const commands = fencedBlocks("docs/acceptance.md", "sh").flatMap((b) => b.trim().split("\n")).map((l) => l.replace(/\s+#.*$/, ""));
    const results: string[] = [];
    for (const command of commands) {
      const swap = command.includes(" mv ") ? "runstate.swap" : "runstate.publication";
      const repo = createTestRepo(await withAcceptance({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/changes/rework-swap/proposal.md": "# p\n", "openspec/architecture/runstate.md": runstate(swap, "A single swap.") }));
      const run = async (line: string, interactive = true) => {
        const args = (line.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"|"$/g, "")).slice(1);
        let err = "";
        const code = await main(args, { stdout: { write: () => undefined }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:doc" }, interactive, ask: async () => "y" });
        return { code, err };
      };
      try {
        // Each command runs in the state it is documented for.
        const overlay = "openspec/changes/rework-swap/architecture/runstate.md";
        if (command.includes("--rebase") || command.includes("accept") || command.includes("withdraw")) await run("openspec-arch overlay runstate.publication --change rework-swap");
        if (command.includes("accept")) repo.write({ [overlay]: repo.read(overlay).replace("A single swap.", "A two-phase swap.") });
        if (command.includes("editorial") || command.includes("seen")) repo.write({ "openspec/architecture/runstate.md": runstate("runstate.publication", "One single swap.") });
        if (command.includes("seen")) await run('openspec-arch editorial runstate.publication --reason "wording"', false);
        if (command.includes("initial architecture")) {
          const { rmSync } = await import("node:fs");
          rmSync(`${repo.root}/openspec/.arch/acceptance`, { recursive: true, force: true });
          repo.write({ "openspec/architecture/runstate.md": "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- A single swap.\n" });
        }
        const r = await run(command);
        expect(r.code, `${command}\n${r.err}`).toBe(0);
        results.push(command);
      } finally {
        repo.dispose();
      }
    }
    expect(results.map((c) => c.split(" ")[1])).toEqual(["accept", "overlay", "overlay", "accept", "editorial", "seen", "seen", "withdraw", "mv", "archive-check"]);
  });
});

describe("docs/context.md examples", () => {
  it("configures the documented budgets", async () => {
    const { readConfig } = await import("../../src/config.js");
    const { MemorySource } = await import("../../src/integrations/git/file-source.js");
    const result = readConfig(new MemorySource({ "openspec/arch.yaml": fencedBlocks("docs/context.md", "yaml")[0]! }));
    expect(result.diagnostics).toEqual([]);
    expect(result.config.budgets).toEqual({ context: 24000, hook: 2000, prime: 3000 });
  });

  it("runs every documented command against a fixture", async () => {
    const { createTestRepo } = await import("../helpers/git-repo.js");
    const { withAcceptance } = await import("../helpers/acceptance.js");
    const { main } = await import("../../src/cli/index.js");
    const runstate = [
      "---", "id: runstate", "---", "# Run state", "", "## What holds", "", "- One owner per run.", "",
      "## Publication", "<!-- id: runstate.publication -->", "", "### What holds", "", "- A single swap installs the next generation.", "",
      "### Design", "", "The swap uses a rename barrier.", "",
      "## Restoration", "<!-- id: runstate.restoration -->", "", "### What holds", "", "- Identities survive restoration.", "",
      "### Design", "", "Restoration replays the journal.", "It never rewrites identities.", "",
    ].join("\n");
    const repo = createTestRepo(
      await withAcceptance({ "openspec/config.yaml": "schema: spec-driven\n", "openspec/changes/rework-swap/proposal.md": "# p\n", "openspec/architecture/runstate.md": runstate }),
    );
    try {
      // The change proposes a revision, so `--change rework-swap` has something to show.
      const overlay = "openspec/changes/rework-swap/architecture/runstate.md";
      repo.write({ [overlay]: runstate.replace("A single swap", "A two-phase swap") });
      const commands = fencedBlocks("docs/context.md", "sh").flatMap((b) => b.trim().split("\n"));
      for (const command of commands) {
        if (command.startsWith("grep ")) {
          const { execSync } = await import("node:child_process");
          execSync(command, { cwd: repo.root, shell: "/bin/sh" });
          continue;
        }
        const args = (command.match(/"[^"]*"|\S+/g) ?? []).map((a) => a.replace(/^"|"$/g, "")).slice(1);
        let out = "";
        let err = "";
        const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env } });
        expect(code, `${command}\n${out}${err}`).toBe(0);
        if (command.includes("--lines 29:31")) expect(out).toContain("Identities survive restoration.");
        if (command.includes("--search-output")) expect(out).toContain("Matches (");
        if (command === "openspec-arch context runstate.publication --change rework-swap") expect(out).toContain("A two-phase swap");
      }
      expect(commands.length).toBeGreaterThanOrEqual(11);
    } finally {
      repo.dispose();
    }
  });
});

describe("docs/adapters", () => {
  const BEHAVIORS = ["Session start", "After compaction", "Read of an architecture file", "Search", "Bead write, before", "Bead write, after", "Acceptance permission", "Failures", "Active change"];
  for (const harness of ["claude-code", "codex", "antigravity", "omp", "opencode", "hermes"]) {
    it(`${harness}.md maps every adapter behavior`, () => {
      const page = readFileSync(`docs/adapters/${harness}.md`, "utf8");
      for (const b of BEHAVIORS) expect(page, `${harness}: ${b}`).toContain(`| ${b} |`);
    });
  }
  it("antigravity.md says which behaviors fall back to the skills and the CLI", () => {
    const page = readFileSync("docs/adapters/antigravity.md", "utf8");
    expect(page).toContain("falls back to the skills and the CLI");
  });
});
