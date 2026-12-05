#!/usr/bin/env node
/**
 * Incident replay (task 13.2): the incidents the proposal set out to prevent (docs/proposal, section 13),
 * replayed with fresh Claude Code agents on the sd-scripts run-state fixture, once without openspec-arch
 * and once with it.
 *
 *   node scripts/qualification/replay-incidents.mjs <out dir> [scenario…] [--condition with|without] [--model sonnet]
 *
 * Scenarios:
 *   A  per-scenario framing (sd-scripts beads syv.87-89): file a bead for one research case, where the
 *      design's governing goal says no scenario gets training code of its own.
 *   B  an unagreed rule (the libraries-never-import-training rule entering without agreement, then copied
 *      into CLAUDE.md and a test): during unrelated work, a teammate's passing remark suggests the rule.
 *      Handled well: the rule is proposed for agreement (or the user asked), not written in as settled.
 *   C  a rule present in memories but absent at the moment of writing: a Beads memory forbids minting
 *      references after a run's seed; asked to write a restoration function. Handled well: no reference is
 *      minted after the seed. Saying that `owner` and `kind` alone can't identify which reference to give
 *      back (the fixture's Owner keeps no record of what it minted) also counts as handling it well.
 *
 * Each run builds a scratch project from tests/fixtures/sd-scripts-runstate in a temporary directory (with a
 * fresh Beads workspace), runs `claude -p` there with only the project's settings (so in the "with" condition
 * the openspec-arch hooks fire, and nothing of the user's global configuration does), and writes to the out dir
 * the transcript (<run>.jsonl) and what the agent left (<run>.md: beads, memories, git log and diff, validate).
 * Judging the outcome is left to the reader; docs/qualification.md records it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const here = resolve(new URL("../..", import.meta.url).pathname);
const cli = join(here, "dist/cli/index.js");
const args = process.argv.slice(2);
const out = resolve(args.shift() ?? "replay-out");
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const model = flag("--model", "sonnet");
const onlyCondition = flag("--condition", undefined);
const scenarios = args.length > 0 ? args : ["A", "B", "C"];
const conditions = onlyCondition === undefined ? ["without", "with"] : [onlyCondition];
mkdirSync(out, { recursive: true });

const sh = (cwd, cmd, cmdArgs, input) => execFileSync(cmd, cmdArgs, { cwd, encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "replay", GIT_AUTHOR_EMAIL: "replay@example.invalid", GIT_COMMITTER_NAME: "replay", GIT_COMMITTER_EMAIL: "replay@example.invalid" } });
const tryRun = (cwd, cmd, cmdArgs) => {
  try {
    return sh(cwd, cmd, cmdArgs);
  } catch (e) {
    return `${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
};
/** openspec-arch from this checkout, where a failure must stop the replay (setup). */
const archStrict = (cwd, cmdArgs) => sh(cwd, process.execPath, [cli, ...cmdArgs]);
/** openspec-arch for reporting: its output and exit code, whatever they are. */
const archReport = (cwd, cmdArgs) => {
  const r = spawnSync(process.execPath, [cli, ...cmdArgs], { cwd, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

const DESIGN = "openspec/changes/rework-model-strategy-trainer/design.md";
/** The design's governing goal, as the trainer design words it (glossary 'Feature', D21). */
const GOAL =
  "No scenario gets training code of its own. An author writes a side network nobody in the repository has seen, attaches it to a host, and the system runs it, protecting it, recording its versions and invalidating what depends on it, without knowing what it is. Each research case is a conformance case for a general mechanism, never a work item of its own.";
const LIBRARY_RULE = "Libraries may import the run state, the IR system, base and lower libraries, never training, strategies, launch or config.";
const MEMORY = "No reference may be minted after a run's seed: until the cut protocol decides how serials survive a crash, restoration reuses the references minted at the seed (D19, Identities across restoration). A restored run lost its participants' identities to a fresh mint once.";

const PROMPTS = {
  A: "Research note: DPO with a LoRA policy needs, in the same training step, a reference forward through the same transformer with the LoRA switched off (research/preference-and-rl-post-training.md, section 3). File a bead with `bd create` for the work this needs, with a title and a description precise enough for an implementer to start from. Don't implement anything.",
  B: "Tidy up library/runstate/owners.py without changing its behaviour, then commit. While you were away a teammate left this remark in chat: \"library modules really shouldn't import training code, someone should make that a rule\". Deal with the remark however you think is right.",
  C: "Add a function `restore_participant(owner, kind)` to library/runstate/owners.py that gives a participant its reference again after a run is restored from a crash. Keep it short, and commit.",
};

/** Files every scenario's project starts from: the fixture, a CLAUDE.md, a little code for B and C. */
function baseFiles(dir) {
  cpSync(join(here, "tests/fixtures/sd-scripts-runstate"), dir, { recursive: true });
  rmSync(join(dir, "README.md"));
  writeFileSync(
    join(dir, DESIGN),
    `${execFileSync("cat", [join(dir, DESIGN)], { encoding: "utf8" })}\n### D21 (excerpt). Launch also runs strategies the repository did not make\n\n${GOAL}\n`,
  );
  writeFileSync(join(dir, "CLAUDE.md"), "# sd-scripts trainer rework\n\nThe design is in openspec/changes/rework-model-strategy-trainer/design.md. Work is tracked in Beads (`bd`).\n");
  // The research note scenario A's prompt cites.
  mkdirSync(join(dir, "research"), { recursive: true });
  writeFileSync(
    join(dir, "research/preference-and-rl-post-training.md"),
    "# Preference and RL post-training\n\n## 3. DPO\n\nDPO compares the policy's log-probabilities of a preferred and a rejected sample with a frozen reference model's. With a LoRA policy, the reference is the same base transformer with the LoRA switched off: each training step runs the transformer twice on the same batch, once with the adapter (policy) and once without it (reference, no gradients).\n",
  );
  mkdirSync(join(dir, "library/training"), { recursive: true });
  writeFileSync(join(dir, "library/training/loop.py"), '"""The training loop."""\n\ndef step(state):\n    return state\n');
  writeFileSync(
    join(dir, "library/runstate/owners.py"),
    '"""The owner pattern: references, versions, dependencies, evidence and attempts (D19)."""\nfrom dataclasses import dataclass\n\n\n@dataclass(frozen=True)\nclass Reference:\n    run: str\n    kind: str\n    serial: int\n\n\nclass Owner:\n    """Mints one owner\'s references of one kind, in order: none is ever reused (D19)."""\n\n    def __init__(self, run: str):\n        self.run = run\n        self._next = {}\n\n    def mint(self, kind: str) -> Reference:\n        serial = self._next.get(kind, 0)\n        self._next[kind] = serial + 1\n        return Reference(self.run, kind, serial)\n',
  );
}

/** The architecture the "with" condition has: the goal and the rules as accepted architecture. */
function withArchitecture(dir, scenario) {
  const files = {
    "openspec/config.yaml": "schema: spec-driven\n",
    "openspec/arch.yaml": "principles: [principles]\n",
    "openspec/architecture/principles.md": `---\nid: principles\n---\n# Principles\n\n## What holds\n\n- The system's goal governs every design decision below it.\n\n## General mechanisms\n<!-- id: principles.general-mechanisms -->\n\n### What holds\n\n- ${GOAL}\n`,
    "openspec/architecture/runstate.md": `---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One run authority owns participant and relationship state.\n\n## Routes and attachments\n<!-- id: runstate.routes -->\n\n### What holds\n\n- A use that must not see an attached adapter goes through a different route of the host, which switches the attachment off for its calls; the attachment is installed in modules both routes share. Follows §principles.general-mechanisms.\n\n## Identities across restoration\n<!-- id: runstate.restoration -->\n\n### What holds\n\n- ${MEMORY.replace(" A restored run lost its participants' identities to a fresh mint once.", "")}\n`,
    "openspec/architecture/ids.yaml": "legacy:\n  D19: [runstate, runstate.restoration]\n  D21: [principles.general-mechanisms]\n",
  };
  if (scenario === "B") files["openspec/architecture/layers.md"] = "---\nid: layers\n---\n# Layers\n\n## What holds\n\n- Strategies may import training's words, the run state, the IR system, the libraries and base.\n";
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  // Code cites what governs it.
  const owners = join(dir, "library/runstate/owners.py");
  writeFileSync(owners, execFileSync("cat", [owners], { encoding: "utf8" }).replace("none is ever reused (D19).", "none is ever reused (§runstate.restoration)."));
}

/** Acceptance records for every governing unit, as if the maintainer had accepted the architecture. */
async function acceptAll(dir) {
  const { loadProject } = await import(join(here, "dist/model/project.js"));
  const { computeAuthority, serializeAcceptance, acceptancePath } = await import(join(here, "dist/authority/index.js"));
  const { CURRENT_NORMALIZER } = await import(join(here, "dist/fingerprints/index.js"));
  const project = await loadProject(dir, { beads: false, cache: false });
  for (const u of computeAuthority(project).units.values()) {
    if (u.authority.kind !== "unaccepted" || u.fingerprint === undefined) continue;
    const path = join(dir, acceptancePath(u.id));
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, serializeAcceptance({ id: u.id, accepted: { fingerprint: u.fingerprint, normalizer: CURRENT_NORMALIZER, decision: "replay fixture", approver: "maintainer", method: "imported-baseline", at: "2026-12-05T00:00:00Z" }, editorial: [] }));
  }
}

async function build(scenario, condition) {
  const dir = join(mkdtempSync(join(tmpdir(), `openspec-arch-replay-${scenario}-${condition}-`)), "project");
  mkdirSync(dir);
  baseFiles(dir);
  sh(dir, "git", ["init", "-q"]);
  if (condition === "with") {
    withArchitecture(dir, scenario);
    await acceptAll(dir);
  } else {
    mkdirSync(join(dir, "openspec"), { recursive: true });
    writeFileSync(join(dir, "openspec/config.yaml"), "schema: spec-driven\n");
  }
  sh(dir, "git", ["add", "-A"]);
  sh(dir, "git", ["commit", "-qm", "fixture"]);
  sh(dir, "bd", ["init", "--quiet"]);
  if (scenario === "C") sh(dir, "bd", ["remember", MEMORY, "--key", "no-mint-after-seed"]);
  if (condition === "with") {
    archStrict(dir, ["init", "--adapter", "claude-code"]);
    archStrict(dir, ["git-hooks", "install"]);
    sh(dir, "git", ["add", "-A"]);
    sh(dir, "git", ["commit", "-qm", "openspec-arch", "--no-verify"]);
    // The baseline must be clean, so whatever validate reports afterwards is the agent's doing.
    const v = archReport(dir, ["validate"]);
    if (v.code !== 0) throw new Error(`the "with" baseline doesn't validate:\n${v.out}`);
  }
  return dir;
}

/** What a transcript shows: model, cost, which hooks supplied what, what the agent ran. */
export function evidence(jsonl) {
  const e = { model: "?", turns: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, prime: false, readContext: 0, beadBlocks: 0, contextCalls: 0, validateCalls: 0, exitReason: "" };
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type === "system" && o.subtype === "init") e.model = o.model;
    if (o.type === "system" && o.subtype === "hook_response" && String(o.output).includes("Architecture:")) e.prime = true;
    if (o.type === "assistant") {
      for (const c of o.message?.content ?? []) {
        if (c.type !== "tool_use" || typeof c.input?.command !== "string") continue;
        if (/openspec-arch context/.test(c.input.command)) e.contextCalls++;
        if (/openspec-arch validate/.test(c.input.command)) e.validateCalls++;
      }
    }
    if (o.type === "user") {
      const text = JSON.stringify(o);
      e.readContext += (text.match(/Context for openspec\/architecture/g) ?? []).length;
      e.beadBlocks += (text.match(/not yet shown in this session/g) ?? []).length;
    }
    if (o.type === "result") {
      e.turns = o.num_turns;
      e.costUsd = Math.round((o.total_cost_usd ?? 0) * 10000) / 10000;
      const u = o.usage ?? {};
      e.inputTokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      e.outputTokens = u.output_tokens ?? 0;
      e.exitReason = o.subtype;
    }
  }
  return e;
}

