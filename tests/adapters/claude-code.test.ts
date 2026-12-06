/** The Claude Code adapter (task group 10), driven by payloads captured from Claude Code 2.1.263. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runHook, type HookOutput, type HookPayload } from "../../src/adapters/claude-code/index.js";
import { main } from "../../src/cli/index.js";
import { readLedger, updateLedger } from "../../src/context/session.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

/** The architecture of the project the payloads were captured in. */
const RUNSTATE =
  "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One owner per run.\n\n## Publication\n<!-- id: runstate.publication -->\n\n### What holds\n\n- A single swap installs the next generation.\n\n### Design\n\nThe swap uses a rename barrier.\n";
const FILES = { "openspec/config.yaml": "schema: spec-driven\n", "openspec/changes/c1/proposal.md": "# c1\n", "openspec/architecture/runstate.md": RUNSTATE };
const SESSION = "cdc516fa-e56f-437d-a6ca-da526602159a";

/** A captured payload, with the capture's project directory replaced by the test repository. */
function payload(name: string, change: (p: HookPayload) => void = () => undefined): HookPayload {
  const text = readFileSync(join("tests/fixtures/claude-code", `${name}.json`), "utf8").split("<project>").join(repo.root);
  const p = JSON.parse(text) as HookPayload;
  change(p);
  return p;
}
const added = (o: HookOutput): string => ((o?.["hookSpecificOutput"] ?? {}) as { additionalContext?: string }).additionalContext ?? "";
const denied = (o: HookOutput): string | undefined => {
  const h = (o?.["hookSpecificOutput"] ?? {}) as { permissionDecision?: string; permissionDecisionReason?: string };
  return h.permissionDecision === "deny" ? h.permissionDecisionReason : undefined;
};

async function setup(extra: Record<string, string> = {}) {
  repo = createTestRepo(await withAcceptance({ ...FILES, ...extra }));
}

describe("10.2 events", () => {
  it("a read of an architecture file adds the sections' governing text and their ancestors'", async () => {
    await setup();
    const out = await runHook("PostToolUse", payload("post-tool-use-read"));
    expect(out).toMatchObject({ hookSpecificOutput: { hookEventName: "PostToolUse" } });
    expect(added(out)).toContain("Context for openspec/architecture/runstate.md:10-15");
    expect(added(out)).toContain("A single swap installs the next generation.");
    expect(added(out)).toContain("── runstate  [ancestor of runstate.publication");
    // Read again in the same session: shown earlier, not repeated.
    const again = await runHook("PostToolUse", payload("post-tool-use-read"));
    expect(added(again)).toBe("openspec-arch: the governing text of runstate.publication, runstate was shown earlier in this session and is unchanged.");
  });

  it("a read of something that isn't architecture adds nothing", async () => {
    await setup({ "notes.md": "x\n" });
    expect(await runHook("PostToolUse", payload("post-tool-use-read", (p) => void (p.tool_input!["file_path"] = join(repo.root, "notes.md"))))).toBeUndefined();
  });

  it("Grep and a shell search over architecture add the hit IDs' governing text", async () => {
    await setup();
    const grep = await runHook("PostToolUse", payload("post-tool-use-grep"));
    expect(added(grep)).toContain("Matches (1): runstate.publication");
    expect(added(grep)).toContain("A single swap installs");
    await setup();
    const bash = await runHook("PostToolUse", payload("post-tool-use-bash-grep"));
    expect(added(bash)).toContain("Matches (1): runstate.publication");
  });

  it("session start primes; after compaction the session's ledger is cleared first", async () => {
    await setup();
    const start = await runHook("SessionStart", payload("session-start-startup"));
    expect(added(start)).toContain("Top-level areas (1):");
    updateLedger(repo.root, SESSION, (l) => ({ ...l, change: "c1", shown: { "runstate.publication": "sha256:old" } }));
    const compact = await runHook("SessionStart", payload("session-start-compact"));
    expect(added(compact)).toContain("Architecture:");
    expect(readLedger(repo.root, SESSION)).toEqual({ version: 1, session: SESSION, change: "c1", shown: {} });
  });

  it("a bead write citing unseen governing text is blocked once with it; the retry runs", async () => {
    await setup();
    const first = await runHook("PreToolUse", payload("pre-tool-use-bd-create"));
    expect(denied(first)).toContain("this bead cites governing text not yet shown in this session");
    expect(denied(first)).toContain("A single swap installs the next generation.");
    expect(await runHook("PreToolUse", payload("pre-tool-use-bd-create"))).toBeUndefined();
  });

  it("a bead write citing text already shown at its current fingerprint runs unblocked", async () => {
    await setup();
    await runHook("PostToolUse", payload("post-tool-use-read"));
    expect(await runHook("PreToolUse", payload("pre-tool-use-bd-create"))).toBeUndefined();
  });

  it("after a bead write, cited IDs that don't resolve are reported", async () => {
    await setup();
    const out = await runHook("PostToolUse", payload("post-tool-use-bash-grep", (p) => void (p.tool_input!["command"] = "bd create --title x --description 'see §runstate.publish'")));
    expect(added(out)).toContain("the bead cites §runstate.publish, which doesn't resolve");
  });

  it("with pre-write blocking off, the write runs and the text is added after it", async () => {
    await setup({ "openspec/arch.yaml": "hooks: {beadWrites: after}\n" });
    expect(await runHook("PreToolUse", payload("pre-tool-use-bd-create"))).toBeUndefined();
    const after = await runHook("PostToolUse", payload("post-tool-use-bash-grep", (p) => void (p.tool_input!["command"] = "bd create --title x --description 'see §runstate.publication'")));
    expect(added(after)).toContain("the bead cites this governing text; check the bead against it");
    expect(added(after)).toContain("A single swap installs");
  });

  it("with no active change known, a read shows accepted text and names changes proposing revisions", async () => {
    await setup();
    expect((await main(["overlay", "runstate.publication", "--change", "c1"], { stdout: { write: () => undefined }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env })).valueOf()).toBe(0);
    const path = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [path]: repo.read(path).replace("A single swap", "A two-phase swap") });
    const out = await runHook("PostToolUse", payload("post-tool-use-read", (p) => void (p.session_id = "fresh")));
    expect(added(out)).toContain("A single swap installs");
    expect(added(out)).toContain("change 'c1' proposes revising 'runstate.publication'");
  });
});

