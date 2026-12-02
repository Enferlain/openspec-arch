/** Authority and acceptance (task group 7), each from a spec scenario. The terminal is simulated. */
import { chmodSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyWrites, journalPath } from "../../src/authority/transaction.js";
import { main } from "../../src/cli/index.js";
import { withAcceptance } from "../helpers/acceptance.js";
import { createTestRepo, type TestRepo } from "../helpers/git-repo.js";

let repo: TestRepo;
afterEach(() => repo?.dispose());

const RUNSTATE = [
  "---",
  "id: runstate",
  "---",
  "# Run state",
  "",
  "## What holds",
  "",
  "- One owner.",
  "",
  "## Publication",
  "<!-- id: runstate.publication -->",
  "",
  "### What holds",
  "",
  "- A single swap installs the next generation.",
  "",
  "### Design",
  "",
  "How the swap works.",
  "",
  "## Restoration",
  "<!-- id: runstate.restoration -->",
  "",
  "### What holds",
  "",
  "- Identities survive restoration.",
  "",
].join("\n");
const doc = (id: string, holds: string) => `---\nid: ${id}\n---\n# ${id}\n\n## What holds\n\n${holds}\n`;

const FILES = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": "sources: ['src/**']\n",
  "openspec/changes/c1/proposal.md": "# c1\n",
  "openspec/changes/c2/proposal.md": "# c2\n",
  "openspec/architecture/runstate.md": RUNSTATE,
  "openspec/architecture/b.md": doc("b", "- Relies on §runstate.publication."),
};

async function cli(args: string[], options: { interactive?: boolean; answer?: string } = {}) {
  let out = "";
  let err = "";
  const asked: string[] = [];
  const code = await main(args, {
    stdout: { write: (t) => void (out += t) },
    stderr: { write: (t) => void (err += t) },
    cwd: repo.root,
    env: { ...process.env, OPENSPEC_ARCH_REVIEWER: "agent:test" },
    interactive: options.interactive === true,
    ask: async (q) => {
      asked.push(q);
      return options.answer ?? "n";
    },
  });
  return { code, out, err, asked };
}

async function cliEnv(args: string[], env: NodeJS.ProcessEnv) {
  let out = "";
  let err = "";
  const code = await main(args, { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: repo.root, env: { ...process.env, ...env, OPENSPEC_ARCH_REVIEWER: "agent:test" } });
  return { code, out, err };
}

/** Every file in the repository except Git's own, with its bytes. */
function tree(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(join(repo.root, dir))) {
      if (dir === "" && name === ".git") continue;
      const rel = dir === "" ? name : `${dir}/${name}`;
      if (statSync(join(repo.root, rel)).isDirectory()) walk(rel);
      else out[rel] = readFileSync(join(repo.root, rel), "base64");
    }
  };
  walk("");
  return out;
}

const findings = async (...args: string[]) =>
  (JSON.parse((await cli(["validate", "--no-beads", "--json", ...args])).out) as { findings: { type: string; ids: string[]; message: string }[] }).findings.filter(
    (f) => f.type !== "unreviewed-relationships",
  );

async function setup(extra: Record<string, string> = {}) {
  repo = createTestRepo(await withAcceptance({ ...FILES, ...extra }));
}

async function overlay(id: string, change: string, edit?: (text: string) => string) {
  expect((await cli(["overlay", id, "--change", change])).code).toBe(0);
  const path = `openspec/changes/${change}/architecture/runstate.md`;
  if (edit !== undefined) repo.write({ [path]: edit(repo.read(path)) });
  return path;
}

