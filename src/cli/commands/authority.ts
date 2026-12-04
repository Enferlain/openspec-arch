import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { planAccept, type AcceptPlan, type IdChange } from "../../authority/accept.js";
import { ancestorsOf } from "../../documents/tree.js";
import { computeAuthority } from "../../authority/index.js";
import { checkArchive } from "../../authority/archive.js";
import { markSeen, planWithdraw, recordEditorial } from "../../authority/editorial.js";
import { planMove } from "../../authority/mv.js";
import { planOverlay } from "../../authority/overlay.js";
import { applyWrites, SnapshotSource, TransactionError, type PlannedWrite } from "../../authority/transaction.js";
import { detectReviewer, headCommit } from "../../freshness/review.js";
import { listBeads, updateBeadDescription } from "../../integrations/beads/index.js";
import { findProjectRoot, loadProject } from "../../model/project.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command, Io } from "../types.js";

type Values = Record<string, string | boolean | string[] | undefined>;

/** Parse arguments, or report a usage error. */
function parse(io: Io, command: Command, args: string[], options: NonNullable<ParseArgsConfig["options"]>): { values: Values; positionals: string[] } | undefined {
  try {
    const parsed = parseArgs({ args, options: { ...options, json: { type: "boolean" } }, allowPositionals: true });
    return { values: parsed.values as Values, positionals: parsed.positionals };
  } catch (error) {
    io.stderr.write(`openspec-arch ${command.name}: ${error instanceof Error ? error.message : String(error)}\nUsage: ${command.usage}\n`);
    return undefined;
  }
}

function rootOf(io: Io, name: string): string | undefined {
  const root = findProjectRoot(io.cwd);
  if (root === undefined) io.stderr.write(`openspec-arch ${name}: no OpenSpec project (openspec/ directory) found here or above\n`);
  return root;
}

