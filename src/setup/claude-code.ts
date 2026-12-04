/**
 * `openspec-arch init --adapter claude-code` (design D11; spec:
 * harness-adapters, accept permission rule): the adapter's hooks and a
 * permission rules that make `openspec-arch accept` and `openspec-arch maintain --apply` ask the user, merged into
 * `.claude/settings.json`. Every other hook and setting is kept; our own
 * entries are recognized by their command and replaced, never duplicated.
 */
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
interface HookEntry {
  type?: string;
  command?: string;
}
interface HookGroup {
  matcher?: string;
  hooks?: HookEntry[];
}

const isOurs = (h: unknown): boolean => h !== null && typeof h === "object" && typeof (h as HookEntry).command === "string" && (h as HookEntry).command!.startsWith(HOOK_COMMAND);

/** Settings text with the adapter merged in, or a refusal when the file can't be read as settings. */
export function mergeClaudeSettings(text: string | undefined): { text: string } | { refused: string } {
  let settings: Json = {};
  if (text !== undefined && text.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { refused: "it is not a JSON object" };
      settings = parsed as Json;
    } catch (error) {
      return { refused: `it is not valid JSON (${error instanceof Error ? error.message : String(error)}); fix it first` };
    }
  }
  const hooks = (settings["hooks"] ?? {}) as Record<string, unknown>;
  if (typeof hooks !== "object" || Array.isArray(hooks)) return { refused: "its 'hooks' is not an object" };
  for (const [event, matcher] of Object.entries(OURS)) {
    const existing = hooks[event] ?? [];
    if (!Array.isArray(existing)) return { refused: `its 'hooks.${event}' is not a list` };
    // Drop our earlier entries (and groups left empty by that); keep everything else as it is.
    const kept = (existing as unknown[]).flatMap((entry) => {
      // Entries that aren't hook groups are kept as they are.
      if (entry === null || typeof entry !== "object" || !Array.isArray((entry as HookGroup).hooks)) return [entry];
      const g = entry as HookGroup & { hooks: unknown[] };
      if (!g.hooks.some(isOurs)) return [g];
      const rest = g.hooks.filter((h) => !isOurs(h));
      return rest.length === 0 ? [] : [{ ...g, hooks: rest }];
    });
    const ours: Json = { ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command: `${HOOK_COMMAND} ${event}`, timeout: HOOK_TIMEOUT_S }] };
    hooks[event] = [...kept, ours];
  }
  settings["hooks"] = hooks;
  const permissions = (settings["permissions"] ?? {}) as Json;
  if (typeof permissions !== "object" || Array.isArray(permissions)) return { refused: "its 'permissions' is not an object" };
  const ask = permissions["ask"] ?? [];
  if (!Array.isArray(ask)) return { refused: "its 'permissions.ask' is not a list" };
  const missing = ASK_RULES.filter((rule) => !ask.includes(rule));
  if (missing.length > 0) permissions["ask"] = [...ask, ...missing];
  settings["permissions"] = permissions;
  return { text: `${JSON.stringify(settings, null, 2)}\n` };
}
