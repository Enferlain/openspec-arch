import { readFileSync } from "node:fs";
import { EVENTS, runHook, type HookPayload } from "../../adapters/claude-code/index.js";
import { ExitCode } from "../exit-codes.js";
import type { Command } from "../types.js";

/** Reads the payload from stdin, unless a test supplies it. */
export let readStdin = (): string => readFileSync(0, "utf8");
export const setStdinReader = (reader: () => string): void => {
  readStdin = reader;
};

export const hookCommand: Command = {
  name: "hook",
  summary: "Run a harness hook (called by the harness, not by hand)",
  usage: `openspec-arch hook claude-code <${EVENTS.join("|")}>   (payload on stdin)`,
  help: "Installed by `openspec-arch init --adapter claude-code`. Reads Claude Code's hook payload on stdin and writes its response on stdout. A failure never blocks the tool call; see docs/adapters/claude-code.md.",
  async run(args, io) {
    const [harness, event, ...extra] = args.filter((a) => a !== "--json");
    if (harness !== "claude-code" || event === undefined || !(EVENTS as readonly string[]).includes(event) || extra.length > 0) {
      io.stderr.write(`Usage: ${this.usage}\n`);
      return ExitCode.Usage;
    }
    let payload: HookPayload = {};
    try {
      payload = JSON.parse(readStdin()) as HookPayload;
    } catch {
      // A payload that can't be read gets no context, and blocks nothing.
      return ExitCode.Ok;
    }
    const output = await runHook(event, { cwd: io.cwd, ...payload }, { env: io.env });
    if (output !== undefined) io.stdout.write(JSON.stringify(output));
    return ExitCode.Ok;
  },
};