describe("7.1 computed authority and overlays", () => {
  it("governing text edited directly is unaccepted; explanatory text is not", async () => {
    await setup();
    expect(await findings()).toEqual([]);
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("How the swap works.", "How the swap works, in detail.") });
    expect(await findings()).toEqual([]);
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("A single swap", "Two swaps") });
    expect((await findings()).map((f) => `${f.type} ${f.message}`)).toEqual([
      "unaccepted-governing the governing text of 'runstate.publication' changed since it was accepted (decision 'fixture')",
    ]);
  });

  it("a committed proposal does not fail commit or CI checks", async () => {
    await setup();
    const path = await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    repo.stage(path);
    expect((await cli(["validate", "--staged", "--no-beads"])).code).toBe(0);
    const commit = repo.commit("propose");
    expect((await cli(["validate", "--ci", commit, "--no-beads"])).code).toBe(0);
  });

  it("overlay copies the accepted document with its base, and refuses what it can't do", async () => {
    await setup();
    const path = await overlay("runstate.restoration", "c1");
    const text = repo.read(path);
    expect(text).toMatch(/^---\nid: runstate\narch-base: sha256:[0-9a-f]{64}\n---\n# Run state/);
    expect(text.replace(/arch-base: .*\n/, "")).toBe(RUNSTATE);
    expect((await cli(["status", "--json"])).out).toContain('"reconciled": true');
    expect((await cli(["overlay", "runstate", "--change", "c1"])).err).toContain("already exists");
    expect((await cli(["overlay", "runstate", "--change", "nope"])).err).toContain("'nope' is not an active change");
    expect((await cli(["overlay", "ghost", "--change", "c2"])).err).toContain("'ghost' is not declared in accepted architecture");
  });
});

describe("7.2 stale overlay base", () => {
  it("a detail edited after the overlay was written makes it need a rebase, and accepting it is refused", async () => {
    await setup();
    await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("How the swap works.", "How the swap works, revised.") });
    expect((await findings()).map((f) => f.type)).toEqual(["overlay-stale-base"]);
    const before = tree();
    const r = await cli(["accept", "runstate.publication", "--change", "c1", "--decision", "d1"], { interactive: true, answer: "y" });
    expect(r.code).toBe(1);
    expect(r.err).toContain("needs a rebase");
    expect(tree()).toEqual(before);
    // Rebasing records the current accepted text as the base.
    expect((await cli(["overlay", "runstate.publication", "--change", "c1", "--rebase"])).code).toBe(0);
    expect((await findings()).map((f) => f.type)).toEqual([]);
  });

  it("accepting a competing proposal makes the other one need a rebase", async () => {
    await setup();
    await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    await overlay("runstate.publication", "c2", (t) => t.replace("A single swap", "A journaled swap"));
    const r = await cli(["accept", "runstate.publication", "--change", "c2", "--decision", "d2"], { interactive: true, answer: "y" });
    expect(r.code).toBe(0);
    expect((await findings()).filter((f) => f.type === "overlay-stale-base").map((f) => f.message)).toEqual([
      "in change 'c1': the overlay needs a rebase: 'openspec/architecture/runstate.md' changed since the overlay was based on it",
    ]);
  });
});

