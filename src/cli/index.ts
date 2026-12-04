#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ExitCode } from "./exit-codes.js";
import { impactCommand } from "./commands/impact.js";
import { maintainCommand } from "./commands/maintain.js";
import { migrateCommand } from "./commands/migrate.js";
import { validateCommand } from "./commands/validate.js";
import { gitHooksCommand } from "./commands/git-hooks.js";
import { reviewCommand, statusCommand, triageCommand } from "./commands/freshness.js";
import { emit } from "./output.js";
import type { Command, Io } from "./types.js";
import { packageVersion } from "../version.js";
import { recoverTransaction } from "../authority/transaction.js";
import { findProjectRoot } from "../model/project.js";
import { generateCommand, initCommand } from "./commands/setup.js";
import { hookCommand } from "./commands/hook.js";
import { contextCommand, indexCommand, primeCommand, searchCommand, sessionCommand, useCommand } from "./commands/context.js";
import { acceptCommand, archiveCheckCommand, editorialCommand, mvCommand, overlayCommand, seenCommand, withdrawCommand } from "./commands/authority.js";

export type { Command, Io } from "./types.js";

/** Registered subcommands, in help order. */
export const commands: Command[] = [
  primeCommand,
  indexCommand,
  searchCommand,
  contextCommand,
  useCommand,
  sessionCommand,
  validateCommand,
  statusCommand,
  reviewCommand,
  triageCommand,
  impactCommand,
  maintainCommand,
  migrateCommand,
  overlayCommand,
  acceptCommand,
  editorialCommand,
  seenCommand,
  withdrawCommand,
  mvCommand,
  archiveCheckCommand,
  initCommand,
  generateCommand,
  gitHooksCommand,
  hookCommand,
];

export function version(): string {
  return packageVersion();
}

export function helpText(): string {
  const lines = [
    "openspec-arch: persistent, addressable architecture for OpenSpec",
    "",
    "Usage: openspec-arch <command> [options]",
    "",
  ];
  if (commands.length === 0) {
    lines.push("No commands are available yet.");
  } else {
    lines.push("Commands:");
    const width = Math.max(...commands.map((c) => c.name.length));
    for (const c of commands) lines.push(`  ${c.name.padEnd(width)}  ${c.summary}`);
  }
  lines.push(
    "",
    "Global options:",
    "  --json        Write machine-readable JSON",
    "  -h, --help    Show help",
    "  -V, --version Show the version",
    "",
    "Exit codes: 0 success, 1 findings or refused, 2 usage error, 3 incomplete context.",
  );
  return lines.join("\n");
}

export async function main(argv: string[], io: Io): Promise<ExitCode> {
  const json = argv.includes("--json");
  const [first, ...rest] = argv.filter((a) => a !== "--json");

  if (first === undefined || first === "-h" || first === "--help" || first === "help") {
    emit(io.stdout, { data: { commands: commands.map((c) => ({ name: c.name, summary: c.summary })) }, text: helpText() }, json);
    return ExitCode.Ok;
  }
  if (first === "-V" || first === "--version") {
    const v = version();
    emit(io.stdout, { data: { packageVersion: v }, text: v }, json);
    return ExitCode.Ok;
  }

  const command = commands.find((c) => c.name === first);
  if (command === undefined) {
    io.stderr.write(`openspec-arch: unknown command '${first}'. Run 'openspec-arch --help'.\n`);
    return ExitCode.Usage;
  }
  if (rest.includes("-h") || rest.includes("--help")) {
    const text = [`${command.name}: ${command.summary}`, "", `Usage: ${command.usage}`, ...(command.help === undefined ? [] : ["", command.help])].join("\n");
    emit(io.stdout, { data: { name: command.name, summary: command.summary, usage: command.usage, help: command.help ?? null }, text }, json);
    return ExitCode.Ok;
  }
  // An operation interrupted midway (design D7) is undone before anything else reads the files.
  const root = findProjectRoot(io.cwd);
  const recovered = root === undefined ? undefined : recoverTransaction(root);
  if (recovered !== undefined) {
    io.stderr.write(`openspec-arch: an interrupted '${recovered.operation}' was undone; ${recovered.files.length} files are as they were before it. Run it again.\n`);
  }
  return command.run(json ? [...rest, "--json"] : rest, io);
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  const io: Io = {
    stdout: process.stdout,
    stderr: process.stderr,
    cwd: process.cwd(),
    env: process.env,
    interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    ask: async (question) => {
      const { createInterface } = await import("node:readline/promises");
      // Questions go to stderr, so stdout stays machine-readable with --json.
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try {
        return await rl.question(question);
      } finally {
        rl.close();
      }
    },
  };
  main(process.argv.slice(2), io).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`openspec-arch: internal error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = ExitCode.Findings;
    },
  );
}
