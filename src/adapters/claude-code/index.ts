/**
 * The Claude Code adapter (spec: harness-adapters, Claude Code adapter events). One entry,
 * `openspec-arch hook claude-code <event>`, reads Claude Code's hook payload, turns it into a core event
 * and writes the core's result in Claude Code's format; all policy is in the core (`../core.ts`, §core).
 * Payload fields are the ones captured from Claude Code 2.1.263 (docs/adapters/claude-code.md).
 *
 * | Event | Core event |
 * |---|---|
 * | SessionStart | session start, with `source` |
 * | PreToolUse Bash | before shell |
 * | PostToolUse Read | after read, for the lines read |
 * | PostToolUse Grep | after search |
 * | PostToolUse Bash | after shell, with `stdout` |
 */
import { hookSpecificOutput, runEvent, type CoreEvent, type CoreOptions } from "../core.js";

export { writesBead } from "../shell.js";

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

export type HookOptions = CoreOptions;

export const EVENTS = ["SessionStart", "PreToolUse", "PostToolUse"] as const;
export type HookEvent = (typeof EVENTS)[number];

/** The version of Claude Code whose payloads this adapter was built and tested against. */
export const CHECKED_AGAINST = "2.1.263";

const drift = (tool: string, fields: string): CoreEvent => ({ kind: "payload-drift", harness: "Claude Code", checkedAgainst: CHECKED_AGAINST, tool, fields });

/** The core event for a Claude Code hook, or undefined when the hook has nothing to do. */
export function claudeCodeEvent(event: string, payload: HookPayload): CoreEvent | undefined {
  if (event === "SessionStart") return { kind: "session-start", ...(payload.source === undefined ? {} : { source: payload.source }) };
  const tool = payload.tool_name;
  const input = payload.tool_input ?? {};
  const command = typeof input["command"] === "string" ? input["command"] : "";
  if (event === "PreToolUse") return tool === "Bash" ? { kind: "before-shell", command } : undefined;
  if (event !== "PostToolUse") return undefined;
  const response = payload.tool_response ?? {};
  if (tool === "Read") {
    if (typeof input["file_path"] !== "string") return drift("Read", "tool_input.file_path");
    const file = (response["file"] ?? {}) as { startLine?: number; numLines?: number };
    const offset = typeof input["offset"] === "number" ? input["offset"] : 1;
    // Lines read: as reported, else as requested, else to the end of the file.
    const count = file.numLines ?? (typeof input["limit"] === "number" ? input["limit"] : undefined);
    return { kind: "after-read", path: input["file_path"], from: file.startLine ?? offset, ...(count === undefined ? {} : { count }) };
  }
  if (tool === "Grep") {
    if (!["content", "filenames", "numFiles", "mode"].some((k) => k in response)) return drift("Grep", "tool_response.content or filenames");
    const filenames = Array.isArray(response["filenames"]) ? response["filenames"].filter((f): f is string => typeof f === "string") : undefined;
    return {
      kind: "after-search",
      ...(typeof response["content"] === "string" ? { output: response["content"] } : {}),
      ...(filenames === undefined ? {} : { filenames }),
    };
  }
  if (tool === "Bash") {
    if (!("stdout" in response) && !("stderr" in response)) return drift("Bash", "tool_response.stdout");
    return { kind: "after-shell", command, output: typeof response["stdout"] === "string" ? response["stdout"] : "" };
  }
  return undefined;
}

/** Run one hook. Never throws: failures become a note, or nothing before a tool runs. */
export async function runHook(event: string, payload: HookPayload, options: HookOptions = {}): Promise<HookOutput> {
  const coreEvent = claudeCodeEvent(event, payload);
  if (coreEvent === undefined) return undefined;
  const result = await runEvent({ event: coreEvent, cwd: payload.cwd ?? process.cwd(), ...(payload.session_id === undefined ? {} : { session: payload.session_id }) }, options);
  return hookSpecificOutput(event, result);
}
