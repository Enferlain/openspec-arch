/**
 * Process exit codes shared by every command (design D12).
 */
export const ExitCode = {
  /** The command succeeded. */
  Ok: 0,
  /** Findings were reported, or an operation was refused. */
  Findings: 1,
  /** The command line was invalid. */
  Usage: 2,
  /** Context output is incomplete: mandatory content was omitted. */
  IncompleteContext: 3,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];
