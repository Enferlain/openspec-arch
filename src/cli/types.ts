import type { ExitCode } from "./exit-codes.js";
import type { Writer } from "./output.js";

export interface Io {
  stdout: Writer;
  stderr: Writer;
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Standard input and output are an interactive terminal. */
  interactive?: boolean;
  /** Ask the person at the terminal; resolves to their answer. */
  ask?: (question: string) => Promise<string>;
}

/** A subcommand. */
export interface Command {
  name: string;
  summary: string;
  usage: string;
  /** Shown by `<command> --help` after the usage. */
  help?: string;
  run(args: string[], io: Io): Promise<ExitCode> | ExitCode;
}
