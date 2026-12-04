import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { assembleContext, renderContext, type ContextRequest, type Level, type Notice } from "../../context/index.js";
import type { Bead } from "../../integrations/beads/index.js";
import { beadReferences, type BeadReference } from "../../maintenance/baselines.js";
import { indexOf, prime, renderIndex, renderSearch, searchArchitecture } from "../../context/navigation.js";
import { changeOfPath, parseSearchOutput } from "../../context/paths.js";
import { compactSession, readLedger, updateLedger, validSession } from "../../context/session.js";
import { findProjectRoot, loadProject, type Project } from "../../model/project.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command, Io } from "../types.js";

type Values = Record<string, string | boolean | string[] | undefined>;

function parse(io: Io, command: Command, args: string[], options: NonNullable<ParseArgsConfig["options"]>): { values: Values; positionals: string[] } | undefined {
  try {
    const parsed = parseArgs({ args, options: { ...options, json: { type: "boolean" } }, allowPositionals: true });
    return { values: parsed.values as Values, positionals: parsed.positionals };
  } catch (error) {
    io.stderr.write(`openspec-arch ${command.name}: ${error instanceof Error ? error.message : String(error)}\nUsage: ${command.usage}\n`);
    return undefined;
  }
}

/** Load the project; bead data (read live through bd, which costs a process) only when the command needs it. */
async function open(io: Io, name: string, beads = true): Promise<Project | undefined> {
  const root = findProjectRoot(io.cwd);
  if (root === undefined) {
    io.stderr.write(`openspec-arch ${name}: no OpenSpec project (openspec/ directory) found here or above\n`);
    return undefined;
  }
  return loadProject(root, { env: io.env, ...(beads ? {} : { beads: false }) });
}

const isActiveChange = (project: Project, change: string): boolean => project.architecture.overlays.has(change) || project.specs.deltas.has(change);

/** The session: `--session`, else `OPENSPEC_ARCH_SESSION`. */
function sessionOf(io: Io, values: Values, name: string): string | undefined | false {
  const session = (values["session"] as string | undefined) ?? io.env["OPENSPEC_ARCH_SESSION"];
  if (session === undefined || session === "") return undefined;
  if (!validSession(session)) {
    io.stderr.write(`openspec-arch ${name}: '${session}' is not a usable session ID (letters, digits, '.', '_' and '-')\n`);
    return false;
  }
  return session;
}

/** A path as given (relative to where the command runs) as a repository path, if it is inside the project. */
function projectPath(io: Io, root: string, path: string): string | undefined {
  const rel = relative(root, isAbsolute(path) ? path : resolve(io.cwd, path)).split("\\").join("/");
  return rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? undefined : rel;
}

const CONTEXT_HELP = `Gives the governing text work depends on: the target's, the principles', its
ancestors', and that of its governing dependencies, closest first. Notices
(unaccepted text, open reviews, triage, other changes' proposals) come first.
Content is added whole slice by whole slice within the budget; anything
mandatory that doesn't fit is listed under "Omitted (mandatory)" with the
command to fetch it, and the exit code is 3 (0 with --allow-incomplete).

Targets: IDs (or --ids a,b), --change <c> alone (the change's overlays and
open tasks), --bead <id>, --spec <capability>, --file <path> --lines <from>:<to>
(a read), or --search-output <file|-> (grep -n style output).

Levels: --index (navigation), --contract (default), --full (adds the targets'
complete text). Supporting references are listed by ID and size only.

--session <id> (or OPENSPEC_ARCH_SESSION) makes --file and --search-output
skip governing text the session was already shown, unchanged.`;

/** Notices for references a bead cites whose governing text differs from the bead's baseline (spec: architecture-maintenance, bead context and freshness). */
function beadNotices(refs: BeadReference[], bead: string, change?: string): Notice[] {
  const review = `openspec-arch review --bead ${bead}${change === undefined ? "" : ` --change ${change}`}`;
  return refs.flatMap((r): Notice[] => {
    if (r.status === "current") return [];
    if (r.status === "no-baseline") return [{ type: "bead-baseline", message: `bead ${bead} has no baseline for '${r.ref}' (${r.reason ?? ""}); check it against the text below`, command: review }];
    const diff = r.commit === undefined ? "" : `git diff ${r.commit.slice(0, 12)} -- ${r.path ?? "openspec/specs"}; then `;
    return [{ type: "bead-baseline", message: `'${r.ref}' changed since bead ${bead} was ${r.source === "reviewed" ? "reviewed against it" : "written"}: ${r.reason ?? ""}`, command: `${diff}${review}` }];
  });
}