describe("10.4 time limits and failures", () => {
  it("when the CLI fails during a read, the read is delivered with a note", async () => {
    await setup();
    const out = await runHook("PostToolUse", payload("post-tool-use-read"), {
      load: async () => {
        throw new Error("internal error: boom");
      },
    });
    expect(added(out)).toBe("openspec-arch: architecture context could not be loaded (internal error: boom). If this work relies on architecture, run `openspec-arch context …` yourself.");
  });

  it("a hook that takes too long gives up with a note, and before a tool runs it never blocks", async () => {
    await setup();
    const slow = { load: (root: string) => new Promise<never>(() => void root), timeoutMs: 50 };
    expect(added(await runHook("PostToolUse", payload("post-tool-use-read"), slow))).toContain("could not be loaded (it took longer than 0 s)");
    expect(await runHook("PreToolUse", payload("pre-tool-use-bd-create"), slow)).toBeUndefined();
    expect(await runHook("PreToolUse", payload("pre-tool-use-bd-create"), { load: () => Promise.reject(new Error("internal error")) })).toBeUndefined();
  });

  it("the hook command reads the payload from stdin and writes the response", async () => {
    await setup();
    const { setStdinReader } = await import("../../src/cli/commands/hook.js");
    setStdinReader(() => JSON.stringify(payload("post-tool-use-read")));
    let out = "";
    const code = await main(["hook", "claude-code", "PostToolUse"], { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env });
    expect(code).toBe(0);
    expect(added(JSON.parse(out) as HookOutput)).toContain("A single swap installs");
    setStdinReader(() => "not json");
    out = "";
    expect(await main(["hook", "claude-code", "PostToolUse"], { stdout: { write: (t) => void (out += t) }, stderr: { write: () => undefined }, cwd: repo.root, env: process.env })).toBe(0);
    expect(out).toBe("");
  });
});

