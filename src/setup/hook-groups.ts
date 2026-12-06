/**
 * Merging an adapter's hooks into a harness's hooks object, the shape Claude Code (`.claude/settings.json`)
 * and Codex (`.codex/hooks.json`) share: `{ <Event>: [{ matcher?, hooks: [{ type, command, timeout }] }] }`.
 * Our entries are recognized by their command and replaced, never duplicated; everything else is kept as it is.
 */

interface HookEntry {
  type?: string;
  command?: string;
}
interface HookGroup {
  matcher?: string;
  hooks?: HookEntry[];
}

const isOurs = (command: string) => (h: unknown): boolean =>
  h !== null && typeof h === "object" && typeof (h as HookEntry).command === "string" && (h as HookEntry).command!.startsWith(command);

/**
 * `hooks` with ours added: for each event, a group running `<command> <event>`, with the event's matcher
 * when it has one. Returns a refusal when an event's value isn't a list.
 */
export function mergeHookGroups(
  hooks: Record<string, unknown>,
  ours: Record<string, string | undefined>,
  command: string,
  timeoutS: number,
  /** Extra fields per event for our hook entry (Codex's `statusMessage`, which labels the hook where users trust it). */
  extra: Record<string, Record<string, unknown>> = {},
): { hooks: Record<string, unknown> } | { refused: string } {
  const out: Record<string, unknown> = { ...hooks };
  for (const [event, matcher] of Object.entries(ours)) {
    const existing = out[event] ?? [];
    if (!Array.isArray(existing)) return { refused: `its 'hooks.${event}' is not a list` };
    // Drop our earlier entries (and groups left empty by that); keep everything else as it is.
    const kept = (existing as unknown[]).flatMap((entry) => {
      // Entries that aren't hook groups are kept as they are.
      if (entry === null || typeof entry !== "object" || !Array.isArray((entry as HookGroup).hooks)) return [entry];
      const g = entry as HookGroup & { hooks: unknown[] };
      if (!g.hooks.some(isOurs(command))) return [g];
      const rest = g.hooks.filter((h) => !isOurs(command)(h));
      return rest.length === 0 ? [] : [{ ...g, hooks: rest }];
    });
    const group = { ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command: `${command} ${event}`, timeout: timeoutS, ...(extra[event] ?? {}) }] };
    out[event] = [...kept, group];
  }
  return { hooks: out };
}

/** A JSON object read from a settings or hooks file, or a refusal saying why it can't be used. */
export function readJsonObject(text: string | undefined): { value: Record<string, unknown> } | { refused: string } {
  if (text === undefined || text.trim() === "") return { value: {} };
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { refused: "it is not a JSON object" };
    return { value: parsed as Record<string, unknown> };
  } catch (error) {
    return { refused: `it is not valid JSON (${error instanceof Error ? error.message : String(error)}); fix it first` };
  }
}
