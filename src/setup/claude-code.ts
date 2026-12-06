/**
 * `openspec-arch init --adapter claude-code` (design D11; spec:
 * harness-adapters, accept permission rule): the adapter's hooks and a
 * permission rules that make `openspec-arch accept` and `openspec-arch maintain --apply` ask the user, merged into
 * `.claude/settings.json`. Every other hook and setting is kept; our own
 * entries are recognized by their command and replaced, never duplicated.
 */
import { mergeHookGroups, readJsonObject } from "./hook-groups.js";

export const SETTINGS_PATH = ".claude/settings.json";
export const HOOK_COMMAND = "openspec-arch hook claude-code";
export const ACCEPT_RULE = "Bash(openspec-arch accept:*)";
/** Maintenance writes beads and dependencies; the dry run is the default, so applying asks. */
export const MAINTAIN_APPLY_RULE = "Bash(openspec-arch maintain --apply:*)";
const ASK_RULES = [ACCEPT_RULE, MAINTAIN_APPLY_RULE];
/** Seconds Claude Code waits for a hook before giving up on it. */
export const HOOK_TIMEOUT_S = 30;

const OURS: Record<string, string | undefined> = { SessionStart: undefined, PreToolUse: "Bash", PostToolUse: "Read|Grep|Bash" };

type Json = Record<string, unknown>;

/** Settings text with the adapter merged in, or a refusal when the file can't be read as settings. */
export function mergeClaudeSettings(text: string | undefined): { text: string } | { refused: string } {
  const read = readJsonObject(text);
  if ("refused" in read) return read;
  const settings: Json = read.value;
  const hooks = (settings["hooks"] ?? {}) as Record<string, unknown>;
  if (typeof hooks !== "object" || Array.isArray(hooks)) return { refused: "its 'hooks' is not an object" };
  const merged = mergeHookGroups(hooks, OURS, HOOK_COMMAND, HOOK_TIMEOUT_S);
  if ("refused" in merged) return merged;
  settings["hooks"] = merged.hooks;
  const permissions = (settings["permissions"] ?? {}) as Json;
  if (typeof permissions !== "object" || Array.isArray(permissions)) return { refused: "its 'permissions' is not an object" };
  const ask = permissions["ask"] ?? [];
  if (!Array.isArray(ask)) return { refused: "its 'permissions.ask' is not a list" };
  const missing = ASK_RULES.filter((rule) => !ask.includes(rule));
  if (missing.length > 0) permissions["ask"] = [...ask, ...missing];
  settings["permissions"] = permissions;
  return { text: `${JSON.stringify(settings, null, 2)}\n` };
}