/** The person at the terminal: Git's user.name, else the login name. */
function approverName(root: string, env: NodeJS.ProcessEnv): string {
  try {
    const name = execFileSync("git", ["config", "user.name"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (name !== "") return name;
  } catch {
    // Fall through.
  }
  return env["USER"] ?? env["USERNAME"] ?? "unknown";
}

/** Apply writes as a transaction, reporting a failure (after which every file is as it was). */
function apply(io: Io, name: string, root: string, writes: PlannedWrite[], expected: Map<string, string>): boolean {
  try {
    applyWrites(root, name, writes, { expected });
    return true;
  } catch (error) {
    if (!(error instanceof TransactionError)) throw error;
    io.stderr.write(`openspec-arch ${name}: ${error.message}\n`);
    return false;
  }
}

const indent = (lines: string[], by = "      "): string[] => lines.map((l) => `${by}${l}`);

function describeId(c: IdChange): string[] {
  const head = `  ${c.kind.padEnd(9)} ${c.id}`;
  if (c.diff !== undefined) return [head, ...indent(c.diff)];
  if (c.text !== undefined) return [head, ...indent(c.text.split("\n"), "      + ")];
  return [head];
}

function renderPlan(plan: AcceptPlan, decision: string, approver: string): string[] {
  const lines = [`Accepting ${plan.change === undefined ? "in place" : `from change ${plan.change}`}. Decision: ${decision}. Approver: ${approver}.`, ""];
  for (const d of plan.documents) {
    lines.push(d.overlay === undefined ? d.target : `${d.overlay} → ${d.target}`);
    for (const c of d.ids) lines.push(...describeId(c));
    lines.push("");
  }
  lines.push(`Consumers that will need review (${plan.consumers.length}):`, ...plan.consumers.map((c) => `  ${c.consumer} → ${c.dependency}`));
  if (plan.carried.length > 0) lines.push("", `Reviews carried over from the change (${plan.carried.length}):`, ...plan.carried.map((c) => `  ${c}`));
  if (plan.discarded.length > 0) lines.push("", `Reviews in the change dropped, made against other text (${plan.discarded.length}):`, ...plan.discarded.map((c) => `  ${c}`));
  if (plan.triage.carried.length > 0) lines.push("", `Principle triage made in the change, carried over: ${plan.triage.carried.join(", ")}`);
  if (plan.triage.dropped.length > 0) lines.push("", `Principle triage made in the change against other text, dropped: ${plan.triage.dropped.join(", ")}`);
  for (const t of plan.triage.opened) lines.push("", `Opens a triage of principle ${t.principle}: ${t.consumers.length} consumers reviewed against older text (openspec-arch triage ${t.principle})`);
  if (plan.stillCited.length > 0) lines.push("", `Removed but still cited, as ids.yaml records (validate reports the citations): ${plan.stillCited.join(", ")}`);
  return lines;
}

const ACCEPT_HELP = `Promotes overlay documents from a change into openspec/architecture/ (with --change),
or accepts governing text already in openspec/architecture/ (without it), and
records the acceptance. Naming a section ID selects the whole document
containing it. The confirmation shows every ID added, changed or removed, the
governing diff, the decision and the consumers that will need review.

Accepting is one transaction: if the result would not validate, or anything
fails midway, every file is left as it was.

It runs only at an interactive terminal, and asks for confirmation. This is a
workflow safeguard against good-faith mistakes by agents, which run without a
terminal. It is not a security boundary: anything running as you can write the
same files.`;

/**
 * What `--import` accepts: the named IDs and, inside each (by the document tree), every unit with governing
 * text that was never accepted. A baseline is for text never accepted: a unit with an acceptance record
 * (edited since, or recorded under another normalizer) is refused, since an edit goes through ordinary
 * acceptance with its decision.
 */
async function importedIds(root: string, named: string[], env: NodeJS.ProcessEnv): Promise<{ ids: string[] } | { refused: string[] }> {
  const project = await loadProject(root, { beads: false, env });
  const authority = computeAuthority(project);
  const set = project.views.get().set;
  const never = (id: string): boolean => {
    const a = authority.units.get(id)?.authority;
    return a?.kind === "unaccepted" && a.reason === "no-record";
  };
  const refused = named.flatMap((n) => {
    const a = authority.units.get(n)?.authority;
    return a === undefined || never(n) || a.kind === "none" ? [] : [`'${n}' has an acceptance record (${a.kind === "accepted" ? "accepted" : "edited since it was accepted"}); --import is only for text never accepted, so accept an edit with --decision instead`];
  });
  if (refused.length > 0) return { refused };
  const ids = [...named];
  for (const id of set.units.keys()) if (!ids.includes(id) && never(id) && named.some((n) => ancestorsOf(set, id).includes(n))) ids.push(id);
  return { ids };
}

/** `--from <file>[:<line>[-<line>]]`: a committed, unmodified file in the project and, optionally, lines within it; or what's wrong. */
function importSource(root: string, cwd: string, from: string): { path: string; lines?: string } | string {
  const m = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(from)!;
  const path = relative(root, resolve(cwd, m[1]!)).split("\\").join("/");
  if (path === ".." || path.startsWith("../") || isAbsolute(path)) return `'${m[1]}' is outside the project`;
  let text: string;
  try {
    text = readFileSync(join(root, path), "utf8");
  } catch {
    return `'${m[1]}' can't be read`;
  }
  // The provenance names HEAD: the source must be there as it is now.
  try {
    const tracked = execFileSync("git", ["ls-files", "--error-unmatch", "--", path], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const dirty = execFileSync("git", ["status", "--porcelain", "--", path], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (tracked.trim() === "" || dirty.trim() !== "") return `'${path}' has changes not committed: commit it first, so the commit recorded as provenance holds the text`;
  } catch {
    return `'${path}' isn't committed: commit it first, so the commit recorded as provenance holds the text`;
  }
  if (m[2] === undefined) return { path };
  const start = Number(m[2]);
  const end = m[3] === undefined ? start : Number(m[3]);
  const count = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  if (start < 1 || end < start || end > count) return `'${from}': lines ${start}-${end} aren't within ${path} (${count} lines)`;
  return { path, lines: `${start}-${end}` };
}

export const acceptCommand: Command = {
  name: "accept",
  summary: "Accept proposed or edited governing text (interactive terminal only)",
  usage: "openspec-arch accept <id>… [--change <change>] --decision <source>\n       openspec-arch accept --import <id>… --from <file>[:<line>[-<line>]] [--decision <source>]",
  help: ACCEPT_HELP,
  async run(args, io) {
    const parsed = parse(io, this, args, { change: { type: "string" }, decision: { type: "string" }, import: { type: "boolean" }, from: { type: "string" } });
    if (parsed === undefined) return ExitCode.Usage;
    const { values, positionals } = parsed;
    const importing = values["import"] === true;
    // An imported baseline needs no decision evidence (often there is none); it records where the text came from instead.
    const given = values["decision"] as string | undefined;
    const decision = given ?? (importing ? "none recorded (imported baseline)" : undefined);
    if (positionals.length === 0 || decision === undefined || decision.trim() === "") {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    if (importing !== (values["from"] !== undefined)) {
      io.stderr.write(`openspec-arch accept: --import and --from go together\nUsage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    if (importing && values["change"] !== undefined) {
      io.stderr.write("openspec-arch accept: --import accepts text extracted into openspec/architecture/; it takes no --change\n");
      return ExitCode.Usage;
    }
    if (io.interactive !== true || io.ask === undefined) {
      io.stderr.write("openspec-arch accept: acceptance requires an interactive terminal; nothing was changed. Ask the maintainer to run it.\n");
      return ExitCode.Findings;
    }
    const root = rootOf(io, "accept");
    if (root === undefined) return ExitCode.Usage;
    const change = values["change"] as string | undefined;
    const commit = headCommit(root);
    let imported: { method: "imported-baseline"; provenance: Record<string, string> } | undefined;
    if (importing) {
      const from = importSource(root, io.cwd, values["from"] as string);
      if (typeof from === "string") {
        io.stderr.write(`openspec-arch accept: --from ${from}\n`);
        return ExitCode.Usage;
      }
      imported = { method: "imported-baseline", provenance: { source: from.path, ...(from.lines === undefined ? {} : { lines: from.lines }), ...(commit === undefined ? {} : { commit }), ...(given === undefined ? {} : { decisions: given }) } };
    }
    // An imported baseline for an area covers everything in it not yet accepted: the named units and the
    // sections and documents they contain (by the document tree) that have governing text.
    let named = positionals;
    if (importing) {
      const r = await importedIds(root, positionals, io.env);
      if ("refused" in r) {
        io.stderr.write(`openspec-arch accept: refused; nothing was changed:\n${r.refused.map((x) => `  ${x}\n`).join("")}`);
        return ExitCode.Findings;
      }
      named = r.ids;
    }
    // One timestamp for both plans, so the second can be compared with what was confirmed.
    const request = { ids: named, ...(change === undefined ? {} : { change }), decision, approver: approverName(root, io.env), now: new Date(), ...(commit === undefined ? {} : { commit }), ...(imported ?? {}) };
    const first = await planAccept(root, request);
    if (first.kind === "refused") {
      io.stderr.write(`openspec-arch accept: refused; nothing was changed:\n${first.reasons.map((r) => `  ${r}\n`).join("")}`);
      return ExitCode.Findings;
    }
    if (first.kind === "invalid") {
      io.stderr.write(
        `openspec-arch accept: the result would not validate; nothing was changed:\n${first.errors.map((e) => `  ${e.type}  ${e.locations[0]?.path ?? ""}${e.locations[0]?.line === undefined ? "" : `:${e.locations[0].line}`}  ${e.message}\n`).join("")}`,
      );
      return ExitCode.Findings;
    }
    // The plan goes where the person reads it; with --json, stdout holds only the result.
    const provenance = imported === undefined ? [] : ["", `Imported baseline from ${imported.provenance["source"]}${imported.provenance["lines"] === undefined ? "" : `:${imported.provenance["lines"]}`}${commit === undefined ? "" : ` at ${commit.slice(0, 7)}`}.`];
    (values["json"] === true ? io.stderr : io.stdout).write(`${[...renderPlan(first.plan, decision, request.approver), ...provenance].join("\n")}\n\n`);
    const answer = (await io.ask("Accept? [y/N] ")).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      io.stderr.write("Nothing was changed.\n");
      return ExitCode.Findings;
    }
    // Plan again: anything that changed while the question was open must be seen first.
    const second = await planAccept(root, request);
    const same = (a: AcceptPlan, b: AcceptPlan): boolean => JSON.stringify(a) === JSON.stringify(b);
    if (second.kind !== "planned" || !same(first.plan, second.plan)) {
      io.stderr.write("openspec-arch accept: the files changed while waiting for confirmation; nothing was changed. Run it again.\n");
      return ExitCode.Findings;
    }
    try {
      applyWrites(root, "accept", second.plan.writes, { expected: second.plan.expected });
    } catch (error) {
      io.stderr.write(`openspec-arch accept: ${error instanceof Error ? error.message : String(error)}\n`);
      return ExitCode.Findings;
    }
    const ids = second.plan.documents.flatMap((d) => d.ids.filter((i) => i.kind !== "unchanged").map((i) => i.id));
    emit(io.stdout, { data: { accepted: ids, documents: second.plan.documents.map((d) => d.target), carried: second.plan.carried }, text: `Accepted: ${ids.join(", ")}.` }, values["json"] === true);
    return ExitCode.Ok;
  },
};

export const overlayCommand: Command = {
  name: "overlay",
  summary: "Start a change's overlay of an accepted document, or rebase one",
  usage: "openspec-arch overlay <id> --change <change> [--rebase]",
  help: `Copies the accepted document declaring <id> into openspec/changes/<change>/architecture/,
recording in 'arch-base' the fingerprint of the accepted text it replaces, so
acceptance can tell when that text changed meanwhile. Edit the copy.

--rebase records the current accepted text as the base of an existing overlay.
Merge what changed in the accepted document into the overlay first: the base
says the overlay already includes it.`,
  async run(args, io) {
    const parsed = parse(io, this, args, { change: { type: "string" }, rebase: { type: "boolean" } });
    if (parsed === undefined) return ExitCode.Usage;
    const { values, positionals } = parsed;
    const change = values["change"] as string | undefined;
    if (positionals.length !== 1 || change === undefined) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = rootOf(io, "overlay");
    if (root === undefined) return ExitCode.Usage;
    const snapshot = new SnapshotSource(root);
    const project = await loadProject(root, { source: snapshot, beads: false });
    const result = planOverlay(project, positionals[0]!, change, values["rebase"] === true);
    if (result.kind === "refused") {
      io.stderr.write(`openspec-arch overlay: ${result.reason}\n`);
      return ExitCode.Findings;
    }
    if (!apply(io, "overlay", root, [result.write], snapshot.expected([result.write]))) return ExitCode.Findings;
    const text = values["rebase"] === true ? `Rebased ${result.write.path} on the current accepted text.` : `Created ${result.write.path} from ${result.document}. Edit it; the maintainer accepts it with 'openspec-arch accept ${positionals[0]} --change ${change} --decision <source>'.`;
    emit(io.stdout, { data: { path: result.write.path, base: result.base ?? null }, text }, values["json"] === true);
    return ExitCode.Ok;
  },
};

export const editorialCommand: Command = {
  name: "editorial",
  summary: "Record that accepted governing text was reworded without changing its meaning",
  usage: "openspec-arch editorial <id> --reason <text>",
  help: `Links the accepted text of <id> to its current text, with the reason and who
recorded it, so the ID stays accepted. Agents may do this. It never clears
reviews: every consumer of the reworded text becomes suspect, and 'review'
shows the reason. The maintainer sees the entry in 'status' until 'seen'.`,
  async run(args, io) {
    const parsed = parse(io, this, args, { reason: { type: "string" } });
    if (parsed === undefined) return ExitCode.Usage;
    const { values, positionals } = parsed;
    const reason = values["reason"] as string | undefined;
    if (positionals.length !== 1 || reason === undefined) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = rootOf(io, "editorial");
    if (root === undefined) return ExitCode.Usage;
    const project = await loadProject(root, { beads: false });
    const commit = headCommit(root);
    const result = recordEditorial(project, { id: positionals[0]!, reason, by: detectReviewer(io.env, root, io.interactive === true), ...(commit === undefined ? {} : { commit }) });
    if (result.kind === "stale") {
      io.stderr.write("openspec-arch editorial: the acceptance record changed meanwhile; run it again\n");
      return ExitCode.Findings;
    }
    if (result.kind === "refused") {
      io.stderr.write(`openspec-arch editorial: ${result.reason}\n`);
      return ExitCode.Findings;
    }
    emit(io.stdout, { data: result, text: `Recorded the editorial entry in ${result.path}. Consumers of '${positionals[0]}' are suspect until reviewed.` }, values["json"] === true);
    return ExitCode.Ok;
  },
};

export const seenCommand: Command = {
  name: "seen",
  summary: "Mark editorial entries seen (interactive terminal only)",
  usage: "openspec-arch seen [<id>…]",
  help: "Marks the editorial entries of the given IDs, or of all IDs, as seen by the maintainer, so 'status' stops listing them.",
  async run(args, io) {
    const parsed = parse(io, this, args, {});
    if (parsed === undefined) return ExitCode.Usage;
    if (io.interactive !== true) {
      io.stderr.write("openspec-arch seen: marking editorial entries seen requires an interactive terminal; nothing was changed\n");
      return ExitCode.Findings;
    }
    const root = rootOf(io, "seen");
    if (root === undefined) return ExitCode.Usage;
    const project = await loadProject(root, { beads: false });
    const result = markSeen(project, { ids: parsed.positionals, by: approverName(root, io.env) });
    if (result.kind === "refused") {
      io.stderr.write(`openspec-arch seen: ${result.reason}\n`);
      return ExitCode.Findings;
    }
    emit(io.stdout, { data: result, text: result.ids.length === 0 ? "No unseen editorial entries." : `Marked seen: ${result.ids.join(", ")}.` }, parsed.values["json"] === true);
    return ExitCode.Ok;
  },
};

export const withdrawCommand: Command = {
  name: "withdraw",
  summary: "Withdraw overlay documents from a change",
  usage: "openspec-arch withdraw --change <change> <id>…",
  help: "Removes the overlay documents declaring (or replacing the documents declaring) the IDs from the change, with the change's reviews about them.",
  async run(args, io) {
    const parsed = parse(io, this, args, { change: { type: "string" } });
    if (parsed === undefined) return ExitCode.Usage;
    const change = parsed.values["change"] as string | undefined;
    if (parsed.positionals.length === 0 || change === undefined) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = rootOf(io, "withdraw");
    if (root === undefined) return ExitCode.Usage;
    const snapshot = new SnapshotSource(root);
    const project = await loadProject(root, { source: snapshot, beads: false });
    const plan = planWithdraw(project, change, parsed.positionals);
    if (plan.kind === "refused") {
      io.stderr.write(`openspec-arch withdraw: ${plan.reason}\n`);
      return ExitCode.Findings;
    }
    if (!apply(io, "withdraw", root, plan.writes, snapshot.expected(plan.writes))) return ExitCode.Findings;
    emit(io.stdout, { data: plan, text: `Withdrew ${plan.documents.join(", ")}${plan.dropped.length === 0 ? "" : `, and the change's records about them: ${plan.dropped.join("; ")}`}.` }, parsed.values["json"] === true);
    return ExitCode.Ok;
  },
};

export const mvCommand: Command = {
  name: "mv",
  summary: "Rename an ID: declaration, ids.yaml, citations and records",
  usage: "openspec-arch mv <old> <new> [--beads]",
  help: `Renames an accepted ID as one transaction: its declaration (and copies in
overlays), a 'renamed' entry in ids.yaml, every citation and 'requires' entry in
Markdown, code, tests and instruction files, and its review, triage and
acceptance records. Governing text whose only change is a rewritten citation
stays accepted, through an editorial entry naming the rename. Bead
descriptions are rewritten only with --beads, after the files.`,
  async run(args, io) {
    const parsed = parse(io, this, args, { beads: { type: "boolean" } });
    if (parsed === undefined) return ExitCode.Usage;
    const [from, to, ...extra] = parsed.positionals;
    if (from === undefined || to === undefined || extra.length > 0) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = rootOf(io, "mv");
    if (root === undefined) return ExitCode.Usage;
    const beadOptions = { cwd: root, env: io.env };
    let beads;
    if (parsed.values["beads"] === true) {
      const read = await listBeads(beadOptions);
      if (read.kind !== "ok") {
        io.stderr.write(`openspec-arch mv: --beads needs bead data, but ${read.reason}; nothing was changed\n`);
        return ExitCode.Findings;
      }
      beads = read.beads;
    }
    const commit = headCommit(root);
    const result = await planMove(root, from, to, { ...(beads === undefined ? {} : { beads }), by: detectReviewer(io.env, root, io.interactive === true), ...(commit === undefined ? {} : { commit }) });
    if (result.kind === "refused") {
      io.stderr.write(`openspec-arch mv: ${result.reason}; nothing was changed\n`);
      return ExitCode.Findings;
    }
    if (result.kind === "invalid") {
      io.stderr.write(`openspec-arch mv: the result would not validate; nothing was changed:\n${result.errors.map((e) => `  ${e.type}  ${e.locations[0]?.path ?? ""}  ${e.message}\n`).join("")}`);
      return ExitCode.Findings;
    }
    try {
      applyWrites(root, "mv", result.plan.writes, { expected: result.plan.expected });
    } catch (error) {
      if (!(error instanceof TransactionError)) throw error;
      io.stderr.write(`openspec-arch mv: ${error.message}\n`);
      return ExitCode.Findings;
    }
    const failed: string[] = [];
    for (const b of result.plan.beads) {
      const r = await updateBeadDescription(beadOptions, b.id, b.description);
      if (!r.ok) failed.push(`${b.id}: ${r.reason}`);
    }
    const lines = [`Renamed ${from} to ${to}: ${result.plan.files.length} files rewritten, ids.yaml updated.`];
    if (result.plan.editorial.length > 0) lines.push(`Editorial entries recorded for: ${result.plan.editorial.join(", ")}.`);
    if (result.plan.beads.length > 0) lines.push(`Bead descriptions rewritten: ${result.plan.beads.length - failed.length} of ${result.plan.beads.length}.`);
    for (const f of failed) lines.push(`  not rewritten: ${f}`);
    emit(io.stdout, { data: { ...result.plan, writes: result.plan.writes.map((w) => w.path), beadFailures: failed }, text: lines.join("\n") }, parsed.values["json"] === true);
    return failed.length > 0 ? ExitCode.Findings : ExitCode.Ok;
  },
};

export const archiveCheckCommand: Command = {
  name: "archive-check",
  summary: "Check that a change can be archived",
  usage: "openspec-arch archive-check <change>",
  help: `Fails while the change still has overlays, while surviving architecture, code or
tests cite a spec requirement the change's deltas remove (as the specs will
be once synchronized), or while a blocking obligation is open. Overlays
identical to the accepted text are reconciled: the check removes them.`,
  async run(args, io) {
    const parsed = parse(io, this, args, {});
    if (parsed === undefined) return ExitCode.Usage;
    const [change, ...extra] = parsed.positionals;
    if (change === undefined || extra.length > 0) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = rootOf(io, "archive-check");
    if (root === undefined) return ExitCode.Usage;
    const check = await checkArchive(root, change);
    if ("refused" in check) {
      io.stderr.write(`openspec-arch archive-check: ${check.refused}\n`);
      return ExitCode.Usage;
    }
    if (check.writes.length > 0 && !apply(io, "archive-check", root, check.writes, check.expected)) return ExitCode.Findings;
    const lines = [`Archive check for ${change}: ${check.passed ? "passed" : "failed"}.`];
    if (check.carried.length > 0) lines.push("", `Reviews made in the change, kept as accepted records (${check.carried.length}):`, ...check.carried.map((c) => `  ${c}`));
    if (check.reconciled.length > 0) lines.push("", `Reconciled overlays removed (${check.reconciled.length}):`, ...check.reconciled.map((o) => `  ${o.path}`));
    if (check.pending.length > 0) {
      lines.push("", `Overlays still in the change (${check.pending.length}):`, ...check.pending.map((o) => `  ${o.path} (${o.ids.join(", ")})`));
      lines.push(
        "Resolve each one:",
        `  accept it:    openspec-arch accept <id> --change ${change} --decision <source>   (the maintainer, at a terminal)`,
        `  withdraw it:  openspec-arch withdraw --change ${change} <id>`,
        "  reconcile it: make it identical to the accepted text; the check then removes it",
      );
    }
    if (check.brokenBySync.length > 0) {
      lines.push("", `Citations that break once the change's specs are synchronized (${check.brokenBySync.length}):`, ...check.brokenBySync.map((b) => `  ${b.path}${b.line === undefined ? "" : `:${b.line}`}  ${b.message}`));
    }
    if (check.blocking.length > 0) lines.push("", `Blocking obligations (${check.blocking.length}):`, ...check.blocking.map((f) => `  ${f.type}  ${f.message}`));
    emit(io.stdout, { data: { ...check, writes: check.writes.map((w) => w.path), expected: undefined }, text: lines.join("\n") }, parsed.values["json"] === true);
    return check.passed ? ExitCode.Ok : ExitCode.Findings;
  },
};
