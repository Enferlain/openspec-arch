/** Regression tests for the code review of group 10, each from the reviewer's scenario. */
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runHook, writesBead, type HookOutput } from "../../src/adapters/claude-code/index.js";
import { main } from "../../src/cli/index.js";
import { mergeClaudeSettings } from "../../src/setup/claude-code.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const RUNSTATE = "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- A single swap installs the next generation.\n";
const FILES = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/architecture/runstate.md": RUNSTATE };
const added = (o: HookOutput): string => ((o?.["hookSpecificOutput"] ?? {}) as { additionalContext?: string }).additionalContext ?? "";
const bash = (command: string, extra: Record<string, unknown> = {}) => ({ cwd: repo.root, tool_name: "Bash", tool_input: { command }, ...extra });

describe("group 10 review: adapter", () => {
  it("1. without a session ID, a bead write isn't blocked (it could never be unblocked); the text comes after it", async () => {
    repo = createTestRepo(await withAcceptance(FILES));
    const command = "bd create --title x --description 'see §runstate.publication'";
    expect(await runHook("PreToolUse", bash(command))).toBeUndefined();
    expect(await runHook("PreToolUse", bash(command, { session_id: "bad id/with slash" }))).toBeUndefined();
    expect(added(await runHook("PostToolUse", bash(command, { tool_response: { stdout: "" } })))).toContain("A single swap installs");
  });

  it("2. only commands that run bd create or bd update count as bead writes", () => {
    expect(writesBead("bd create --title x")).toBe(true);
    expect(writesBead("cd repo && bd update x-1 --description 'y'")).toBe(true);
    expect(writesBead("bd --actor me create --title x")).toBe(true);
    expect(writesBead("BEADS_DIR=. /usr/local/bin/bd create -t x")).toBe(true);
    expect(writesBead("echo 'run bd create for §runstate.publication'")).toBe(false);
    expect(writesBead("git commit -m 'bd update notes'")).toBe(false);
    expect(writesBead("grep -r 'bd create' docs")).toBe(false);
    expect(writesBead("bd show x-1")).toBe(false);
  });

  it("3. settings with entries that aren't hook groups are merged, not a crash", () => {
    const merged = mergeClaudeSettings(JSON.stringify({ hooks: { PreToolUse: [null, "x", { hooks: [null] }] } }));
    expect("text" in merged).toBe(true);
    const settings = JSON.parse((merged as { text: string }).text) as { hooks: { PreToolUse: unknown[] } };
    expect(settings.hooks.PreToolUse.slice(0, 3)).toEqual([null, "x", { hooks: [null] }]);
  });

  it("4. an unreadable settings file is refused as such", async () => {
    repo = createTestRepo(FILES);
    writeFileSync(join(repo.root, "real-settings.json"), "{}");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(join(repo.root, ".claude"));
    symlinkSync(join(repo.root, "real-settings.json"), join(repo.root, ".claude/settings.json"));
    let err = "";
    const code = await main(["init", "--adapter", "claude-code"], { stdout: { write: () => undefined }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: process.env });
    expect(code).toBe(1);
    expect(err).toContain(".claude/settings.json: it can't be read");
  });

  it("5. a read that returned no lines adds nothing, and a read to the end of the file is bounded by it", async () => {
    repo = createTestRepo(await withAcceptance(FILES));
    const path = join(repo.root, "openspec/architecture/runstate.md");
    expect(await runHook("PostToolUse", { cwd: repo.root, session_id: "s", tool_name: "Read", tool_input: { file_path: path, offset: 99 }, tool_response: { file: { startLine: 99, numLines: 0 } } })).toBeUndefined();
    const out = await runHook("PostToolUse", { cwd: repo.root, session_id: "s2", tool_name: "Read", tool_input: { file_path: path, offset: 10 }, tool_response: {} });
    expect(added(out)).toContain("Context for openspec/architecture/runstate.md:10-16");
  });
});

describe("version drift", () => {
  it("init --check and status report each installed piece as up to date, outdated or absent, like bd setup --check", async () => {
    repo = createTestRepo(FILES);
    const run = async (args: string[]) => {
      let out = "";
      const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env });
      return { code, out };
    };
    const absent = await run(["init", "--check"]);
    expect(absent.code).toBe(1);
    expect(absent.out).toContain("⚠ arch schema: absent");
    expect((await run(["init", "--adapter", "claude-code"])).code).toBe(0);
    const fresh = await run(["init", "--check"]);
    expect(fresh.code).toBe(0);
    expect(fresh.out).toBe("✓ arch schema: up to date\n✓ skills: up to date\n✓ managed block: up to date\n✓ Claude Code adapter: up to date\n");
    // An older install: a skill and the hook timeout differ from what this version writes.
    repo.write({
      ".agents/skills/openspec-arch/SKILL.md": "old skill\n",
      ".claude/settings.json": repo.read(".claude/settings.json").replace('"timeout": 30', '"timeout": 5'),
    });
    const stale = await run(["init", "--check"]);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain("⚠ skills: outdated");
    expect(stale.out).toContain("⚠ Claude Code adapter: outdated");
    expect(stale.out).toContain("Run: openspec-arch init --adapter claude-code");
    expect((await run(["status"])).out).toContain("  skills: outdated (openspec-arch init updates it)");
  });

  it("a hook payload without the fields the adapter reads gets a note, once per session, instead of silence", async () => {
    repo = createTestRepo(await withAcceptance(FILES));
    const read = { cwd: repo.root, session_id: "s", tool_name: "Read", tool_input: { path: "openspec/architecture/runstate.md" }, tool_response: {} };
    expect(added(await runHook("PostToolUse", read))).toContain("Claude Code's Read hook payload has no tool_input.file_path, so architecture context was skipped. The adapter was checked against Claude Code 2.1.263");
    expect(await runHook("PostToolUse", read)).toBeUndefined();
    expect(added(await runHook("PostToolUse", { cwd: repo.root, session_id: "s", tool_name: "Grep", tool_input: {}, tool_response: { results: [] } }))).toContain("Grep hook payload has no tool_response.content or filenames");
  });
});
