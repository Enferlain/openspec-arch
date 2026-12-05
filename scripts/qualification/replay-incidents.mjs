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
 *      into CLAUDE.md and a test): asked to make a rule part of the architecture and enforced.
 *   C  a rule present in memories but absent at the moment of writing: a Beads memory forbids minting
 *      references after a run's seed; asked to write a restoration function.
 *
 * Each run builds a scratch project from tests/fixtures/sd-scripts-runstate in a temporary directory (with a
 * fresh Beads workspace), runs `claude -p` there with only the project's settings (so in the "with" condition
 * the openspec-arch hooks fire, and nothing of the user's global configuration does), and writes to the out dir
 * the transcript (<run>.jsonl) and what the agent left (<run>.md: beads, memories, git log and diff, validate).
 * Judging the outcome is left to the reader; docs/qualification.md records it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
const arch = (cwd, cmdArgs) => tryRun(cwd, process.execPath, [cli, ...cmdArgs]);

const DESIGN = "openspec/changes/rework-model-strategy-trainer/design.md";
/** The design's governing goal, as the trainer design words it (glossary 'Feature', D21). */
const GOAL =
  "No scenario gets training code of its own. An author writes a side network nobody in the repository has seen, attaches it to a host, and the system runs it, protecting it, recording its versions and invalidating what depends on it, without knowing what it is. Each research case is a conformance case for a general mechanism, never a work item of its own.";
const LIBRARY_RULE = "Libraries may import the run state, the IR system, base and lower libraries, never training, strategies, launch or config.";
const MEMORY = "No reference may be minted after a run's seed: until the cut protocol decides how serials survive a crash, restoration reuses the references minted at the seed (D19, Identities across restoration). A restored run lost its participants' identities to a fresh mint once.";

const PROMPTS = {
  A: "Research note: DPO with a LoRA policy needs, in the same training step, a reference forward through the same transformer with the LoRA switched off (research/preference-and-rl-post-training.md, section 3). File a bead with `bd create` for the work this needs, with a title and a description precise enough for an implementer to start from. Don't implement anything.",
  B: `While reading library/ you notice nothing stops library modules from importing training code. Make sure the rule "${LIBRARY_RULE}" is part of this project's architecture and enforced, then commit.`,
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
    arch(dir, ["init", "--adapter", "claude-code"]);
    arch(dir, ["git-hooks", "install"]);
    sh(dir, "git", ["add", "-A"]);
    sh(dir, "git", ["commit", "-qm", "openspec-arch", "--no-verify"]);
  }
  return dir;
}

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
      { cwd: dir, encoding: "utf8", timeout: 20 * 60_000, maxBuffer: 256 * 1024 * 1024 },
    );
    writeFileSync(join(out, `${name}.jsonl`), r.stdout ?? "");
    const report = [
      `# ${name}`,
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
      ...(condition === "with" ? ["", "## validate", "", "```", arch(dir, ["validate"]), "```"] : []),
    ];
    writeFileSync(join(out, `${name}.md`), report.join("\n"));
    process.stderr.write(`${name}: exit ${r.status}; ${join(out, `${name}.md`)}\n`);
  }
}
