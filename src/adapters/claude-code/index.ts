/**
 * The Claude Code adapter (design D11; spec: harness-adapters). One entry,
 * `openspec-arch hook claude-code <event>`, reads the hook's JSON payload
 * and calls the same in-process functions as the CLI commands; it parses no
 * architecture and makes no policy of its own. Payload fields are the ones
 * captured from Claude Code 2.1.263 (docs/adapters/claude-code.md).
 *
 * | Event | Action |
 * |---|---|
 * | SessionStart (startup, resume) | `prime` |
 * | SessionStart (compact, clear) | `session --compacted`, then `prime` |
 * | PostToolUse Read | `context --file … --lines …` for architecture files |
 * | PostToolUse Grep, Bash | search context from `path:line:` output |
 * | PreToolUse Bash (`bd create`/`bd update`) | block once with cited governing text the session hasn't seen |
 * | PostToolUse Bash (`bd create`/`bd update`) | cited IDs that don't resolve; the text, when blocking is off |
 *
 * A failure never blocks the tool call: it becomes a note in the agent's
 * context (or, before a tool runs, nothing at all).
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { assembleContext, renderContext, type ContextRequest, type ContextResult } from "../../context/index.js";
import { prime } from "../../context/navigation.js";
import { changeOfPath, parseSearchOutput } from "../../context/paths.js";
import { compactSession, readLedger, updateLedger, validSession } from "../../context/session.js";
import { findProjectRoot, loadProject, type Project } from "../../model/project.js";
import { citationsInText } from "../../references/index.js";

/** What the hook writes to stdout, as Claude Code reads it; undefined writes nothing. */
export type HookOutput = Record<string, unknown> | undefined;

export interface HookPayload {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  source?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: Record<string, unknown>;
}

export interface HookOptions {
  /** After this, the work is abandoned and a note returned instead (default 10 s). */
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** Replaces the project loader (tests). */
  load?: (root: string) => Promise<Project>;
}

export const EVENTS = ["SessionStart", "PreToolUse", "PostToolUse"] as const;
export type HookEvent = (typeof EVENTS)[number];

const DEFAULT_TIMEOUT_MS = 10_000;

const ARCHITECTURE_FILE = /^openspec\/(architecture|changes\/[^/]+\/architecture)\/.+\.md$/;
/**
 * Whether a shell command runs `bd create` or `bd update` (and not merely mentions it). The command is
 * split into simple commands at `;`, `&`, `|`, `(`, `)` and newlines outside quotes; one whose first word
 * is `bd` (or a path ending in `/bd`) writes a bead when its subcommand, after any global flags, is
 * `create` or `update`.
 */
export function writesBead(command: string): boolean {
  const commands: string[][] = [[]];
  let word = "";
  let quote: string | undefined;
  let inWord = false;
  const end = (): void => {
    if (inWord) commands.at(-1)!.push(word);
    word = "";
    inWord = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote !== undefined) {
      if (c === quote) quote = undefined;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
      inWord = true;
    } else if (/[;&|()\n]/.test(c)) {
      end();
      commands.push([]);
    } else if (/\s/.test(c)) {
      end();
    } else {
      word += c;
      inWord = true;
    }
  }
  end();
  return commands.some((words) => {
    // Environment assignments may precede the command.
    let i = 0;
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) i++;
    if (words[i] !== "bd" && !words[i]?.endsWith("/bd")) return false;
    for (i++; i < words.length; i++) {
      const w = words[i]!;
      if (w === "create" || w === "update") return true;
      if (!w.startsWith("-")) {
        // A word right after a flag without `=` may be that flag's value (`--actor me`); otherwise it is the subcommand.
        const previous = words[i - 1]!;
        if (previous.startsWith("--") && !previous.includes("=")) continue;
        return false;
      }
    }
    return false;
  });
}

const context = (event: string, text: string): HookOutput => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });

/** Whether a result has anything worth adding to the agent's context. */
const worthShowing = (r: ContextResult): boolean => r.items.length > 0 || r.notices.length > 0 || (r.collapsed?.length ?? 0) > 0 || r.omitted.length > 0 || r.notFound.length > 0;

