import { readFileSync } from "node:fs";
import { EVENTS, runHook, type HookPayload } from "../../adapters/claude-code/index.js";
import { CODEX_EVENTS, runCodexHook, type CodexPayload } from "../../adapters/codex/index.js";
import { ExitCode } from "../exit-codes.js";
import type { Command } from "../types.js";

/** Reads the payload from stdin, unless a test supplies it. */
export let readStdin = (): string => readFileSync(0, "utf8");
export const setStdinReader = (reader: () => string): void => {
  readStdin = reader;
};

/** Each harness's events, and the function that answers them. */
const HARNESSES: Record<string, { events: readonly string[]; run: (event: string, payload: Record<string, unknown>, env: NodeJS.ProcessEnv) => Promise<Record<string, unknown> | undefined> }> = {
  "claude-code": { events: EVENTS, run: (event, payload, env) => runHook(event, payload as HookPayload, { env }) },
  codex: { events: CODEX_EVENTS, run: (event, payload, env) => runCodexHook(event, payload as CodexPayload, { env }) },
};

export const hookCommand: Command = {
  name: "hook",
  summary: "Run a harness hook (called by the harness, not by hand)",
  usage: `openspec-arch hook claude-code <${EVENTS.join("|")}>   (payload on stdin)\n       openspec-arch hook codex <${CODEX_EVENTS.join("|")}>`,
  help: "Installed by `openspec-arch init --adapter claude-code` or `--adapter codex`. Reads the harness's hook payload on stdin and writes its response on stdout. A failure never blocks the tool call; see docs/adapters/.",
  async run(args, io) {
    const [harness, event, ...extra] = args.filter((a) => a !== "--json");
    const h = harness === undefined ? undefined : HARNESSES[harness];
    if (h === undefined || event === undefined || !h.events.includes(event) || extra.length > 0) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(readStdin());
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
    } catch {
      // A payload that can't be read gets no context, and blocks nothing.
      return ExitCode.Ok;
    }
    const output = await h.run(event, { cwd: io.cwd, ...payload }, io.env);
    if (output !== undefined) io.stdout.write(JSON.stringify(output));
    return ExitCode.Ok;
  },
};
