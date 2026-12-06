/** The Codex adapter, driven by payloads captured from Codex 0.174.0 (tests/fixtures/codex). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runHook, type HookPayload } from "../../src/adapters/claude-code/index.js";
import { CODEX_CHECKED_AGAINST, runCodexHook, type CodexHookOutput, type CodexPayload } from "../../src/adapters/codex/index.js";
import { setStdinReader } from "../../src/cli/commands/hook.js";
import { main } from "../../src/cli/index.js";
import { readLedger, updateLedger } from "../../src/context/session.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

/** The architecture of the project the payloads were captured in (the same as the Claude Code captures'). */
const RUNSTATE =
  "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- A single swap installs the next generation.\n\n### Design\n\nThe swap uses a rename barrier.\n";
const FILES = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/changes/c1/proposal.md": "# c1\n", "openspec/architecture/runstate.md": RUNSTATE };
const SESSION = "01a24c66-7dcd-7d41-95a7-92fcc745c8bc";

function fixture<T>(dir: string, name: string): T {
  return JSON.parse(readFileSync(join("tests/fixtures", dir, `${name}.json`), "utf8").split("<project>").join(repo.root)) as T;
}
/** A captured Codex payload, with the capture's project directory replaced by the test repository. */
function payload(name: string, change: (p: CodexPayload) => void = () => undefined): CodexPayload {
  const p = fixture<CodexPayload>("codex", name);
  change(p);
  return p;
}
const added = (o: CodexHookOutput): string => ((o?.["hookSpecificOutput"] ?? {}) as { additionalContext?: string }).additionalContext ?? "";
const denied = (o: CodexHookOutput): string | undefined => {
  const h = (o?.["hookSpecificOutput"] ?? {}) as { permissionDecision?: string; permissionDecisionReason?: string };
  return h.permissionDecision === "deny" ? h.permissionDecisionReason : undefined;
};

async function setup(extra: Record<string, string> = {}) {
  repo = createTestRepo(await withAcceptance({ ...FILES, ...extra }));
}

