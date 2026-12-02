import { relative } from "node:path";
import { HookError, hookStatus, installHook, uninstallHook } from "../../integrations/git/hooks.js";
import { findProjectRoot } from "../../model/project.js";
import { ExitCode } from "../exit-codes.js";
import { emit } from "../output.js";
import type { Command } from "../types.js";

const USAGE = "openspec-arch git-hooks <install | uninstall | status> [--json]";

/** `openspec-arch git-hooks`: manage the pre-commit validation block. */
export const gitHooksCommand: Command = {
  name: "git-hooks",
  summary: "Install, remove or show the pre-commit validation hook",
  usage: USAGE,
  run(args, io) {
    const json = args.includes("--json");
    const rest = args.filter((a) => a !== "--json");
    const action = rest[0];
    if (rest.length !== 1 || (action !== "install" && action !== "uninstall" && action !== "status")) {
      io.stderr.write(`Usage: ${USAGE}\n`);
      return ExitCode.Usage;
    }
    const root = findProjectRoot(io.cwd);
    if (root === undefined) {
      io.stderr.write("openspec-arch git-hooks: no OpenSpec project (openspec/ directory) found here or above\n");
      return ExitCode.Usage;
    }
    try {
      const show = (path: string): string => relative(io.cwd, path) || path;
      if (action === "status") {
        const s = hookStatus(root);
        emit(io.stdout, { data: s, text: `pre-commit hook ${show(s.path)} (project '${s.project}'): ${s.status}` }, json);
      } else if (action === "install") {
        const r = installHook(root);
        emit(io.stdout, { data: r, text: `pre-commit hook ${show(r.path)} (project '${r.project}'): ${r.action}` }, json);
      } else {
        const r = uninstallHook(root);
        emit(io.stdout, { data: r, text: `pre-commit hook ${show(r.path)}: ${r.action === "removed" ? "openspec-arch block removed" : "no openspec-arch block"}` }, json);
      }
      return ExitCode.Ok;
    } catch (error) {
      io.stderr.write(`openspec-arch git-hooks: ${error instanceof Error ? error.message : String(error)}\n`);
      return error instanceof HookError ? ExitCode.Findings : ExitCode.Usage;
    }
  },
};