describe("7.3 interactive, transactional acceptance", () => {
  it("refuses without a terminal, and nothing changes", async () => {
    await setup();
    await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    const before = tree();
    const r = await cli(["accept", "runstate.publication", "--change", "c1", "--decision", "d1"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("acceptance requires an interactive terminal");
    expect(tree()).toEqual(before);
  });

  it("changes nothing when confirmation is declined", async () => {
    await setup();
    await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    const before = tree();
    const r = await cli(["accept", "runstate.publication", "--change", "c1", "--decision", "d1"], { interactive: true, answer: "n" });
    expect(r.asked).toEqual(["Accept? [y/N] "]);
    expect(r.code).toBe(1);
    expect(tree()).toEqual(before);
  });

  it("accepting by section ID lists every ID the document adds, changes or removes, and promotes the whole document", async () => {
    await setup({ "openspec/architecture/ids.yaml": "removed:\n  runstate.restoration: {reason: folded into runstate}\n" });
    const path = await overlay("runstate.publication", "c1", (t) => t.replace("- One owner.", "- One owner, always.").replace(/\n## Restoration[\s\S]*$/, "\n"));
    const r = await cli(["accept", "runstate.publication", "--change", "c1", "--decision", "sd-scripts-syv.77"], { interactive: true, answer: "y" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("  changed   runstate\n      - - One owner.\n      + - One owner, always.");
    expect(r.out).toContain("  unchanged runstate.publication");
    expect(r.out).toContain("  removed   runstate.restoration");
    expect(existsSync(join(repo.root, path))).toBe(false);
    expect(repo.read("openspec/architecture/runstate.md")).not.toContain("arch-base");
    expect(repo.read("openspec/architecture/runstate.md")).toContain("- One owner, always.");
    expect(existsSync(join(repo.root, "openspec/.arch/acceptance/runstate.restoration.yaml"))).toBe(false);
    const record = repo.read("openspec/.arch/acceptance/runstate.yaml");
    expect(record).toContain("decision: sd-scripts-syv.77");
    expect(record).toContain("method: terminal");
    expect(record).toContain("change: c1");
    expect(await findings()).toEqual([]);
    expect(existsSync(journalPath(repo.root))).toBe(false);
  });

  it("refuses to remove an ID still cited without an ids.yaml entry, and nothing changes", async () => {
    await setup({ "src/restore.py": '"""Restores state (§runstate.restoration)."""\n' });
    await overlay("runstate", "c1", (t) => t.replace(/\n## Restoration[\s\S]*$/, "\n"));
    const before = tree();
    const r = await cli(["accept", "runstate", "--change", "c1", "--decision", "d1"], { interactive: true, answer: "y" });
    expect(r.code).toBe(1);
    expect(r.err).toContain("the result would not validate");
    expect(r.err).toContain("§runstate.restoration does not resolve");
    expect(tree()).toEqual(before);
  });

  it("rolls back a promotion that would introduce a duplicate ID, byte for byte", async () => {
    await setup({ "openspec/architecture/other.md": doc("other", "- Other.") });
    repo.write({ "openspec/changes/c1/architecture/new.md": "---\nid: fresh\n---\n# Fresh\n\n## Other\n<!-- id: other -->\n\n### What holds\n\n- Duplicate.\n" });
    const before = tree();
    const r = await cli(["accept", "fresh", "--change", "c1", "--decision", "d1"], { interactive: true, answer: "y" });
    expect(r.code).toBe(1);
    expect(r.err).toContain("duplicate-id");
    expect(tree()).toEqual(before);
  });

  it("an interrupted acceptance is undone by the next command", async () => {
    await setup();
    const before = tree();
    applyWritesCrashing();
    expect(tree()).not.toEqual(before);
    const r = await cli(["status"]);
    expect(r.err).toContain("an interrupted 'accept' was undone");
    expect(tree()).toEqual(before);
  });

  it("leaves a transaction that is still running alone", async () => {
    await setup();
    const { hostname } = await import("node:os");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    const { dirname } = await import("node:path");
    const journal = journalPath(repo.root);
    mkdirSync(dirname(journal), { recursive: true });
    // The parent process is alive: its transaction is in progress, not interrupted.
    writeFileSync(journal, JSON.stringify({ version: 1, operation: "accept", root: repo.root, pid: process.ppid, host: hostname(), files: [{ path: "openspec/architecture/b.md", original: null }] }));
    const r = await cli(["status"]);
    expect(r.err).toBe("");
    expect(existsSync(join(repo.root, "openspec/architecture/b.md"))).toBe(true);
    expect(existsSync(journal)).toBe(true);
  });

  it("carries over a change's review made against the text that is accepted", async () => {
    await setup();
    await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    // b, accepted and unmodified, is reviewed in the change against the proposed text.
    const shown = JSON.parse((await cli(["review", "b", "--change", "c1", "--json"])).out) as { token: string; items: { status: string }[] };
    expect(shown.items.map((i) => i.status)).toEqual(["unreviewed"]);
    expect((await cli(["review", "b", "--change", "c1", "--outcome", "unchanged", "--reason", "holds", "--expect", shown.token])).code).toBe(0);
    const r = await cli(["accept", "runstate.publication", "--change", "c1", "--decision", "d1"], { interactive: true, answer: "y" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("Reviews carried over from the change (1):\n  b → runstate.publication");
    expect(existsSync(join(repo.root, "openspec/changes/c1/.arch/reviews/b.yaml"))).toBe(false);
    const status = JSON.parse((await cli(["status", "--json"])).out) as { relationships: { consumer: string; dependency: string; status: string; change?: string }[] };
    expect(status.relationships.filter((x) => x.change === undefined && x.consumer === "b").map((x) => x.status)).toEqual(["current"]);
  });

  it("drops a change's review made against other text", async () => {
    await setup();
    await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    const shown = JSON.parse((await cli(["review", "b", "--change", "c1", "--json"])).out) as { token: string };
    await cli(["review", "b", "--change", "c1", "--outcome", "unchanged", "--reason", "holds", "--expect", shown.token]);
    const path = "openspec/changes/c1/architecture/runstate.md";
    repo.write({ [path]: repo.read(path).replace("A two-phase swap", "A three-phase swap") });
    const r = await cli(["accept", "runstate.publication", "--change", "c1", "--decision", "d1"], { interactive: true, answer: "y" });
    expect(r.out).toContain("Reviews in the change dropped, made against other text (1):\n  b → runstate.publication");
    expect(existsSync(join(repo.root, "openspec/.arch/reviews/b.yaml"))).toBe(false);
  });

  it("accepts governing text already in openspec/architecture/ in place", async () => {
    await setup();
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("A single swap", "Two swaps") });
    const r = await cli(["accept", "runstate.publication", "--decision", "d9"], { interactive: true, answer: "y" });
    expect(r.code).toBe(0);
    expect(await findings()).toEqual([]);
    expect(repo.read("openspec/.arch/acceptance/runstate.publication.yaml")).toContain("decision: d9");
    expect((await cli(["accept", "runstate.publication", "--decision", "d9"], { interactive: true, answer: "y" })).err).toContain("already accepted");
  });
});

/** Start an acceptance-like transaction and stop it after one write, as a crash would. */
function applyWritesCrashing(): void {
  expect(() =>
    applyWrites(
      repo.root,
      "accept",
      [
        { path: "openspec/architecture/runstate.md", content: "changed\n" },
        { path: "openspec/architecture/b.md", content: null },
        { path: "openspec/architecture/new.md", content: "new\n" },
      ],
      { crashAfter: 2 },
    ),
  ).toThrow("simulated crash");
}

describe("7.4 editorial, seen and withdraw", () => {
  it("an agent's rewording stays accepted, its consumers become suspect, and review shows the reason", async () => {
    await setup();
    const shown = JSON.parse((await cli(["review", "b", "--json"])).out) as { token: string };
    await cli(["review", "b", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
    const reviewed = repo.read("openspec/.arch/reviews/b.yaml");
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("- A single swap installs the next generation.", "- The next generation is installed by a single swap.") });
    expect((await cli(["editorial", "runstate.publication", "--reason", "reordered the sentence"])).code).toBe(0);
    expect((await findings()).map((f) => f.type)).toEqual(["suspect-relationship"]);
    const review = await cli(["review", "b"]);
    expect(review.out).toContain("editorial: reordered the sentence (agent test,");
    const record = repo.read("openspec/.arch/acceptance/runstate.publication.yaml");
    expect(record).toContain("reason: reordered the sentence");
    // Editorial entries never touch review records.
    expect(repo.read("openspec/.arch/reviews/b.yaml")).toBe(reviewed);
  });

  it("an editorial entry is listed until the maintainer marks it seen at a terminal", async () => {
    await setup();
    repo.write({ "openspec/architecture/runstate.md": RUNSTATE.replace("- One owner.", "- A single owner.") });
    await cli(["editorial", "runstate", "--reason", "wording"]);
    expect((await cli(["status"])).out).toContain("Editorial entries not yet seen (1)\n  runstate: wording (agent test,");
    expect((await cli(["seen"])).code).toBe(1);
    expect((await cli(["seen"], { interactive: true })).out).toContain("Marked seen: runstate.");
    expect((await cli(["status"])).out).toContain("Editorial entries not yet seen (0)");
  });

  it("refuses an editorial entry for text never accepted, or unchanged", async () => {
    await setup();
    expect((await cli(["editorial", "runstate", "--reason", "x"])).err).toContain("already matches its accepted text");
    repo.write({ "openspec/architecture/n.md": doc("n", "- New.") });
    expect((await cli(["editorial", "n", "--reason", "x"])).err).toContain("has never been accepted");
  });

  it("withdraw removes the overlay document and the change's reviews about it", async () => {
    await setup();
    const path = await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    const shown = JSON.parse((await cli(["review", "b", "--change", "c1", "--json"])).out) as { token: string };
    await cli(["review", "b", "--change", "c1", "--outcome", "unchanged", "--reason", "holds", "--expect", shown.token]);
    const r = await cli(["withdraw", "--change", "c1", "runstate.publication"]);
    expect(r.code).toBe(0);
    expect(existsSync(join(repo.root, path))).toBe(false);
    expect(existsSync(join(repo.root, "openspec/changes/c1/.arch/reviews/b.yaml"))).toBe(false);
    expect(existsSync(join(repo.root, "openspec/changes/c1/proposal.md"))).toBe(true);
  });
});

describe("7.5 mv", () => {
  it("renames the declaration, code citations, records and ids.yaml in one step", async () => {
    await setup({
      "openspec/architecture/runstate.md": RUNSTATE.replace("runstate.publication", "runstate.swap"),
      "openspec/architecture/b.md": doc("b", "- Relies on §runstate.swap."),
      "openspec/architecture/c.md": "---\nid: c\nrequires: [runstate.swap]\n---\n# c\n\n## What holds\n\n- C.\n",
      "src/swap.py": 'def swap():\n    """Installs the next generation (§runstate.swap)."""\n',
    });
    const shown = JSON.parse((await cli(["review", "b", "--json"])).out) as { token: string };
    await cli(["review", "b", "--outcome", "unchanged", "--reason", "ok", "--expect", shown.token]);
    const r = await cli(["mv", "runstate.swap", "runstate.publication"]);
    expect(r.code).toBe(0);
    expect(repo.read("openspec/architecture/runstate.md")).toBe(RUNSTATE);
    expect(repo.read("src/swap.py")).toContain("(§runstate.publication)");
    expect(repo.read("openspec/architecture/b.md")).toContain("§runstate.publication.");
    expect(repo.read("openspec/architecture/c.md")).toContain("requires: [runstate.publication]");
    expect(repo.read("openspec/architecture/ids.yaml")).toBe("renamed:\n  runstate.swap: runstate.publication\n");
    expect(existsSync(join(repo.root, "openspec/.arch/acceptance/runstate.swap.yaml"))).toBe(false);
    expect(repo.read("openspec/.arch/acceptance/runstate.publication.yaml")).toContain("id: runstate.publication");
    expect(repo.read("openspec/.arch/reviews/b.yaml")).toContain("runstate.publication:");
    // b's citation and c's requires changed only by the rename: still accepted (an editorial entry says why), and b still reviewed.
    expect(r.out).toContain("Editorial entries recorded for: b, c.");
    // (c's uncited 'requires' is an advisory the fixture had before the rename.)
    expect((await findings()).map((f) => f.type)).toEqual(["uncited-requires"]);
  });

  it("refuses a target that is already declared, and changes nothing", async () => {
    await setup();
    const before = tree();
    const r = await cli(["mv", "runstate.publication", "b"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("'b' is already declared");
    expect(tree()).toEqual(before);
  });
});

describe("7.6 archive check", () => {
  it("fails while a change still has an overlay, naming it and the three ways to resolve it", async () => {
    await setup();
    await overlay("runstate.publication", "c1", (t) => t.replace("A single swap", "A two-phase swap"));
    const r = await cli(["archive-check", "c1"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("openspec/changes/c1/architecture/runstate.md (runstate, runstate.publication, runstate.restoration)");
    expect(r.out).toContain("accept it:");
    expect(r.out).toContain("withdraw it:");
    expect(r.out).toContain("reconcile it:");
  });

  it("removes a reconciled overlay and passes", async () => {
    await setup();
    const path = await overlay("runstate.publication", "c1");
    const r = await cli(["archive-check", "c1"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`Reconciled overlays removed (1):\n  ${path}`);
    expect(existsSync(join(repo.root, path))).toBe(false);
  });

  it("fails on a citation that the change's spec sync would break", async () => {
    const spec = "# export Specification\n\n## Purpose\nExport.\n\n## Requirements\n\n### Requirement: Legacy export\nThe system SHALL export the old way.\n\n#### Scenario: s\n- **WHEN** x\n- **THEN** y\n";
    await setup({ "openspec/specs/export/spec.md": spec, "openspec/architecture/e.md": doc("e", "- Keeps §spec:export/legacy-export.") });
    repo.write({ "openspec/changes/c1/specs/export/spec.md": "## REMOVED Requirements\n\n### Requirement: Legacy export\n**Reason**: replaced\n**Migration**: none\n" });
    const r = await cli(["archive-check", "c1"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Citations that break once the change's specs are synchronized (1):\n  openspec/architecture/e.md:8  §spec:export/legacy-export does not resolve");
  });
});

describe("7.5 mv --beads and 7.6 blocking obligations", () => {
  it("rewrites bead descriptions only with --beads", async () => {
    await setup();
    const bin = join(repo.root, ".bin");
    const log = join(repo.root, ".bd.log");
    const stub = (cited: string) =>
      `#!/bin/sh\nif [ "$1" = list ]; then cat <<'JSON'\n${JSON.stringify([{ id: "w-1", title: "t", status: "open", description: `Implement §${cited}; see §runstate.` }])}\nJSON\nelse printf '%s\\n' "$@" >> ${log}; fi\n`;
    const env = { PATH: `${bin}:${process.env["PATH"] ?? ""}` };
    repo.write({ ".bin/bd": stub("runstate.publication") });
    chmodSync(join(bin, "bd"), 0o755);
    expect((await cliEnv(["mv", "runstate.publication", "runstate.swap"], env)).code).toBe(0);
    expect(existsSync(log)).toBe(false);
    repo.write({ ".bin/bd": stub("runstate.swap") });
    const r = await cliEnv(["mv", "runstate.swap", "runstate.install", "--beads"], env);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Bead descriptions rewritten: 1 of 1.");
    expect(readFileSync(log, "utf8")).toBe("update\nw-1\n--description\nImplement §runstate.install; see §runstate.\n");
  });

  it("the archive check fails while a blocking obligation is open", async () => {
    await setup({ "openspec/arch.yaml": "sources: ['src/**']\nblocking: [unreviewed-relationships]\n" });
    const r = await cli(["archive-check", "c1"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("Blocking obligations (1):\n  unreviewed-relationships  'b' has never been reviewed against 'runstate.publication'");
  });
});

describe("7.7 accept --help", () => {
  it("states that the terminal requirement is a workflow safeguard, not a security boundary", async () => {
    repo = createTestRepo(FILES);
    const r = await cli(["accept", "--help"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("It runs only at an interactive terminal");
    expect(r.out).toContain("workflow safeguard");
    expect(r.out).toContain("It is not a security boundary");
  });
});
