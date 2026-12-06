/**
 * `openspec-arch init --adapter codex` (spec: harness-adapters, Codex adapter events): the adapter's hooks
 * merged into `.codex/hooks.json`. Every other hook is kept; our entries are recognized by their command and
 * replaced, never duplicated. The command strings stay the same across versions, since Codex asks the user
 * to trust a hook again when its command changes.
 */
import { mergeHookGroups, readJsonObject } from "./hook-groups.js";

export const CODEX_HOOKS_PATH = ".codex/hooks.json";
export const CODEX_HOOK_COMMAND = "openspec-arch hook codex";
/** Seconds Codex waits for a hook before giving up on it. */
export const CODEX_HOOK_TIMEOUT_S = 30;

/** Codex's shell tool is `Bash` (captured from Codex 0.174.0); session start needs no matcher. */
const OURS: Record<string, string | undefined> = { SessionStart: undefined, PreToolUse: "Bash", PostToolUse: "Bash" };

/**
 * Labels Codex shows for each hook, in its trust panel and while the hook runs. Like the commands, they stay
 * the same across versions.
 */
const LABELS: Record<string, Record<string, unknown>> = {
  SessionStart: { statusMessage: "openspec-arch: loading architecture context" },
  PreToolUse: { statusMessage: "openspec-arch: checking bead citations" },
  PostToolUse: { statusMessage: "openspec-arch: adding architecture context" },
};

/** What `init` tells the user after installing: Codex runs project hooks only once they are trusted. */
export const CODEX_TRUST_NOTE =
  "Codex runs a project's hooks only when the project is trusted and you have trusted its hooks: trust the project in Codex, then trust the three openspec-arch hooks in its hooks panel (or Trust all). Until then Codex skips them, and agents rely on the skills and the CLI.";

/** Hooks file text with the adapter merged in, or a refusal when the file can't be read as one. */
export function mergeCodexHooks(text: string | undefined): { text: string } | { refused: string } {
  const read = readJsonObject(text);
  if ("refused" in read) return read;
  const file = read.value;
  const hooks = file["hooks"] ?? {};
  if (hooks === null || typeof hooks !== "object" || Array.isArray(hooks)) return { refused: "its 'hooks' is not an object" };
  const merged = mergeHookGroups(hooks as Record<string, unknown>, OURS, CODEX_HOOK_COMMAND, CODEX_HOOK_TIMEOUT_S, LABELS);
  if ("refused" in merged) return merged;
  return { text: `${JSON.stringify({ ...file, hooks: merged.hooks }, null, 2)}\n` };
}