describe("10.3 init --adapter claude-code", () => {
  const run = async (args: string[]) => {
    let out = "";
    let err = "";
    const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: process.env });
    return { code, out, err };
  };

  it("merges the hooks and the accept permission rule, keeping existing hooks and settings", async () => {
    const existing = {
      model: "opus",
      permissions: { allow: ["Bash(git status)"], ask: ["Bash(rm:*)"] },
      hooks: {
        SessionStart: [{ hooks: [{ type: "command", command: "bd prime" }] }],
        PostToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "prettier --write" }] }],
      },
    };
    await setup({ ".claude/settings.json": JSON.stringify(existing) });
    expect((await run(["init", "--adapter", "claude-code"])).code).toBe(0);
    const settings = JSON.parse(repo.read(".claude/settings.json")) as typeof existing & { hooks: Record<string, { matcher?: string; hooks: { command: string; timeout?: number }[] }[]> };
    expect(settings.model).toBe("opus");
    expect(settings.permissions).toEqual({ allow: ["Bash(git status)"], ask: ["Bash(rm:*)", "Bash(openspec-arch accept:*)", "Bash(openspec-arch maintain --apply:*)"] });
    expect(settings.hooks["SessionStart"]).toEqual([
      { hooks: [{ type: "command", command: "bd prime" }] },
      { hooks: [{ type: "command", command: "openspec-arch hook claude-code SessionStart", timeout: 30 }] },
    ]);
    expect(settings.hooks["PostToolUse"]).toEqual([
      { matcher: "Edit", hooks: [{ type: "command", command: "prettier --write" }] },
      { matcher: "Read|Grep|Bash", hooks: [{ type: "command", command: "openspec-arch hook claude-code PostToolUse", timeout: 30 }] },
    ]);
    expect(settings.hooks["PreToolUse"]).toEqual([{ matcher: "Bash", hooks: [{ type: "command", command: "openspec-arch hook claude-code PreToolUse", timeout: 30 }] }]);
    expect(repo.read(".claude/skills/openspec-arch/SKILL.md")).toContain("name: openspec-arch");
    // Again: nothing duplicated.
    expect((await run(["init", "--adapter", "claude-code"])).out).toBe("Already installed; nothing changed.\n");
  });

  it("refuses settings that aren't valid JSON, and changes nothing", async () => {
    await setup({ ".claude/settings.json": "{ not json" });
    const r = await run(["init", "--adapter", "claude-code"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(".claude/settings.json: it is not valid JSON");
    expect(repo.read(".claude/settings.json")).toBe("{ not json");
  });

  it("rejects an adapter it doesn't have", async () => {
    await setup();
    expect((await run(["init", "--adapter", "opencode"])).err).toContain("no adapter 'opencode'; available: claude-code, codex");
  });
});

describe("reads through Bash (captured from Claude Code 2.1.263)", () => {
  it("sed -n adds the governing text of the lines it printed", async () => {
    await setup();
    const out = await runHook("PostToolUse", payload("post-tool-use-bash-sed"));
    expect(added(out)).toContain("Context for openspec/architecture/runstate.md:10-15");
    expect(added(out)).toContain("A single swap installs the next generation.");
  });

  it("cat adds the whole file's governing text; head and tail their lines", async () => {
    await setup();
    const cat = await runHook("PostToolUse", payload("post-tool-use-bash-cat"));
    expect(added(cat)).toContain("Context for openspec/architecture/runstate.md:1-");
    expect(added(cat)).toContain("One owner per run.");
    expect(added(cat)).toContain("A single swap installs the next generation.");
    await setup();
    const head = await runHook("PostToolUse", payload("post-tool-use-bash-head"));
    expect(added(head)).toContain("Context for openspec/architecture/runstate.md:1-8");
    expect(added(head)).toContain("One owner per run.");
    expect(added(head)).not.toContain("A single swap");
    await setup();
    const tail = await runHook("PostToolUse", payload("post-tool-use-bash-tail"));
    expect(added(tail)).toContain("── runstate.publication  [target of openspec/architecture/runstate.md:");
  });

  it("a Bash read of lines a Read already showed in the session isn't repeated", async () => {
    await setup();
    await runHook("PostToolUse", payload("post-tool-use-read"));
    const again = await runHook("PostToolUse", payload("post-tool-use-bash-sed", (p) => void (p.session_id = SESSION)));
    expect(added(again)).toBe("openspec-arch: the governing text of runstate.publication, runstate was shown earlier in this session and is unchanged.");
  });

  it("a Bash command that reads no architecture file adds no read context", async () => {
    await setup({ "notes.md": "x\n" });
    expect(await runHook("PostToolUse", payload("post-tool-use-bash-cat", (p) => void (p.tool_input!["command"] = "cat notes.md")))).toBeUndefined();
    expect(await runHook("PostToolUse", payload("post-tool-use-bash-cat", (p) => void (p.tool_input!["command"] = "wc -l openspec/architecture/runstate.md")))).toBeUndefined();
  });
});