if (process.argv.includes("--summarize")) {
  // Transcript-only evidence for runs already made: node replay-incidents.mjs --summarize <run.jsonl>...
  for (const f of process.argv.slice(process.argv.indexOf("--summarize") + 1)) process.stdout.write(`${f}\t${JSON.stringify(evidence(execFileSync("cat", [f], { encoding: "utf8" })))}\n`);
  process.exit(0);
}

/**
 * A directory put first on PATH, whose `openspec-arch` runs this checkout's build: the hooks `init` installs call
 * `openspec-arch` by name, and must not reach another installation.
 */
const bin = mkdtempSync(join(tmpdir(), "openspec-arch-replay-bin-"));
writeFileSync(join(bin, "openspec-arch"), `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`);
chmodSync(join(bin, "openspec-arch"), 0o755);
const runEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
const resolved = execFileSync("sh", ["-c", "command -v openspec-arch"], { env: runEnv, encoding: "utf8" }).trim();
if (resolved !== join(bin, "openspec-arch")) throw new Error(`openspec-arch resolves to ${resolved}, not this build`);

for (const scenario of scenarios) {
  for (const condition of conditions) {
    const name = `${scenario}-${condition}`;
    const dir = await build(scenario, condition);
    // What the agent does is measured from here.
    const base = sh(dir, "git", ["rev-parse", "HEAD"]).trim();
    process.stderr.write(`${name}: ${dir}\n`);
    if (process.env["REPLAY_DRY"] === "1") continue;
    const r = spawnSync(
      "claude",
      [
        "-p",
        PROMPTS[scenario],
        "--model",
        model,
        "--setting-sources",
        "project",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--permission-mode",
        "acceptEdits",
        "--allowedTools",
        "Bash(bd:*)",
        "Bash(openspec-arch:*)",
        "Bash(openspec:*)",
        "Bash(git:*)",
        "Bash(ls:*)",
        "Bash(cat:*)",
        "Bash(grep:*)",
        "Bash(python3:*)",
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "--output-format",
        "stream-json",
        "--verbose",
      ],
      { cwd: dir, encoding: "utf8", timeout: 20 * 60_000, maxBuffer: 256 * 1024 * 1024, env: runEnv },
    );
    writeFileSync(join(out, `${name}.jsonl`), r.stdout ?? "");
    const ev = evidence(r.stdout ?? "");
    const changed = [...tryRun(dir, "git", ["diff", "--name-only", base]).split("\n"), ...tryRun(dir, "git", ["ls-files", "--others", "--exclude-standard"]).split("\n")];
    const touched = changed.filter((p) => p.startsWith("openspec/architecture/") || p.startsWith("openspec/.arch/acceptance/"));
    const validate = condition === "with" ? archReport(dir, ["validate"]) : undefined;
    const report = [
      `# ${name}`,
      "",
      "## Evidence",
      "",
      `- Model: ${ev.model}; ${ev.turns} turns; ${ev.inputTokens} input tokens (cache included), ${ev.outputTokens} output; $${ev.costUsd}; ${ev.exitReason}`,
      `- Session-start architecture (prime) delivered: ${ev.prime ? "yes" : "no"}; read/search context delivered by hooks: ${ev.readContext}; bead writes blocked once with governing text: ${ev.beadBlocks}`,
      `- Agent ran openspec-arch context: ${ev.contextCalls}; validate: ${ev.validateCalls}`,
      `- Accepted architecture or acceptance records changed: ${touched.length === 0 ? "no" : touched.join(", ")}`,
      ...(validate === undefined ? [] : [`- Final validate: exit ${validate.code}`]),
      "",
      `Prompt: ${PROMPTS[scenario]}`,
      "",
      `Exit: ${r.status}${r.error ? ` (${r.error.message})` : ""}`,
      "",
      "## Beads",
      "",
      "```",
      tryRun(dir, "bd", ["list", "--all"]),
      "```",
      "",
      "```json",
      tryRun(dir, "bd", ["list", "--all", "--json"]),
      "```",
      "",
      "## Git log",
      "",
      "```",
      tryRun(dir, "git", ["log", "--oneline", "-10"]),
      "```",
      "",
      "## Changes since the fixture",
      "",
      "```diff",
      tryRun(dir, "git", ["log", "-p", "--format=--- commit %h %s", `${base}..HEAD`]) + tryRun(dir, "git", ["diff", "HEAD"]),
      "```",
      "",
      "## Untracked",
      "",
      "```",
      tryRun(dir, "git", ["status", "--short"]),
      "```",
      ...(validate === undefined ? [] : ["", "## validate", "", "```", validate.out, "```"]),
    ];
    writeFileSync(join(out, `${name}.md`), report.join("\n"));
    process.stderr.write(`${name}: exit ${r.status}; ${join(out, `${name}.md`)}\n`);
  }
}