/** Run one hook. Never throws: failures become a note, or nothing before a tool runs. */
export async function runHook(event: string, payload: HookPayload, options: HookOptions = {}): Promise<HookOutput> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    const outcome = await Promise.race([handle(event, payload, options), timeout]);
    if (outcome !== "timeout") return outcome;
    return failure(event, `it took longer than ${Math.round(timeoutMs / 1000)} s`);
  } catch (error) {
    return failure(event, error instanceof Error ? error.message : String(error));
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** A failed hook: a note in the agent's context after the fact; before a tool runs, it runs unhindered. */
function failure(event: string, reason: string): HookOutput {
  if (event === "PreToolUse") return undefined;
  return context(event, `openspec-arch: architecture context could not be loaded (${reason}). If this work relies on architecture, run \`openspec-arch context …\` yourself.`);
}

async function handle(event: string, payload: HookPayload, options: HookOptions): Promise<HookOutput> {
  const cwd = payload.cwd ?? process.cwd();
  const root = findProjectRoot(cwd);
  if (root === undefined) return undefined;
  const session = payload.session_id !== undefined && validSession(payload.session_id) ? payload.session_id : undefined;
  const load = options.load ?? ((r: string) => loadProject(r, { beads: false, ...(options.env === undefined ? {} : { env: options.env }) }));
  const repoPath = (path: string): string | undefined => {
    const rel = relative(root, isAbsolute(path) ? path : resolve(cwd, path)).split("\\").join("/");
    return rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? undefined : rel;
  };

  if (event === "SessionStart") {
    // After compaction (or /clear) the agent has forgotten what it was shown.
    if (session !== undefined && (payload.source === "compact" || payload.source === "clear")) compactSession(root, session);
    const project = await load(root);
    const change = activeChange(project, session === undefined ? undefined : readLedger(root, session).change);
    return context("SessionStart", prime(project, change === undefined ? {} : { change }).text);
  }

  const tool = payload.tool_name;
  const input = payload.tool_input ?? {};
  const command = typeof input["command"] === "string" ? input["command"] : "";

  if (event === "PreToolUse") {
    if (tool !== "Bash" || !writesBead(command)) return undefined;
    // Blocking once needs a session to remember what was shown; without one, the text comes after the write.
    if (session === undefined) return undefined;
    const project = await load(root);
    if (project.config.hooks.beadWrites !== "block") return undefined;
    const result = citedContext(project, root, session, command);
    if (result === undefined || result.items.length === 0) return undefined;
    record(root, session, result);
    const reason = [
      "openspec-arch: this bead cites governing text not yet shown in this session. Check the bead against it, then run the same command again; it will not be blocked a second time.",
      "",
      renderContext(result),
    ].join("\n");
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
  }

  if (event !== "PostToolUse") return undefined;
  const response = payload.tool_response ?? {};

  if (tool === "Read") {
    if (typeof input["file_path"] !== "string") return drift(root, session, "Read", "tool_input.file_path");
    const path = repoPath(input["file_path"]);
    if (path === undefined || !ARCHITECTURE_FILE.test(path)) return undefined;
    const file = (response["file"] ?? {}) as { startLine?: number; numLines?: number; totalLines?: number };
    const offset = typeof input["offset"] === "number" ? input["offset"] : 1;
    const from = file.startLine ?? offset;
    // Lines read: as reported, else as requested, else to the end of the file.
    const count = file.numLines ?? (typeof input["limit"] === "number" ? input["limit"] : lineCount(join(root, path)) - from + 1);
    if (count < 1) return undefined;
    const project = await load(root);
    return show(project, root, session, { file: { path, from, to: from + count - 1 } }, changeOfPath(path));
  }

  if (tool === "Grep" || tool === "Bash") {
    if (tool === "Bash" && writesBead(command)) {
      const project = await load(root);
      return afterBeadWrite(project, root, session, command);
    }
    if (tool === "Grep" && !["content", "filenames", "numFiles", "mode"].some((k) => k in response)) return drift(root, session, "Grep", "tool_response.content or filenames");
    if (tool === "Bash" && !("stdout" in response) && !("stderr" in response)) return drift(root, session, "Bash", "tool_response.stdout");
    const exists = (p: string): boolean => existsSync(isAbsolute(p) ? p : resolve(cwd, p));
    let hits: { path: string; line: number }[] = [];
    if (tool === "Grep") {
      if (typeof response["content"] === "string") hits = parseSearchOutput(response["content"], exists);
      // Files-only results name documents, not lines: the document's own governing text.
      if (Array.isArray(response["filenames"])) for (const f of response["filenames"]) if (typeof f === "string") hits.push({ path: f, line: 1 });
    } else if (typeof response["stdout"] === "string") {
      hits = parseSearchOutput(response["stdout"], exists);
    }
    const inProject = hits.flatMap((h) => {
      const path = repoPath(h.path);
      return path !== undefined && ARCHITECTURE_FILE.test(path) ? [{ path, line: h.line }] : [];
    });
    if (inProject.length === 0) return undefined;
    const changes = [...new Set(inProject.map((h) => changeOfPath(h.path)).filter((c): c is string => c !== undefined))];
    const project = await load(root);
    return show(project, root, session, { hits: inProject }, changes.length === 1 ? changes[0] : undefined);
  }
  return undefined;
}

function lineCount(path: string): number {
  try {
    return readFileSync(path, "utf8").split("\n").length;
  } catch {
    return 0;
  }
}

/** The version of Claude Code whose payloads this adapter was built and tested against. */
export const CHECKED_AGAINST = "2.1.263";

/**
 * A payload without the fields the adapter reads: Claude Code changed its hook payloads. Rather than
 * skipping silently, say so, once per tool per session, so the change is noticed.
 */
function drift(root: string, session: string | undefined, tool: string, fields: string): HookOutput {
  const key = `!payload-drift:${tool}`;
  if (session !== undefined) {
    if (readLedger(root, session).shown[key] !== undefined) return undefined;
    updateLedger(root, session, (ledger) => ({ ...ledger, shown: { ...ledger.shown, [key]: "noted" } }));
  }
  return context(
    "PostToolUse",
    `openspec-arch: Claude Code's ${tool} hook payload has no ${fields}, so architecture context was skipped. The adapter was checked against Claude Code ${CHECKED_AGAINST}; this version may need an openspec-arch update. Meanwhile, run \`openspec-arch context …\` yourself.`,
  );
}

/** The active change: one named by a path, else the session's selection, when it is an active change. */
function activeChange(project: Project, ...candidates: (string | undefined)[]): string | undefined {
  for (const c of candidates) if (c !== undefined && (project.architecture.overlays.has(c) || project.specs.deltas.has(c))) return c;
  return undefined;
}

/** Context for a read or search, skipping what the session was shown, recorded in its ledger. */
function show(project: Project, root: string, session: string | undefined, request: ContextRequest, pathChange: string | undefined): HookOutput {
  const ledger = session === undefined ? undefined : readLedger(root, session);
  const change = activeChange(project, pathChange, ledger?.change);
  const result = assembleContext(project, { ...request, ...(change === undefined ? {} : { change }), ...(ledger === undefined ? {} : { shown: new Map(Object.entries(ledger.shown)) }) });
  record(root, session, result);
  if (!worthShowing(result)) {
    return result.shownEarlier.length === 0 ? undefined : context("PostToolUse", `openspec-arch: the governing text of ${result.shownEarlier.join(", ")} was shown earlier in this session and is unchanged.`);
  }
  return context("PostToolUse", renderContext(result));
}

/** The governing text a bead command cites that the session hasn't seen at its current fingerprint. */
function citedContext(project: Project, root: string, session: string | undefined, command: string): ContextResult | undefined {
  const cited = [...new Set(citationsInText(command).map((c) => (c.target.kind === "id" ? c.target.id : `spec:${c.target.ref}`)))];
  if (cited.length === 0) return undefined;
  const ledger = session === undefined ? undefined : readLedger(root, session);
  const change = activeChange(project, ledger?.change);
  return assembleContext(project, { cited, ...(change === undefined ? {} : { change }), ...(ledger === undefined ? {} : { shown: new Map(Object.entries(ledger.shown)) }) });
}

/** After a bead write: cited IDs that don't resolve, and with blocking off, the text the session hasn't seen. */
function afterBeadWrite(project: Project, root: string, session: string | undefined, command: string): HookOutput {
  const result = citedContext(project, root, session, command);
  if (result === undefined) return undefined;
  const parts: string[] = [];
  if (result.notFound.length > 0) {
    parts.push(`openspec-arch: the bead cites ${result.notFound.map((x) => `§${x}`).join(", ")}, which ${result.notFound.length === 1 ? "doesn't" : "don't"} resolve. Fix the citation with \`bd update\`; \`openspec-arch search <words>\` finds IDs.`);
  }
  if ((project.config.hooks.beadWrites === "after" || session === undefined) && result.items.length > 0) {
    record(root, session, result);
    parts.push("openspec-arch: the bead cites this governing text; check the bead against it:", "", renderContext({ ...result, notFound: [] }));
  }
  return parts.length === 0 ? undefined : context("PostToolUse", parts.join("\n"));
}

/** Record in the session's ledger the governing text just shown. */
function record(root: string, session: string | undefined, result: ContextResult): void {
  if (session === undefined) return;
  updateLedger(root, session, (ledger) => {
    for (const it of result.items) if (it.fingerprint !== undefined && it.role !== "full") ledger.shown[it.id] = it.fingerprint;
    return ledger;
  });
}
