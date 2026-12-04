import { parseArgs } from "node:util";
import { computeAuthority } from "../../authority/index.js";
import { integrations, renderIntegrations } from "../../integrations/openspec/cli.js";
import { unseenEditorial } from "../../authority/editorial.js";
import { computeFreshness, lockRecord, OUTCOMES, reviewPath, triagePath, type Outcome } from "../../freshness/index.js";
import { detectReviewer, noObligation, presentReview, presentTriage, recordReview, recordTriage, type RecordResult } from "../../freshness/review.js";
import { findProjectRoot, loadProject, type Project } from "../../model/project.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command, Io } from "../types.js";
import { META, updateBead } from "../../integrations/beads/index.js";
import { presentBeadReview, reviewedMetadata } from "../../maintenance/baselines.js";

async function open(io: Io, name: string): Promise<Project | undefined> {
  const root = findProjectRoot(io.cwd);
  if (root === undefined) {
    io.stderr.write(`openspec-arch ${name}: no OpenSpec project (openspec/ directory) found here or above\n`);
    return undefined;
  }
  // Freshness needs no bead data except to list related beads; read them when available.
  return loadProject(root, { env: io.env });
}

/**
 * Run a recording with the record locked before the project is loaded, so
 * the fingerprints checked against the token are read under the lock and
 * nothing can change between that check and the write except by an edit
 * made after it (which leaves the new record suspect, as any later edit does).
 */
async function recordLocked(io: Io, name: string, record: string, run: (project: Project) => RecordResult | ExitCode): Promise<RecordResult | ExitCode> {
  const root = findProjectRoot(io.cwd);
  if (root === undefined) {
    io.stderr.write(`openspec-arch ${name}: no OpenSpec project (openspec/ directory) found here or above\n`);
    return ExitCode.Usage;
  }
  const lock = lockRecord(root, record);
  if ("locked" in lock) return { kind: "refused", reason: `another write holds '${lock.locked}'; try again, or remove the file if no openspec-arch is running` };
  try {
    return run(await loadProject(root, { env: io.env }));
  } finally {
    lock.release();
  }
}

/** Changes that have architecture overlays, spec deltas, or both. */
const isActiveChange = (project: Project, change: string): boolean => project.architecture.overlays.has(change) || project.specs.deltas.has(change);

const indent = (text: string, by = "      "): string[] => text.split("\n").map((l) => `${by}${l}`);

