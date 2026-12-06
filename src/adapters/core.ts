/**
 * The hook core every harness adapter calls (spec: harness-adapters, shared hook core; §core: one CLI
 * holds all parsing and policy). A translator turns its harness's payload into one of these events and
 * the result back into its harness's output; everything in between is decided here, the same way for
 * every harness.
 *
 * | Event | Result |
 * |---|---|
 * | session start | `prime`; after `compact` or `clear`, the session's ledger is cleared first |
 * | before shell (`bd create`/`bd update`) | deny once with cited governing text the session hasn't seen |
 * | after shell | read context for files a simple read command printed, else search context from its output; after a bead write, cited IDs that don't resolve |
 * | after read | read context for the lines read |
 * | after search | search context for `path:line:` output or file names |
 * | payload drift | a note, once per tool per session, that the harness's payload lacks a field |
 *
 * A failure never blocks the tool (§core.hooks): it becomes a note, or nothing before a tool runs.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { assembleContext, renderContext, type ContextRequest, type ContextResult } from "../context/index.js";
import { prime } from "../context/navigation.js";
import { changeOfPath, parseSearchOutput } from "../context/paths.js";
import { compactSession, readLedger, updateLedger, validSession } from "../context/session.js";
import { findProjectRoot, loadProject, type Project } from "../model/project.js";
import { citationsInText } from "../references/index.js";
import { shellReads, writesBead } from "./shell.js";

export { writesBead } from "./shell.js";

export type CoreEvent =
  | { kind: "session-start"; source?: string }
  | { kind: "before-shell"; command: string }
  | { kind: "after-shell"; command: string; output: string }
  | { kind: "after-read"; path: string; from: number; count?: number }
  | { kind: "after-search"; output?: string; filenames?: string[] }
  | { kind: "payload-drift"; harness: string; checkedAgainst: string; tool: string; fields: string };

export interface CoreInput {
  event: CoreEvent;
  /** The harness's session ID, when it sends one. */
  session?: string;
  /** The directory the harness runs in; the project is found from here. */
  cwd: string;
}

/** Text to add to the agent's context, a reason to deny the tool call, or nothing. */
export type CoreResult = { add: string } | { deny: string } | undefined;

