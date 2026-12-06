/**
 * The Codex adapter (spec: harness-adapters, Codex adapter events). One entry,
 * `openspec-arch hook codex <event>`, reads Codex's hook payload, turns it into a core event and writes
 * the core's result in Codex's format, which is Claude Code's (`hookSpecificOutput`); all policy is in
 * the core (`../core.ts`, §core). Payload fields are the ones captured from Codex 0.163.0 and 0.174.0
 * (tests/fixtures/codex, docs/adapters/codex.md).
 *
 * | Event | Core event |
 * |---|---|
 * | SessionStart | session start, with `source` (`startup`, `resume`, `compact`) |
 * | PreToolUse Bash | before shell |
 * | PostToolUse Bash | after shell; `tool_response` is the output as a string |
 *
 * Codex reads files through its shell, so reads arrive as shell commands. A failed command also fires
 * `PostToolUse` (there is no failure event), with the error text as its output.
 */
import { hookSpecificOutput, runEvent, type CoreEvent, type CoreOptions } from "../core.js";

/** What the hook writes to stdout, as Codex reads it; undefined writes nothing. */
export type CodexHookOutput = Record<string, unknown> | undefined;

export interface CodexPayload {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  source?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
}

export const CODEX_EVENTS = ["SessionStart", "PreToolUse", "PostToolUse"] as const;

/** The version of Codex whose payloads this adapter was built and tested against. */
export const CODEX_CHECKED_AGAINST = "0.174.0";

const drift = (tool: string, fields: string): CoreEvent => ({ kind: "payload-drift", harness: "Codex", checkedAgainst: CODEX_CHECKED_AGAINST, tool, fields });

/** The core event for a Codex hook, or undefined when the hook has nothing to do. */
export function codexEvent(event: string, payload: CodexPayload): CoreEvent | undefined {
  if (event === "SessionStart") return { kind: "session-start", ...(payload.source === undefined ? {} : { source: payload.source }) };
  if (payload.tool_name !== "Bash") return undefined;
  const command = payload.tool_input?.["command"];
  if (event === "PreToolUse") return typeof command === "string" ? { kind: "before-shell", command } : undefined;
  if (event !== "PostToolUse") return undefined;
  if (typeof command !== "string") return drift("Bash", "tool_input.command");
  if (typeof payload.tool_response !== "string") return drift("Bash", "tool_response as the command's output");
  return { kind: "after-shell", command, output: payload.tool_response };
}

/** Run one hook. Never throws: failures become a note, or nothing before a tool runs. */
export async function runCodexHook(event: string, payload: CodexPayload, options: CoreOptions = {}): Promise<CodexHookOutput> {
  const coreEvent = codexEvent(event, payload);
  if (coreEvent === undefined) return undefined;
  const result = await runEvent({ event: coreEvent, cwd: payload.cwd ?? process.cwd(), ...(payload.session_id === undefined ? {} : { session: payload.session_id }) }, options);
  return hookSpecificOutput(event, result);
}
