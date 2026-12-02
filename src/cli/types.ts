import type { ExitCode } from "./exit-codes.js";
import type { Writer } from "./output.js";

export interface Io {
  stdout: Writer;
  stderr: Writer;
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/** A subcommand. */
export interface Command {
  name: string;
  summary: string;
  usage: string;
  run(args: string[], io: Io): Promise<ExitCode> | ExitCode;
}