export interface CoreOptions {
  /** After this, the work is abandoned and a note returned instead (default 10 s). */
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** Replaces the project loader (tests). */
  load?: (root: string) => Promise<Project>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

const ARCHITECTURE_FILE = /^openspec\/(architecture|changes\/[^/]+\/architecture)\/.+\.md$/;

/** Run one event. Never throws: failures become a note, or nothing before a tool runs. */
export async function runEvent(input: CoreInput, options: CoreOptions = {}): Promise<CoreResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((done) => {
    timer = setTimeout(() => done("timeout"), timeoutMs);
  });
  try {
    const outcome = await Promise.race([handle(input, options), timeout]);
    if (outcome !== "timeout") return outcome;
    return failure(input.event, `it took longer than ${Math.round(timeoutMs / 1000)} s`);
  } catch (error) {
    return failure(input.event, error instanceof Error ? error.message : String(error));
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** A failed hook: a note in the agent's context after the fact; before a tool runs, it runs unhindered. */
function failure(event: CoreEvent, reason: string): CoreResult {
  if (event.kind === "before-shell") return undefined;
  return { add: `openspec-arch: architecture context could not be loaded (${reason}). If this work relies on architecture, run \`openspec-arch context …\` yourself.` };
}

interface Scope {
  root: string;
  cwd: string;
  session: string | undefined;
  load: () => Promise<Project>;
  /** A path as the harness gave it, repository-relative, or undefined outside the repository. */
  repoPath: (path: string) => string | undefined;
}

async function handle(input: CoreInput, options: CoreOptions): Promise<CoreResult> {
  const cwd = input.cwd;
  const root = findProjectRoot(cwd);
  if (root === undefined) return undefined;
  const session = input.session !== undefined && validSession(input.session) ? input.session : undefined;
  const loader = options.load ?? ((r: string) => loadProject(r, { beads: false, ...(options.env === undefined ? {} : { env: options.env }) }));
  const scope: Scope = {
    root,
    cwd,
    session,
    load: () => loader(root),
    repoPath: (path) => {
      const rel = relative(root, isAbsolute(path) ? path : resolve(cwd, path)).split("\\").join("/");
      return rel === ".." || rel.startsWith("../") || isAbsolute(rel) ? undefined : rel;
    },
  };
  const event = input.event;
  switch (event.kind) {
    case "session-start":
      return sessionStart(scope, event.source);
    case "before-shell":
      return beforeShell(scope, event.command);
    case "after-shell":
      return afterShell(scope, event.command, event.output);
    case "after-read":
      return afterRead(scope, event.path, event.from, event.count);
    case "after-search":
      return afterSearch(scope, event.output, event.filenames);
    case "payload-drift":
      return drift(scope, event);
  }
}

async function sessionStart(scope: Scope, source: string | undefined): Promise<CoreResult> {
  // After compaction (or /clear) the agent has forgotten what it was shown.
  if (scope.session !== undefined && (source === "compact" || source === "clear")) compactSession(scope.root, scope.session);
  const project = await scope.load();
  const change = activeChange(project, scope.session === undefined ? undefined : readLedger(scope.root, scope.session).change);
  return { add: prime(project, change === undefined ? {} : { change }).text };
}

async function beforeShell(scope: Scope, command: string): Promise<CoreResult> {
  if (!writesBead(command)) return undefined;
  // Blocking once needs a session to remember what was shown; without one, the text comes after the write.
  if (scope.session === undefined) return undefined;
  const project = await scope.load();
  if (project.config.hooks.beadWrites !== "block") return undefined;
  const result = citedContext(project, scope, command);
  if (result === undefined || result.items.length === 0) return undefined;
  record(scope, result);
  return {
    deny: [
      "openspec-arch: this bead cites governing text not yet shown in this session. Check the bead against it, then run the same command again; it will not be blocked a second time.",
      "",
      renderContext(result),
    ].join("\n"),
  };
}

async function afterShell(scope: Scope, command: string, output: string): Promise<CoreResult> {
  if (writesBead(command)) return afterBeadWrite(await scope.load(), scope, command);
  // A simple read command: the files and lines it printed. Otherwise its output may be search hits.
  const reads = shellReads(command).flatMap((r) => {
    const path = scope.repoPath(r.path);
    if (path === undefined || !ARCHITECTURE_FILE.test(path)) return [];
    const total = lineCount(join(scope.root, path));
    if (total === 0) return [];
    const to = Math.min(r.to ?? total, total);
    const from = r.last !== undefined ? Math.max(1, total - r.last + 1) : r.from;
    return from > to ? [] : [{ path, from, to }];
  });
  if (reads.length > 0) {
    const project = await scope.load();
    const changes = [...new Set(reads.map((r) => changeOfPath(r.path)).filter((c): c is string => c !== undefined))];
    const [only, ...rest] = reads;
    const request: ContextRequest = only !== undefined && rest.length === 0 ? { file: only } : { files: reads };
    return show(project, scope, request, changes.length === 1 ? changes[0] : undefined);
  }
  return afterSearch(scope, output, undefined);
}

async function afterRead(scope: Scope, given: string, from: number, count: number | undefined): Promise<CoreResult> {
  const path = scope.repoPath(given);
  if (path === undefined || !ARCHITECTURE_FILE.test(path)) return undefined;
  // Lines read: as reported, else to the end of the file.
  const n = count ?? lineCount(join(scope.root, path)) - from + 1;
  if (n < 1) return undefined;
  const project = await scope.load();
  return show(project, scope, { file: { path, from, to: from + n - 1 } }, changeOfPath(path));
}

async function afterSearch(scope: Scope, output: string | undefined, filenames: string[] | undefined): Promise<CoreResult> {
  const exists = (p: string): boolean => existsSync(isAbsolute(p) ? p : resolve(scope.cwd, p));
  const hits: { path: string; line: number }[] = output === undefined ? [] : parseSearchOutput(output, exists);
  // Files-only results name documents, not lines: the document's own governing text.
  for (const f of filenames ?? []) hits.push({ path: f, line: 1 });
  const inProject = hits.flatMap((h) => {
    const path = scope.repoPath(h.path);
    return path !== undefined && ARCHITECTURE_FILE.test(path) ? [{ path, line: h.line }] : [];
  });
  if (inProject.length === 0) return undefined;
  const changes = [...new Set(inProject.map((h) => changeOfPath(h.path)).filter((c): c is string => c !== undefined))];
  const project = await scope.load();
  return show(project, scope, { hits: inProject }, changes.length === 1 ? changes[0] : undefined);
}

function lineCount(path: string): number {
  try {
    return readFileSync(path, "utf8").split("\n").length;
  } catch {
    return 0;
  }
}

/**
 * A payload without the fields the translator reads: the harness changed its hook payloads. Rather than
 * skipping silently, say so, once per tool per session, so the change is noticed (spec: payload drift).
 */
function drift(scope: Scope, event: Extract<CoreEvent, { kind: "payload-drift" }>): CoreResult {
  const key = `!payload-drift:${event.harness}:${event.tool}`;
  if (scope.session !== undefined) {
    if (readLedger(scope.root, scope.session).shown[key] !== undefined) return undefined;
    updateLedger(scope.root, scope.session, (ledger) => ({ ...ledger, shown: { ...ledger.shown, [key]: "noted" } }));
  }
  return {
    add: `openspec-arch: ${event.harness}'s ${event.tool} hook payload has no ${event.fields}, so architecture context was skipped. The adapter was checked against ${event.harness} ${event.checkedAgainst}; this version may need an openspec-arch update. Meanwhile, run \`openspec-arch context …\` yourself.`,
  };
}

/** The active change: one named by a path, else the session's selection, when it is an active change. */
function activeChange(project: Project, ...candidates: (string | undefined)[]): string | undefined {
  for (const c of candidates) if (c !== undefined && (project.architecture.overlays.has(c) || project.specs.deltas.has(c))) return c;
  return undefined;
}

/** Whether a result has anything worth adding to the agent's context. */
const worthShowing = (r: ContextResult): boolean => r.items.length > 0 || r.notices.length > 0 || (r.collapsed?.length ?? 0) > 0 || r.omitted.length > 0 || r.notFound.length > 0;

/** Context for a read or search, skipping what the session was shown, recorded in its ledger. */
function show(project: Project, scope: Scope, request: ContextRequest, pathChange: string | undefined): CoreResult {
  const ledger = scope.session === undefined ? undefined : readLedger(scope.root, scope.session);
  const change = activeChange(project, pathChange, ledger?.change);
  const result = assembleContext(project, { ...request, ...(change === undefined ? {} : { change }), ...(ledger === undefined ? {} : { shown: new Map(Object.entries(ledger.shown)) }) });
  record(scope, result);
  if (!worthShowing(result)) {
    return result.shownEarlier.length === 0 ? undefined : { add: `openspec-arch: the governing text of ${result.shownEarlier.join(", ")} was shown earlier in this session and is unchanged.` };
  }
  return { add: renderContext(result) };
}

/** The governing text a bead command cites that the session hasn't seen at its current fingerprint. */
function citedContext(project: Project, scope: Scope, command: string): ContextResult | undefined {
  const cited = [...new Set(citationsInText(command).map((c) => (c.target.kind === "id" ? c.target.id : `spec:${c.target.ref}`)))];
  if (cited.length === 0) return undefined;
  const ledger = scope.session === undefined ? undefined : readLedger(scope.root, scope.session);
  const change = activeChange(project, ledger?.change);
  return assembleContext(project, { cited, ...(change === undefined ? {} : { change }), ...(ledger === undefined ? {} : { shown: new Map(Object.entries(ledger.shown)) }) });
}

/** After a bead write: cited IDs that don't resolve, and with blocking off, the text the session hasn't seen. */
function afterBeadWrite(project: Project, scope: Scope, command: string): CoreResult {
  const result = citedContext(project, scope, command);
  if (result === undefined) return undefined;
  const parts: string[] = [];
  if (result.notFound.length > 0) {
    parts.push(`openspec-arch: the bead cites ${result.notFound.map((x) => `§${x}`).join(", ")}, which ${result.notFound.length === 1 ? "doesn't" : "don't"} resolve. Fix the citation with \`bd update\`; \`openspec-arch search <words>\` finds IDs.`);
  }
  if ((project.config.hooks.beadWrites === "after" || scope.session === undefined) && result.items.length > 0) {
    record(scope, result);
    parts.push("openspec-arch: the bead cites this governing text; check the bead against it:", "", renderContext({ ...result, notFound: [] }));
  }
  return parts.length === 0 ? undefined : { add: parts.join("\n") };
}

/** Record in the session's ledger the governing text just shown. */
function record(scope: Scope, result: ContextResult): void {
  if (scope.session === undefined) return;
  updateLedger(scope.root, scope.session, (ledger) => {
    for (const it of result.items) if (it.fingerprint !== undefined && it.role !== "full") ledger.shown[it.id] = it.fingerprint;
    return ledger;
  });
}

/**
 * The output format Claude Code and Codex share: added context as `hookSpecificOutput.additionalContext`,
 * a denial as `permissionDecision: "deny"` with its reason.
 */
export function hookSpecificOutput(event: string, result: CoreResult): Record<string, unknown> | undefined {
  if (result === undefined) return undefined;
  if ("deny" in result) return { hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: result.deny } };
  return { hookSpecificOutput: { hookEventName: event, additionalContext: result.add } };
}
