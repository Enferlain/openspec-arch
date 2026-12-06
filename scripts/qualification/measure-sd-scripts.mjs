#!/usr/bin/env node
/**
 * Qualification measurements (task 13.3) on the full sd-scripts trainer design, read-only.
 *
 *   node scripts/qualification/measure-sd-scripts.mjs [path to sd-scripts]   (default ~/Projects/sd-scripts)
 *
 * Clones sd-scripts into a temporary directory (the original is only read), converts its 7,000-line
 * rework design into one architecture document mechanically, and measures what openspec-arch would cost
 * on it:
 *   - governing slice sizes, if each decision (### Dn) were one section with all its text governing;
 *   - context size for each decision, at the default budget;
 *   - hook latency of a Read of the architecture file, cold and cached (design goal: ~300 ms cached), and of the
 *     same lines read through the shell (`sed -n`) in a Codex hook, cached;
 *   - review fan-out: who depends on each decision, and what one governing change affects.
 * Bead reading is turned off (bd's own cost is reported separately), and so is any code-evidence provider.
 * Prints a Markdown report. Nothing is written outside the temporary directory, which is removed.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const here = resolve(new URL("../..", import.meta.url).pathname);
const cli = join(here, "dist/cli/index.js");
const source = resolve(process.argv[2] ?? join(homedir(), "Projects/sd-scripts"));
const DESIGN = "openspec/changes/rework-model-strategy-trainer/design.md";
const ARCH = "openspec/architecture/trainer.md";

const work = mkdtempSync(join(tmpdir(), "openspec-arch-qualify-"));
const repo = join(work, "sd-scripts");
const env = { ...process.env, PATH: process.env.PATH.split(":").filter((d) => { try { execFileSync("test", ["-x", join(d, "bd")]); return false; } catch { return true; } }).join(":"), OPENSPEC_ARCH_CODEBASE_MEMORY: "/nonexistent" };
const run = (args, input) => execFileSync(process.execPath, [cli, ...args], { cwd: repo, env, encoding: "utf8", input, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
const runAllowFail = (args, input) => { try { return run(args, input); } catch (e) { return e.stdout ?? ""; } };
const time = (f) => { const t = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t) / 1e6; };
const stats = (xs) => { const s = [...xs].sort((a, b) => a - b); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return { n: s.length, min: s[0], median: q(0.5), p90: q(0.9), max: s[s.length - 1] }; };
const tokens = (t) => Math.ceil(t.length / 4);

try {
  execFileSync("git", ["clone", "-q", "--no-hardlinks", source, repo]);
  const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  const design = readFileSync(join(repo, DESIGN), "utf8").split("\n");

  // Decisions: "### Dn. Title" up to the next heading of depth <= 3.
  const decisions = [];
  for (let i = 0; i < design.length; i++) {
    const m = /^### (D(\d+))\. (.*)$/.exec(design[i]);
    if (m === null) continue;
    let end = i + 1;
    while (end < design.length && !/^#{1,3} /.test(design[end])) end++;
    decisions.push({ key: m[1], n: Number(m[2]), title: m[3], body: design.slice(i + 1, end) });
  }
  const declared = new Set(decisions.map((d) => d.n));
  const id = (n) => `trainer.d${n}`;
  const doc = ["---", "id: trainer", "---", "# Trainer rework (converted for measurement)", "", "## What holds", "", "- The decisions below hold.", ""];
  const sectionLine = new Map();
  for (const d of decisions) {
    // Citations of other decisions become dependencies; a decision's mention of itself stays text.
    const body = d.body.map((l) => l.replace(/(?<![A-Za-z0-9_§.–-])D(\d+)(?![0-9A-Za-z_]|[–-]\d)/g, (all, n) => (Number(n) !== d.n && declared.has(Number(n)) ? `§${id(n)}` : all)));
    sectionLine.set(d.n, doc.length + 1);
    doc.push(`## ${d.key}. ${d.title}`, `<!-- id: ${id(d.n)} -->`, "", "### What holds", "", ...body, "");
  }
  mkdirSync(join(repo, "openspec/architecture"), { recursive: true });
  writeFileSync(join(repo, ARCH), doc.join("\n"));
  writeFileSync(join(repo, "openspec/arch.yaml"), "sources: ['library/**']\ntests: ['tests/**']\n");
  if (!readFileSync(join(repo, DESIGN), "utf8")) throw new Error("no design");
  const files = execFileSync("git", ["ls-files"], { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean).length;

  // Slice sizes: each decision's governing text.
  const slices = decisions.map((d) => ({ key: d.key, tokens: tokens(d.body.join("\n")) }));
  // Subsections (####) of decisions: the size a split-up decision's sections would have.
  const subsections = [];
  for (const d of decisions) {
    let cur = null;
    for (const l of d.body) {
      if (/^#### /.test(l)) { if (cur) subsections.push(tokens(cur.join("\n"))); cur = [l]; } else if (cur) cur.push(l);
    }
    if (cur) subsections.push(tokens(cur.join("\n")));
  }

  // Context size per decision, at the default budget.
  const context = decisions.map((d) => {
    const r = JSON.parse(runAllowFail(["context", id(d.n), "--json"]) || "{}");
    return { key: d.key, used: r.budget?.used ?? 0, complete: r.complete ?? false, items: r.items?.length ?? 0, omitted: r.omitted?.length ?? 0 };
  });

  // Hook latency: a Read of 30 lines of D19's section, cold (no parse cache) and cached.
  const d19 = sectionLine.get(19) ?? 10;
  const payload = JSON.stringify({
    session_id: "measure", cwd: repo, hook_event_name: "PostToolUse", tool_name: "Read",
    tool_input: { file_path: join(repo, ARCH), offset: d19, limit: 30 },
    tool_response: { type: "text", file: { filePath: join(repo, ARCH), numLines: 30, startLine: d19, totalLines: doc.length } },
  });
  const cache = join(repo, ".git/openspec-arch");
  rmSync(cache, { recursive: true, force: true });
  const cold = time(() => run(["hook", "claude-code", "PostToolUse"], payload));
  const warm = [];
  for (let i = 0; i < 5; i++) {
    // A new session each time, so the ledger doesn't shorten the answer.
    const p = payload.replace('"measure"', `"measure-${i}"`);
    warm.push(time(() => run(["hook", "claude-code", "PostToolUse"], p)));
  }
  // The same 30 lines read through the shell, as Codex sends it (its output as a string).
  const sedCommand = `sed -n ${d19},${d19 + 29}p ${ARCH}`;
  const shellWarm = [];
  for (let i = 0; i < 5; i++) {
    const p = JSON.stringify({ session_id: `measure-sed-${i}`, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: sedCommand }, tool_response: doc.slice(d19 - 1, d19 + 29).join("\n") });
    shellWarm.push(time(() => run(["hook", "codex", "PostToolUse"], p)));
  }
  const contextFile = [];
  for (let i = 0; i < 5; i++) contextFile.push(time(() => runAllowFail(["context", "--file", ARCH, "--lines", `${d19}:${d19 + 29}`])));
  const hookOut = JSON.parse(run(["hook", "claude-code", "PostToolUse"], payload.replace('"measure"', '"measure-x"')));
  const hookTokens = tokens(hookOut?.hookSpecificOutput?.additionalContext ?? "");

  // Review fan-out: governing consumers of each decision, and one governing change.
  const fanOut = decisions.map((d) => {
    const r = JSON.parse(runAllowFail(["impact", id(d.n), "--json"]) || "{}");
    return { key: d.key, governing: (r.relationships ?? []).filter((x) => x.kind === "governing").length };
  });
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["-c", "user.name=m", "-c", "user.email=m@example.invalid", "commit", "-qm", "converted design"], { cwd: repo });
  const target = [...fanOut].sort((a, b) => b.governing - a.governing)[0];
  const text = readFileSync(join(repo, ARCH), "utf8");
  const at = text.indexOf(`<!-- id: ${id(Number(target.key.slice(1)))} -->`);
  const holds = text.indexOf("### What holds\n\n", at) + "### What holds\n\n".length;
  writeFileSync(join(repo, ARCH), `${text.slice(0, holds)}A new governing sentence.\n\n${text.slice(holds)}`);
  const diff = JSON.parse(run(["impact", "--diff", "--json"]));
  const validate = runAllowFail(["validate"]).split("\n").filter((l) => /^(error|warning|advisory) /.test(l)).map((l) => l.split(/\s+/)[1]);
  const byCode = validate.reduce((m, c) => ((m[c] = (m[c] ?? 0) + 1), m), {});

  // bd's own cost, on the real repository (read-only).
  let bdList = "not measured";
  try { bdList = `${Math.round(time(() => execFileSync("bd", ["list", "--all", "--limit", "0", "--json"], { cwd: source, stdio: "ignore", timeout: 60_000 })))} ms`; } catch (e) { bdList = `failed (${String(e.message).split("\n")[0]})`; }

  const s = stats(slices.map((x) => x.tokens));
  const sub = stats(subsections);
  const ctx = stats(context.map((x) => x.used));
  const fo = stats(fanOut.map((x) => x.governing));
  const w = stats(warm);
  const cf = stats(contextFile);
  const sw = stats(shellWarm);
  const out = [
    `## Measurements on sd-scripts ${head}`,
    "",
    `Repository: ${files} tracked files. Design: ${design.length} lines, ${decisions.length} decisions (D${Math.min(...declared)}–D${Math.max(...declared)}), converted into one architecture document of ${doc.length} lines.`,
    "",
    "| Measure | n | min | median | p90 | max |",
    "|---|---|---|---|---|---|",
    `| Governing slice per decision (tokens) | ${s.n} | ${s.min} | ${s.median} | ${s.p90} | ${s.max} |`,
    `| Decision subsection (#### ) size (tokens) | ${sub.n} | ${sub.min} | ${sub.median} | ${sub.p90} | ${sub.max} |`,
    `| Context per decision, default budget (tokens used) | ${ctx.n} | ${ctx.min} | ${ctx.median} | ${ctx.p90} | ${ctx.max} |`,
    `| Governing consumers per decision | ${fo.n} | ${fo.min} | ${fo.median} | ${fo.p90} | ${fo.max} |`,
    `| Hook (Read of 30 lines), cached (ms) | ${w.n} | ${Math.round(w.min)} | ${Math.round(w.median)} | ${Math.round(w.p90)} | ${Math.round(w.max)} |`,
    `| Hook (sed -n of the same lines, Codex), cached (ms) | ${sw.n} | ${Math.round(sw.min)} | ${Math.round(sw.median)} | ${Math.round(sw.p90)} | ${Math.round(sw.max)} |`,
    `| context --file, cached (ms) | ${cf.n} | ${Math.round(cf.min)} | ${Math.round(cf.median)} | ${Math.round(cf.p90)} | ${Math.round(cf.max)} |`,
    "",
    `- Within a governing limit of 1500 tokens: ${slices.filter((x) => x.tokens <= 1500).length} of ${slices.length} whole decisions, ${subsections.filter((x) => x <= 1500).length} of ${subsections.length} subsections (${Math.round((100 * subsections.filter((x) => x <= 1500).length) / subsections.length)}%); within 2000: ${subsections.filter((x) => x <= 2000).length}.`,
    `- Hook, cold (no parse cache): ${Math.round(cold)} ms. Its added context: ~${hookTokens} tokens.`,
    `- Context incomplete at the default budget: ${context.filter((c) => !c.complete).length} of ${context.length} decisions (${context.filter((c) => !c.complete).map((c) => c.key).join(", ") || "none"}).`,
    `- Largest decisions (tokens): ${[...slices].sort((a, b) => b.tokens - a.tokens).slice(0, 5).map((x) => `${x.key} ${x.tokens}`).join(", ")}.`,
    `- Most depended on: ${[...fanOut].sort((a, b) => b.governing - a.governing).slice(0, 5).map((x) => `${x.key} ${x.governing}`).join(", ")}.`,
    `- One governing change to ${target.key}: ${diff.direct.length} direct consumers, ${diff.indirect.length} indirect impact paths, ${diff.cited.length} other citations.`,
    `- validate on the converted design: ${Object.entries(byCode).map(([c, n]) => `${n} ${c}`).join(", ") || "clean"}.`,
    `- bd list on the real repository: ${bdList} (paid by every command that reads beads; see ztg.19).`,
  ];
  process.stdout.write(`${out.join("\n")}\n`);
} finally {
  if (process.env["MEASURE_KEEP"] === "1") process.stderr.write(`kept ${repo}\n`);
  else rmSync(work, { recursive: true, force: true });
}