export const contextCommand: Command = {
  name: "context",
  summary: "Give the governing text that work on IDs, a change, a bead, a spec or a file range depends on",
  usage:
    "openspec-arch context [<id>…] [--ids <id,…>] [--change <c>] [--bead <id>] [--spec <capability>] [--file <path> --lines <from>:<to>] [--search-output <file|->] [--index|--contract|--full] [--budget <tokens>] [--session <id>] [--allow-incomplete] [--notices]",
  help: CONTEXT_HELP,
  async run(args, io) {
    const parsed = parse(io, this, args, {
      ids: { type: "string", multiple: true },
      change: { type: "string" },
      bead: { type: "string" },
      spec: { type: "string" },
      file: { type: "string" },
      lines: { type: "string" },
      "search-output": { type: "string" },
      index: { type: "boolean" },
      contract: { type: "boolean" },
      full: { type: "boolean" },
      budget: { type: "string" },
      session: { type: "string" },
      "allow-incomplete": { type: "boolean" },
      notices: { type: "boolean" },
    });
    if (parsed === undefined) return ExitCode.Usage;
    const { values, positionals } = parsed;
    const usage = (message: string): ExitCode => {
      io.stderr.write(`openspec-arch context: ${message}\nUsage: ${this.usage}\n`);
      return ExitCode.Usage;
    };
    const ids = [...positionals, ...((values["ids"] as string[] | undefined) ?? []).flatMap((v) => v.split(",")).map((x) => x.trim()).filter((x) => x !== "")];
    const modes = [ids.length > 0, values["bead"] !== undefined, values["spec"] !== undefined, values["file"] !== undefined, values["search-output"] !== undefined].filter(Boolean).length;
    if (modes > 1) return usage("give one of: IDs, --bead, --spec, --file or --search-output");
    if (modes === 0 && values["change"] === undefined) return usage("nothing to give context for");
    if ((values["file"] === undefined) !== (values["lines"] === undefined)) return usage("--file and --lines go together");
    const levels = (["index", "contract", "full"] as const).filter((l) => values[l] === true);
    if (levels.length > 1) return usage("give at most one of --index, --contract and --full");
    let budget: number | undefined;
    if (values["budget"] !== undefined) {
      budget = Number(values["budget"]);
      if (!Number.isInteger(budget) || budget < 1) return usage("--budget must be a positive whole number of tokens");
    }
    const session = sessionOf(io, values, "context");
    if (session === false) return ExitCode.Usage;

    // Only --bead needs bead data; the rest of context is architecture and specs.
    const project = await open(io, "context", values["bead"] !== undefined);
    if (project === undefined) return ExitCode.Usage;
    const request: ContextRequest = { level: (levels[0] ?? "contract") as Level };
    if (budget !== undefined) request.budget = budget;
    let change = values["change"] as string | undefined;
    // Baselines are computed once the effective change is known (--change, a path, or the session's selection).
    let beadToCheck: Bead | undefined;
    if (ids.length > 0) request.ids = ids;
    if (values["bead"] !== undefined) {
      if (project.references.coverage.beads.kind !== "ok") {
        io.stderr.write(`openspec-arch context: beads could not be read (${project.references.coverage.beads.reason}); bead context needs them\n`);
        return ExitCode.IncompleteContext;
      }
      request.bead = values["bead"] as string;
      const bead = project.beads.kind === "ok" ? project.beads.beads.find((b) => b.id === request.bead) : undefined;
      if (bead === undefined) {
        io.stderr.write(`openspec-arch context: bd has no bead '${request.bead}'\n`);
        return ExitCode.Findings;
      }
      beadToCheck = bead;
    }
    if (values["spec"] !== undefined) request.spec = (values["spec"] as string).replace(/^§?spec:/, "");
    const hook = values["file"] !== undefined || values["search-output"] !== undefined;
    if (values["file"] !== undefined) {
      const m = /^(\d+):(\d+)$/.exec(values["lines"] as string);
      if (m === null || Number(m[1]) < 1 || Number(m[2]) < Number(m[1])) return usage("--lines takes <from>:<to>, 1-based, from ≤ to");
      const path = projectPath(io, project.root, values["file"] as string);
      if (path === undefined) return usage(`'${values["file"]}' is outside the project`);
      request.file = { path, from: Number(m[1]), to: Number(m[2]) };
      // A file inside a change makes that change the active one.
      if (change === undefined) change = changeOfPath(path);
    }
    if (values["search-output"] !== undefined) {
      const source = values["search-output"] as string;
      let text: string;
      try {
        text = source === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(io.cwd, source), "utf8");
      } catch (error) {
        return usage(`could not read '${source}': ${error instanceof Error ? error.message : String(error)}`);
      }
      request.hits = parseSearchOutput(text, (p) => existsSync(isAbsolute(p) ? p : resolve(io.cwd, p))).flatMap((h) => {
        const path = projectPath(io, project.root, h.path);
        return path === undefined ? [] : [{ path, line: h.line }];
      });
      // Hits inside one change make it the active change; hits in several leave the choice to --change.
      const changes = [...new Set(request.hits.map((h) => changeOfPath(h.path)).filter((c): c is string => c !== undefined))];
      if (change === undefined && changes.length === 1) change = changes[0];
    }
    const ledger = session === undefined ? undefined : readLedger(project.root, session);
    if (change === undefined && ledger?.change !== undefined && isActiveChange(project, ledger.change)) change = ledger.change;
    if (change !== undefined && !isActiveChange(project, change)) return usage(`'${change}' is not an active change`);
    if (change !== undefined) request.change = change;
    if (beadToCheck !== undefined) request.extraNotices = beadNotices(await beadReferences(project, beadToCheck, undefined, change), beadToCheck.id, change);
    // Session deduplication applies to reads and searches, the calls hooks make.
    if (hook && ledger !== undefined) request.shown = new Map(Object.entries(ledger.shown));
    if (values["notices"] === true) request.budget = Number.MAX_SAFE_INTEGER;

    const result = assembleContext(project, request);
    if (values["notices"] === true) {
      const lines = result.notices.length === 0 ? ["No notices."] : [`Notices (${result.notices.length}):`, ...result.notices.map((n) => `  ${n.type.padEnd(18)} ${n.message} → ${n.command}`)];
      emit(io.stdout, { data: { notices: result.notices }, text: lines.join("\n") }, values["json"] === true);
      return ExitCode.Ok;
    }
    if (hook && session !== undefined) {
      // Under the session's lock, so a concurrent call's entries (or a `use`) aren't lost.
      updateLedger(project.root, session, (current) => {
        for (const it of result.items) if (it.fingerprint !== undefined && it.role !== "full") current.shown[it.id] = it.fingerprint;
        return current;
      });
    }
    if (values["json"] === true) io.stdout.write(`${JSON.stringify({ version: 1, ...result }, null, 2)}\n`);
    else io.stdout.write(renderContext(result));
    if (result.notFound.length > 0) return ExitCode.Findings;
    if (!result.complete && values["allow-incomplete"] !== true) return ExitCode.IncompleteContext;
    return ExitCode.Ok;
  },
};