describe("Codex events", () => {
  it("session start primes; resume primes; after compaction the session's ledger is cleared first", async () => {
    await setup();
    const start = await runCodexHook("SessionStart", payload("session-start-startup"));
    expect(start).toMatchObject({ hookSpecificOutput: { hookEventName: "SessionStart" } });
    expect(added(start)).toContain("Top-level areas (1):");
    expect(added(await runCodexHook("SessionStart", payload("session-start-resume")))).toContain("Top-level areas (1):");
    updateLedger(repo.root, SESSION, (l) => ({ ...l, change: "c1", shown: { "runstate.publication": "sha256:old" } }));
    const compact = await runCodexHook("SessionStart", payload("session-start-compact"));
    expect(added(compact)).toContain("Architecture:");
    expect(readLedger(repo.root, SESSION)).toEqual({ version: 1, session: SESSION, change: "c1", shown: {} });
  });

  it("sed -n, cat, head and tail through the shell add the governing text of what they printed", async () => {
    await setup();
    const sed = await runCodexHook("PostToolUse", payload("post-tool-use-bash-sed"));
    expect(sed).toMatchObject({ hookSpecificOutput: { hookEventName: "PostToolUse" } });
    expect(added(sed)).toContain("Context for openspec/architecture/runstate.md:10-15");
    expect(added(sed)).toContain("A single swap installs the next generation.");
    await setup();
    const cat = await runCodexHook("PostToolUse", payload("post-tool-use-bash-cat"));
    expect(added(cat)).toContain("One owner per run.");
    expect(added(cat)).toContain("A single swap installs the next generation.");
    await setup();
    const head = await runCodexHook("PostToolUse", payload("post-tool-use-bash-head"));
    expect(added(head)).toContain("Context for openspec/architecture/runstate.md:1-8");
    await setup();
    expect(added(await runCodexHook("PostToolUse", payload("post-tool-use-bash-tail")))).toContain("── runstate.publication  [target of");
  });

  it("a read already shown in the session isn't repeated", async () => {
    await setup();
    await runCodexHook("PostToolUse", payload("post-tool-use-bash-sed"));
    expect(added(await runCodexHook("PostToolUse", payload("post-tool-use-bash-sed")))).toBe(
      "openspec-arch: the governing text of runstate.publication, runstate was shown earlier in this session and is unchanged.",
    );
  });

  it("shell search output over architecture adds the hit IDs' governing text", async () => {
    await setup();
    const out = await runCodexHook("PostToolUse", payload("post-tool-use-bash-grep"));
    expect(added(out)).toContain("Matches (1): runstate.publication");
  });

  it("a bead write citing unseen governing text is blocked once with it; the retry runs", async () => {
    await setup();
    const first = await runCodexHook("PreToolUse", payload("pre-tool-use-bash-bd-create"));
    expect(first).toMatchObject({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" } });
    expect(denied(first)).toContain("A single swap installs the next generation.");
    expect(await runCodexHook("PreToolUse", payload("pre-tool-use-bash-bd-create"))).toBeUndefined();
  });

  it("after a bead write, even a failed one, cited IDs that don't resolve are reported; resolving ones add nothing when blocking", async () => {
    await setup();
    expect(await runCodexHook("PostToolUse", payload("post-tool-use-bash-bd-create-failed"))).toBeUndefined();
    const out = await runCodexHook("PostToolUse", payload("post-tool-use-bash-bd-create-failed", (p) => void (p.tool_input!["command"] = "bd create --title x --description 'see §runstate.publish'")));
    expect(added(out)).toContain("the bead cites §runstate.publish, which doesn't resolve");
  });

  it("with pre-write blocking off, the write runs and the text is added after it", async () => {
    await setup({ "openspec/arch.yaml": "hooks: {beadWrites: after}\n" });
    expect(await runCodexHook("PreToolUse", payload("pre-tool-use-bash-bd-create"))).toBeUndefined();
    expect(added(await runCodexHook("PostToolUse", payload("post-tool-use-bash-bd-create-failed")))).toContain("the bead cites this governing text");
  });

  it("an edit (apply_patch) and other tools add nothing", async () => {
    await setup();
    expect(await runCodexHook("PostToolUse", payload("post-tool-use-apply-patch"))).toBeUndefined();
  });

  it("the same sed read in Claude Code and in Codex adds the same context", async () => {
    await setup();
    const codex = added(await runCodexHook("PostToolUse", payload("post-tool-use-bash-sed")));
    const claude = added(await runHook("PostToolUse", { ...fixture<HookPayload>("claude-code", "post-tool-use-bash-sed"), session_id: "another-session" }));
    expect(claude).toBe(codex);
  });

  it("runs through the CLI: openspec-arch hook codex <event> with the payload on stdin", async () => {
    await setup();
    let out = "";
    setStdinReader(() => JSON.stringify(payload("post-tool-use-bash-sed")));
    const code = await main(["hook", "codex", "PostToolUse"], { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env });
    expect(code).toBe(0);
    expect(added(JSON.parse(out) as CodexHookOutput)).toContain("A single swap installs");
    expect(await main(["hook", "codex", "Stop"], { stdout: { write: () => undefined }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env })).toBe(2);
  });
});

describe("Codex failures and payload drift", () => {
  it("a failure is a note after a tool runs, and nothing before it", async () => {
    await setup();
    const load = async () => {
      throw new Error("boom");
    };
    expect(added(await runCodexHook("PostToolUse", payload("post-tool-use-bash-sed"), { load }))).toContain("architecture context could not be loaded (boom)");
    expect(await runCodexHook("PreToolUse", payload("pre-tool-use-bash-bd-create"), { load })).toBeUndefined();
  });

  it("a payload without the fields the adapter reads adds one note per tool per session, naming the version checked against", async () => {
    await setup();
    const renamed = (p: CodexPayload) => void delete p.tool_response;
    const first = added(await runCodexHook("PostToolUse", payload("post-tool-use-bash-sed", renamed)));
    expect(first).toContain(`Codex's Bash hook payload has no tool_response`);
    expect(first).toContain(`checked against Codex ${CODEX_CHECKED_AGAINST}`);
    expect(await runCodexHook("PostToolUse", payload("post-tool-use-bash-sed", renamed))).toBeUndefined();
  });
});

describe("init --adapter codex", () => {
  const run = async (args: string[]) => {
    let out = "";
    let err = "";
    const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: process.env });
    return { code, out, err };
  };
  /** Other tools' hooks, in the shape of a real `.codex/hooks.json`. */
  const THEIRS = {
    hooks: {
      PostToolUse: [{ hooks: [{ command: "hcom codex-posttooluse", type: "command" }], matcher: "Bash" }],
      SessionStart: [{ hooks: [{ command: "hcom codex-sessionstart", type: "command" }], matcher: "startup|resume|clear" }],
    },
  };

  it("merges its hooks into .codex/hooks.json beside other tools' hooks, once, and says Codex must trust them", async () => {
    repo = createTestRepo({ ...FILES, ".codex/hooks.json": JSON.stringify(THEIRS, null, 2) });
    const first = await run(["init", "--adapter", "codex"]);
    expect(first.code).toBe(0);
    expect(first.out).toContain(".codex/hooks.json");
    expect(first.out).toContain("Codex runs a project's hooks only when the project is trusted");
    const hooks = (JSON.parse(repo.read(".codex/hooks.json")) as { hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]> }).hooks;
    expect(hooks["PostToolUse"]).toEqual([THEIRS.hooks.PostToolUse[0], { matcher: "Bash", hooks: [{ type: "command", command: "openspec-arch hook codex PostToolUse", timeout: 30, statusMessage: "openspec-arch: adding architecture context" }] }]);
    expect(hooks["SessionStart"]![0]).toEqual(THEIRS.hooks.SessionStart[0]);
    expect(hooks["SessionStart"]![1]).toEqual({ hooks: [{ type: "command", command: "openspec-arch hook codex SessionStart", timeout: 30, statusMessage: "openspec-arch: loading architecture context" }] });
    expect(hooks["PreToolUse"]).toEqual([{ matcher: "Bash", hooks: [{ type: "command", command: "openspec-arch hook codex PreToolUse", timeout: 30, statusMessage: "openspec-arch: checking bead citations" }] }]);
    expect((await run(["init", "--adapter", "codex"])).out).toContain("Already installed; nothing changed.");
  });

  it("installs the skills where Codex reads them, and no Claude Code settings", async () => {
    repo = createTestRepo(FILES);
    expect((await run(["init", "--adapter", "codex"])).code).toBe(0);
    expect(repo.read(".agents/skills/openspec-arch/SKILL.md")).toContain("openspec-arch");
    expect(() => repo.read(".claude/settings.json")).toThrow();
  });

  it("refuses a hooks file that isn't a JSON object, changing nothing", async () => {
    repo = createTestRepo({ ...FILES, ".codex/hooks.json": "[1, 2]" });
    const r = await run(["init", "--adapter", "codex"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(".codex/hooks.json: it is not a JSON object");
    expect(repo.read(".codex/hooks.json")).toBe("[1, 2]");
  });

  it("installs both adapters in one run; --check and status report each, and an outdated Codex entry", async () => {
    repo = createTestRepo(FILES);
    expect((await run(["init", "--adapter", "claude-code", "--adapter", "codex"])).code).toBe(0);
    const check = await run(["init", "--check"]);
    expect(check.code).toBe(0);
    expect(check.out).toContain("✓ Claude Code adapter: up to date");
    expect(check.out).toContain("✓ Codex adapter: up to date");
    repo.write({ ".codex/hooks.json": repo.read(".codex/hooks.json").replace('"timeout": 30', '"timeout": 5') });
    const stale = await run(["init", "--check"]);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain("⚠ Codex adapter: outdated");
    expect(stale.out).toContain("Run: openspec-arch init --adapter claude-code --adapter codex");
    expect((await run(["status"])).out).toContain("Codex adapter: outdated");
  });

  it("an unknown adapter is a usage error naming the available ones", async () => {
    repo = createTestRepo(FILES);
    const r = await run(["init", "--adapter", "antigravity"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("available: claude-code, codex");
  });
});