/** Quote an argument for a POSIX shell when it needs it, so printed commands can be pasted. */
export const shellArg = (s: string): string => (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

function reportResult(io: Io, result: RecordResult, again: string, json: boolean): ExitCode {
  if (result.kind === "recorded") {
    emit(io.stdout, { data: result, text: `Recorded ${result.dependencies.length === 0 ? "triage" : result.dependencies.join(", ")} in ${result.path}.` }, json);
    return ExitCode.Ok;
  }
  if (result.kind === "stale") {
    io.stderr.write(`Refused: something changed since the review was presented (a fingerprint or the record file). Run '${again}' again and review the current state.\n`);
    return ExitCode.Findings;
  }
  io.stderr.write(`Refused: ${result.reason}\n`);
  return ExitCode.Findings;
}

const REVIEW_USAGE =
  "openspec-arch review --bead <id> [--change <c>] [--expect <token>] [--json]\n       openspec-arch review <consumer> [--change <c>] [--json]\n       openspec-arch review <consumer> [--change <c>] --outcome <revised|unchanged|deferred|escalated> --reason <text> --expect <token> [--dependency <id>]... [--obligation <bead>]";

/** `openspec-arch review` (spec: architecture-freshness, review operation). */
export const reviewCommand: Command = {
  name: "review",
  summary: "Show or record reviews of a consumer's governing dependencies",
  usage: REVIEW_USAGE,
  async run(args, io) {
    let parsed;
    try {
      parsed = parseArgs({
        args,
        allowPositionals: true,
        options: {
          json: { type: "boolean" },
          change: { type: "string" },
          outcome: { type: "string" },
          reason: { type: "string" },
          expect: { type: "string" },
          dependency: { type: "string", multiple: true },
          obligation: { type: "string" },
          bead: { type: "string" },
        },
      });
    } catch (error) {
      io.stderr.write(`openspec-arch review: ${error instanceof Error ? error.message : String(error)}\nUsage: ${REVIEW_USAGE}\n`);
      return ExitCode.Usage;
    }
    const { values, positionals } = parsed;
    if (values.bead !== undefined) {
      const other = positionals.length > 0 || values.outcome !== undefined || values.reason !== undefined || values.dependency !== undefined || values.obligation !== undefined;
      if (other) {
        io.stderr.write(`openspec-arch review: --bead takes only --change, --expect and --json\nUsage: ${REVIEW_USAGE}\n`);
        return ExitCode.Usage;
      }
      return reviewBead(io, values.bead, values.change, values.expect, values.json === true);
    }
    const consumer = positionals[0];
    if (consumer === undefined || positionals.length > 1) {
      io.stderr.write(`Usage: ${REVIEW_USAGE}\n`);
      return ExitCode.Usage;
    }
    const recording = values.outcome !== undefined || values.reason !== undefined || values.expect !== undefined;
    if (recording && (values.outcome === undefined || values.reason === undefined || values.expect === undefined)) {
      io.stderr.write("openspec-arch review: recording needs --outcome, --reason and --expect (from the presented review)\n");
      return ExitCode.Usage;
    }
    if (values.outcome !== undefined && !OUTCOMES.includes(values.outcome as Outcome)) {
      io.stderr.write(`openspec-arch review: --outcome must be one of ${OUTCOMES.join(", ")}\n`);
      return ExitCode.Usage;
    }
    const change = values.change;
    const again = `openspec-arch review ${shellArg(consumer)}${change === undefined ? "" : ` --change ${shellArg(change)}`}`;
    const noChange = (project: Project): boolean => {
      if (change === undefined || isActiveChange(project, change)) return false;
      io.stderr.write(`openspec-arch review: '${change}' is not an active change with architecture overlays or spec deltas\n`);
      return true;
    };

    if (recording) {
      const result = await recordLocked(io, "review", reviewPath(consumer, change), (project) =>
        noChange(project)
          ? ExitCode.Usage
          : recordReview(project, {
              consumer,
              ...(change === undefined ? {} : { change }),
              dependencies: values.dependency ?? [],
              outcome: values.outcome as Outcome,
              reason: values.reason!,
              ...(values.obligation === undefined ? {} : { obligation: values.obligation }),
              reviewer: detectReviewer(io.env, project.root, io.interactive === true),
              expect: values.expect!,
              lockHeld: true,
            }),
      );
      return typeof result === "object" ? reportResult(io, result, again, values.json === true) : result;
    }

    const project = await open(io, "review");
    if (project === undefined) return ExitCode.Usage;
    if (noChange(project)) return ExitCode.Usage;

    const presented = presentReview(project, computeFreshness(project), consumer, change);
    if (presented.items.length === 0) {
      // In a change, an accepted consumer whose dependencies the change leaves alone is reviewed as accepted.
      const accepted = change !== undefined && presentReview(project, computeFreshness(project), consumer).items.length > 0;
      io.stderr.write(
        accepted
          ? `openspec-arch review: change '${change}' changes nothing '${consumer}' depends on; review it without --change\n`
          : `openspec-arch review: '${consumer}' has no governing dependencies${change === undefined ? "" : ` in change '${change}'`}\n`,
      );
      return ExitCode.Findings;
    }
    const lines = [`Review of ${consumer}${change === undefined ? "" : ` in change ${change}`}. Record: ${presented.recordPath}`, ""];
    for (const item of presented.items) {
      const why = item.status === "suspect" ? ` (${[item.dependencyChanged === true ? "dependency changed" : "", item.consumerChanged === true ? "consumer changed" : ""].filter((x) => x !== "").join(", ")})` : "";
      const extra = item.status === "deferred" ? ` (deferred to ${item.record?.obligation})` : item.principle ? " (principle)" : "";
      lines.push(`${item.status.padEnd(11)} ${item.dependency}${why}${extra}`);
      lines.push(`      cited at ${item.locations.map((l) => `${l.path}:${l.line}`).join(", ")}`);
      if (item.diff !== undefined) lines.push("      reviewed text → current text:", ...indent(item.diff.join("\n"), "        "));
      else if (item.status !== "current" && item.current !== undefined) {
        if (item.status === "suspect" && item.dependencyChanged === true) lines.push("      the reviewed text is not available (the review was made on uncommitted text); current text:");
        else lines.push("      current text:");
        lines.push(...indent(item.current, "        "));
      }
      for (const e of item.editorial ?? []) lines.push(`      editorial: ${e.reason} (${e.by.kind === "human" ? e.by.name : `agent ${e.by.harness}`}, ${e.at}); the meaning is meant to be unchanged`);
      if (item.record !== undefined) lines.push(`      last review: ${item.record.outcome} by ${item.record.reviewer.kind === "human" ? item.record.reviewer.name : `agent (${item.record.reviewer.harness})`} at ${item.record.at}: ${item.record.reason}`);
      if (item.beads.length > 0) lines.push(`      beads: ${item.beads.join(", ")}`);
    }
    lines.push(
      "",
      `To record: ${again} --outcome <revised|unchanged|deferred|escalated> --reason "<why>" --expect ${presented.token}`,
      "Without --dependency, every open relationship above is recorded. Editing a document never counts as reviewing it.",
    );
    emit(io.stdout, { data: presented, text: lines.join("\n") }, values.json === true);
    return ExitCode.Ok;
  },
};

/**
 * `review --bead <id>`: show what a bead cites, against its baselines, with the current governing text; with
 * `--expect <token>` from that showing, record that the bead was reconciled with exactly that text (spec:
 * architecture-maintenance, bead review baseline). Writes only the bead's `openspec_arch.reviewed` metadata,
 * and refuses while a citation doesn't resolve. With `--change`, against the change's proposed text.
 */
async function reviewBead(io: Io, id: string, change: string | undefined, expect: string | undefined, json: boolean): Promise<ExitCode> {
  const project = await open(io, "review");
  if (project === undefined) return ExitCode.Usage;
  if (change !== undefined && !isActiveChange(project, change)) {
    io.stderr.write(`openspec-arch review: '${change}' is not an active change with architecture overlays or spec deltas\n`);
    return ExitCode.Usage;
  }
  if (project.beads.kind !== "ok") {
    io.stderr.write(`openspec-arch review: beads could not be read (${project.beads.reason})\n`);
    return ExitCode.Findings;
  }
  const bead = project.beads.beads.find((b) => b.id === id);
  if (bead === undefined) {
    io.stderr.write(`openspec-arch review: no bead '${id}'\n`);
    return ExitCode.Findings;
  }
  const shown = await presentBeadReview(project, bead, change);
  if (shown.references.length === 0 && shown.unresolved.length === 0) {
    io.stderr.write(`openspec-arch review: bead ${id} cites no architecture ID or spec reference; nothing to review\n`);
    return ExitCode.Findings;
  }
  const again = `openspec-arch review --bead ${shellArg(id)}${change === undefined ? "" : ` --change ${shellArg(change)}`}`;
  const blocked = shown.unresolved.length > 0 ? `bead ${id} cites ${shown.unresolved.join(", ")}, which ${shown.unresolved.length === 1 ? "doesn't" : "don't"} resolve${change === undefined ? "" : ` in change '${change}'`}; fix the bead's citations first` : undefined;

  if (expect === undefined) {
    const lines = [`Bead ${id}${change === undefined ? "" : ` against change ${change}`}: what it cites, against what it was written or last reviewed with.`, ""];
    for (const r of shown.references) {
      lines.push(`${r.status.padEnd(11)} ${r.ref}${r.reason === undefined ? "" : ` (${r.reason})`}`);
      if (r.status === "changed" && r.commit !== undefined) lines.push(`      diff: git diff ${r.commit.slice(0, 12)} -- ${r.path ?? "openspec/specs"}`);
      if (r.text !== undefined) lines.push("      current text:", ...indent(r.text, "        "));
    }
    for (const u of shown.unresolved) lines.push(`unresolved  ${u}`);
    lines.push("", blocked === undefined ? `Check the bead against the text above, update it if needed, then record: ${again} --expect ${shown.token}` : `Can't record yet: ${blocked}.`);
    emit(io.stdout, { data: shown, text: lines.join("\n") }, json);
    return ExitCode.Ok;
  }
  if (blocked !== undefined) {
    io.stderr.write(`Refused: ${blocked}.\n`);
    return ExitCode.Findings;
  }
  if (expect !== shown.token) {
    io.stderr.write(`Refused: what bead ${id} cites, or its governing text, changed since it was shown. Run '${again}' again and check the current text.\n`);
    return ExitCode.Findings;
  }
  const metadata = reviewedMetadata(project, bead, change);
  const r = await updateBead({ cwd: project.root, env: io.env }, id, { metadata: { [META.reviewed]: JSON.stringify(metadata) } });
  if (!r.ok) {
    io.stderr.write(`openspec-arch review: bd could not update ${id}: ${r.reason}\n`);
    return ExitCode.Findings;
  }
  const lines = [`Recorded that bead ${id} was reconciled with the current governing text${change === undefined ? "" : ` in change ${change}`} of:`];
  for (const ref of shown.references) lines.push(`  ${ref.ref}${ref.status === "current" ? "" : ` (was ${ref.status}: ${ref.reason ?? ""})`}`);
  lines.push("", "Its references are now current until that text changes again. Other updates to the bead never move this baseline.");
  emit(io.stdout, { data: { bead: id, ...(change === undefined ? {} : { change }), references: shown.references.map((b) => b.ref), reviewed: metadata }, text: lines.join("\n") }, json);
  return ExitCode.Ok;
}

const TRIAGE_USAGE =
  "openspec-arch triage <principle> [--change <change>] [--json]\n       openspec-arch triage <principle> [--change <change>] (--affected <id,id,…> | --none) --reason <text> --expect <token>";

/** `openspec-arch triage` (spec: architecture-freshness, principle changes create one triage obligation). */
export const triageCommand: Command = {
  name: "triage",
  summary: "Show or record which consumers a changed principle affects",
  usage: TRIAGE_USAGE,
  async run(args, io) {
    let parsed;
    try {
      parsed = parseArgs({
        args,
        allowPositionals: true,
        options: {
          json: { type: "boolean" },
          change: { type: "string" },
          affected: { type: "string", multiple: true },
          none: { type: "boolean" },
          reason: { type: "string" },
          expect: { type: "string" },
        },
      });
    } catch (error) {
      io.stderr.write(`openspec-arch triage: ${error instanceof Error ? error.message : String(error)}\nUsage: ${TRIAGE_USAGE}\n`);
      return ExitCode.Usage;
    }
    const { values, positionals } = parsed;
    const principle = positionals[0];
    if (principle === undefined || positionals.length > 1) {
      io.stderr.write(`Usage: ${TRIAGE_USAGE}\n`);
      return ExitCode.Usage;
    }
    const recording = values.affected !== undefined || values.none === true || values.reason !== undefined || values.expect !== undefined;
    if (recording && ((values.affected === undefined) === (values.none !== true) || values.reason === undefined || values.expect === undefined)) {
      io.stderr.write("openspec-arch triage: recording needs exactly one of --affected/--none, plus --reason and --expect\n");
      return ExitCode.Usage;
    }
    const change = values.change;
    const again = `openspec-arch triage ${shellArg(principle)}${change === undefined ? "" : ` --change ${shellArg(change)}`}`;
    const noChange = (project: Project): boolean => {
      if (change === undefined || isActiveChange(project, change)) return false;
      io.stderr.write(`openspec-arch triage: '${change}' is not an active change with architecture overlays or spec deltas\n`);
      return true;
    };
    if (recording) {
      // Commas separate consumers, except inside a `file:` path; --affected can also be repeated.
      const affected =
        values.none === true
          ? []
          : values.affected!.flatMap((v) => (v.trim().startsWith("file:") ? [v.trim()] : v.split(",").map((s) => s.trim()))).filter((s) => s !== "");
      if (values.none !== true && affected.length === 0) {
        io.stderr.write("openspec-arch triage: --affected names no consumer; use --none to record that none is affected\n");
        return ExitCode.Usage;
      }
      const result = await recordLocked(io, "triage", triagePath(principle, change), (project) =>
        noChange(project)
          ? ExitCode.Usage
          : recordTriage(project, {
          principle,
          ...(change === undefined ? {} : { change }),
          affected,
          reason: values.reason!,
          reviewer: detectReviewer(io.env, project.root, io.interactive === true),
          expect: values.expect!,
          lockHeld: true,
        }),
      );
      return typeof result === "object" ? reportResult(io, result, again, values.json === true) : result;
    }
    const project = await open(io, "triage");
    if (project === undefined) return ExitCode.Usage;
    if (noChange(project)) return ExitCode.Usage;
    const presented = presentTriage(project, computeFreshness(project), principle, change);
    const lines =
      presented.obligation === undefined
        ? [`${noObligation(principle, change, presented.elsewhere)}.`]
        : [
            change === undefined
              ? `Principle ${principle} changed since ${presented.obligation.consumers.length} of its consumers were reviewed.`
              : `Change ${change} rewords principle ${principle}; ${presented.obligation.consumers.length} of its consumers were reviewed against other text. Triage here which of them the proposed text affects: they become suspect in the change, and the triage is carried over when the change is accepted.`,
            "",
            "Current text:",
            ...indent(presented.current ?? "(not found)", "  "),
            "",
            `Consumers (${presented.consumers.length}):`,
            ...presented.consumers.map(
              (c) =>
                `  ${c}${presented.outstanding.includes(c) ? "  (named by an earlier triage and not reviewed since; stays affected)" : presented.obligation!.consumers.includes(c) ? "  (reviewed against older text)" : ""}`,
            ),
            "",
            `To record: ${again} --affected <consumer,…> --reason "<why>" --expect ${presented.token}`,
            `       or: ${again} --none --reason "<why>" --expect ${presented.token}`,
            "Only the consumers named as affected become suspect.",
          ];
    emit(io.stdout, { data: presented, text: lines.join("\n") }, values.json === true);
    return ExitCode.Ok;
  },
};

/** `openspec-arch status`: open review obligations at a glance. */
export const statusCommand: Command = {
  name: "status",
  summary: "Show open obligations: acceptance, rebases, editorial entries, reviews and triage",
  usage: "openspec-arch status [--all] [--json]",
  async run(args, io) {
    const json = args.includes("--json");
    const all = args.includes("--all");
    const unknown = args.filter((a) => a !== "--json" && a !== "--all");
    if (unknown.length > 0) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const project = await open(io, "status");
    if (project === undefined) return ExitCode.Usage;
    const report = computeFreshness(project);
    const authority = computeAuthority(project);
    const setup = await integrations(project.root, { env: io.env });
    const unaccepted = [...authority.units.values()].filter((u) => u.authority.kind === "unaccepted" || u.authority.kind === "unverifiable");
    const rebase = authority.overlays.filter((o) => o.base === "stale" || o.base === "missing");
    const editorial = unseenEditorial(authority);
    const where = (r: { change?: string }): string => (r.change === undefined ? "" : ` [in change ${r.change}]`);
    const pick = (status: string) => report.relationships.filter((r) => r.status === status);
    const lines: string[] = [];
    const section = (title: string, items: string[]): void => {
      lines.push(`${title} (${items.length})`);
      lines.push(...items.map((i) => `  ${i}`));
    };
    section(
      "Unaccepted governing text",
      [
        ...unaccepted.map((u) => `${u.id}: ${u.authority.kind === "unaccepted" && u.authority.reason === "changed" ? "changed since accepted" : u.authority.kind === "unverifiable" ? "accepted under an unsupported normalizer" : "never accepted"}  ${u.doc.path}`),
        ...authority.removed.map((r) => `${r.id}: removed without acceptance`),
      ],
    );
    section(
      "Overlays needing a rebase",
      rebase.map((o) => `${o.path} [change ${o.change}]${o.base === "missing" ? " (no arch-base)" : ""} → openspec-arch overlay ${o.ids[0] ?? "<id>"} --change ${o.change} --rebase`),
    );
    section(
      "Editorial entries not yet seen",
      editorial.flatMap((e) => e.entries.map((x) => `${e.id}: ${x.reason} (${x.by.kind === "human" ? x.by.name : `agent ${x.by.harness}`}, ${x.at})`)),
    );
    section(
      "Principle triage",
      report.triage.map(
        (t) =>
          `${t.principle}${where(t)}: ${t.consumers.length} consumers reviewed against ${t.change === undefined ? "older" : "other"} text → openspec-arch triage ${t.principle}${t.change === undefined ? "" : ` --change ${t.change}`}`,
      ),
    );
    section(
      "Suspect",
      pick("suspect").map(
        (r) => `${r.consumer} → ${r.dependency}${where(r)} (${[r.dependencyChanged === true ? "dependency changed" : "", r.consumerChanged === true ? "consumer changed" : ""].filter((x) => x !== "").join(", ")})`,
      ),
    );
    section("Escalated", pick("escalated").map((r) => `${r.consumer} → ${r.dependency}${where(r)}: ${r.record?.reason ?? ""}`));
    section("Deferred", pick("deferred").map((r) => `${r.consumer} → ${r.dependency}${where(r)} (bead ${r.record?.obligation ?? "?"})`));
    section("Unverifiable", pick("unverifiable").map((r) => `${r.consumer} → ${r.dependency}${where(r)} (normalizer ${r.record?.normalizer})`));
    section("Indirect impact", report.indirect.map((i) => `${i.path.join(" → ")}${where(i)}`));
    const unreviewed = pick("unreviewed");
    const consumers = new Set(unreviewed.map((r) => r.consumer));
    lines.push(`Unreviewed: ${unreviewed.length} relationships in ${consumers.size} consumers${all || unreviewed.length === 0 ? "" : " (--all lists them)"}`);
    if (all) lines.push(...unreviewed.map((r) => `  ${r.consumer} → ${r.dependency}${where(r)}`));
    if (report.cycles.length > 0) section("Dependency cycles", report.cycles.map((c) => [...c, c[0]].join(" → ")));
    emit(
      io.stdout,
      {
        data: {
          relationships: report.relationships,
          triage: report.triage,
          indirect: report.indirect,
          cycles: report.cycles,
          unaccepted: [
            ...unaccepted.map((u) => ({ id: u.id, path: u.doc.path, authority: u.authority.kind, ...(u.authority.kind === "unaccepted" ? { reason: u.authority.reason } : {}) })),
            ...authority.removed.map((r) => ({ id: r.id, path: null, authority: "unaccepted", reason: "removed" })),
          ],
          overlays: authority.overlays,
          editorial: editorial.map((e) => ({ id: e.id, entries: e.entries })),
          integrations: setup,
        },
        text: [...lines, "", ...renderIntegrations(setup)].join("\n"),
      },
      json,
    );
    return ExitCode.Ok;
  },
};