export const indexCommand: Command = {
  name: "index",
  summary: "List top-level areas, or an area and its direct children",
  usage: "openspec-arch index [<area>] [--change <c>]",
  async run(args, io) {
    const parsed = parse(io, this, args, { change: { type: "string" } });
    if (parsed === undefined) return ExitCode.Usage;
    if (parsed.positionals.length > 1) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const project = await open(io, "index");
    if (project === undefined) return ExitCode.Usage;
    const change = parsed.values["change"] as string | undefined;
    if (change !== undefined && !isActiveChange(project, change)) {
      io.stderr.write(`openspec-arch index: '${change}' is not an active change\n`);
      return ExitCode.Usage;
    }
    const result = indexOf(project, parsed.positionals[0], change);
    if ("notFound" in result) {
      io.stderr.write(`openspec-arch index: '${result.notFound}' is not declared${change === undefined ? " in accepted architecture" : ` in change ${change}'s view`}\n`);
      return ExitCode.Findings;
    }
    emit(io.stdout, { data: result, text: renderIndex(result).trimEnd() }, parsed.values["json"] === true);
    return ExitCode.Ok;
  },
};

export const searchCommand: Command = {
  name: "search",
  summary: "Find IDs whose text matches words; rank never confers authority",
  usage: "openspec-arch search <words>… [--change <c>]",
  async run(args, io) {
    const parsed = parse(io, this, args, { change: { type: "string" } });
    if (parsed === undefined) return ExitCode.Usage;
    const query = parsed.positionals.join(" ").trim();
    if (query === "") {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const project = await open(io, "search");
    if (project === undefined) return ExitCode.Usage;
    const change = parsed.values["change"] as string | undefined;
    if (change !== undefined && !isActiveChange(project, change)) {
      io.stderr.write(`openspec-arch search: '${change}' is not an active change\n`);
      return ExitCode.Usage;
    }
    const hits = searchArchitecture(project, query, change);
    emit(io.stdout, { data: { query, hits }, text: renderSearch(query, hits).trimEnd() }, parsed.values["json"] === true);
    return hits.length === 0 ? ExitCode.Findings : ExitCode.Ok;
  },
};

export const primeCommand: Command = {
  name: "prime",
  summary: "Session-start orientation: areas, principles, active change, obligations",
  usage: "openspec-arch prime [--change <c>] [--session <id>] [--budget <tokens>]",
  async run(args, io) {
    const parsed = parse(io, this, args, { change: { type: "string" }, session: { type: "string" }, budget: { type: "string" } });
    if (parsed === undefined) return ExitCode.Usage;
    const session = sessionOf(io, parsed.values, "prime");
    if (session === false) return ExitCode.Usage;
    let budget: number | undefined;
    if (parsed.values["budget"] !== undefined) {
      budget = Number(parsed.values["budget"]);
      if (!Number.isInteger(budget) || budget < 1) {
        io.stderr.write("openspec-arch prime: --budget must be a positive whole number of tokens\n");
        return ExitCode.Usage;
      }
    }
    const project = await open(io, "prime");
    if (project === undefined) return ExitCode.Usage;
    let change = parsed.values["change"] as string | undefined;
    if (change === undefined && session !== undefined) change = readLedger(project.root, session).change;
    if (change !== undefined && !isActiveChange(project, change)) change = undefined;
    const result = prime(project, { ...(change === undefined ? {} : { change }), ...(budget === undefined ? {} : { budget }) });
    emit(io.stdout, { data: result.data, text: result.text.trimEnd() }, parsed.values["json"] === true);
    return ExitCode.Ok;
  },
};

export const useCommand: Command = {
  name: "use",
  summary: "Select the active change for a session",
  usage: "openspec-arch use [<change> | --clear] --session <id>",
  help: "Context calls with the same --session (or OPENSPEC_ARCH_SESSION) resolve in the selected change's view unless given another. Without a change, shows the selection.",
  async run(args, io) {
    const parsed = parse(io, this, args, { session: { type: "string" }, clear: { type: "boolean" } });
    if (parsed === undefined) return ExitCode.Usage;
    const session = sessionOf(io, parsed.values, "use");
    if (session === false) return ExitCode.Usage;
    if (session === undefined || parsed.positionals.length > 1 || (parsed.values["clear"] === true && parsed.positionals.length > 0)) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = findProjectRoot(io.cwd);
    if (root === undefined) {
      io.stderr.write("openspec-arch use: no OpenSpec project (openspec/ directory) found here or above\n");
      return ExitCode.Usage;
    }
    const ledger = readLedger(root, session);
    const change = parsed.positionals[0];
    if (change === undefined && parsed.values["clear"] !== true) {
      emit(io.stdout, { data: { session, change: ledger.change ?? null }, text: ledger.change === undefined ? "No change selected." : `Active change: ${ledger.change}` }, parsed.values["json"] === true);
      return ExitCode.Ok;
    }
    if (change !== undefined) {
      const project = await loadProject(root, { beads: false });
      if (!isActiveChange(project, change)) {
        io.stderr.write(`openspec-arch use: '${change}' is not an active change\n`);
        return ExitCode.Usage;
      }
    }
    const updated = updateLedger(root, session, (current) => {
      const next = { ...current };
      if (change !== undefined) next.change = change;
      else delete next.change;
      return next;
    });
    if (updated === undefined) {
      io.stderr.write(`openspec-arch use: session ${session}'s ledger is busy; nothing was changed, try again\n`);
      return ExitCode.Findings;
    }
    emit(io.stdout, { data: { session, change: updated.change ?? null }, text: updated.change === undefined ? "Cleared the active change." : `Active change: ${updated.change}` }, parsed.values["json"] === true);
    return ExitCode.Ok;
  },
};

export const sessionCommand: Command = {
  name: "session",
  summary: "Show a session's ledger, or forget what it was shown after compaction",
  usage: "openspec-arch session <id> [--compacted]",
  async run(args, io) {
    const parsed = parse(io, this, args, { compacted: { type: "boolean" } });
    if (parsed === undefined) return ExitCode.Usage;
    const session = parsed.positionals[0];
    if (session === undefined || parsed.positionals.length > 1 || !validSession(session)) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    const root = findProjectRoot(io.cwd);
    if (root === undefined) {
      io.stderr.write("openspec-arch session: no OpenSpec project (openspec/ directory) found here or above\n");
      return ExitCode.Usage;
    }
    if (parsed.values["compacted"] === true) {
      if (!compactSession(root, session)) {
        io.stderr.write(`openspec-arch session: session ${session}'s ledger is busy; nothing was changed, try again\n`);
        return ExitCode.Findings;
      }
      emit(io.stdout, { data: { session, compacted: true }, text: `Session ${session}: governing text will be shown again.` }, parsed.values["json"] === true);
      return ExitCode.Ok;
    }
    const ledger = readLedger(root, session);
    const shown = Object.keys(ledger.shown).sort();
    emit(
      io.stdout,
      { data: ledger, text: `Session ${session}: ${ledger.change === undefined ? "no change selected" : `change ${ledger.change}`}; shown ${shown.length} governing texts${shown.length === 0 ? "" : `: ${shown.join(", ")}`}.` },
      parsed.values["json"] === true,
    );
    return ExitCode.Ok;
  },
};
