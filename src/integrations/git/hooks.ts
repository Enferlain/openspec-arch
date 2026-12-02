import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

/**
 * The pre-commit hook (spec: architecture-validation, commit gate). It is a
 * marked block inside whatever pre-commit hook the repository already uses,
 * in the directory Git actually runs hooks from (`core.hooksPath`
 * included), the way Beads manages its own block. Nothing outside the block
 * is ever changed. Each OpenSpec project in a repository has its own block,
 * named by its path from the repository's top level.
 */
const BEGIN = "# --- BEGIN OPENSPEC-ARCH";
const END = "# --- END OPENSPEC-ARCH";

export class HookError extends Error {}

/** Quote a value for a POSIX shell double-quoted string. */
const shQuote = (s: string): string => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;

/**
 * The block for the project at `projectPath` (relative to the repository top
 * level, `.` for the top level itself). Git runs hooks at the top level with
 * `GIT_INDEX_FILE` possibly relative to it, so the block makes that path
 * absolute before changing into the project.
 */
export function hookBlock(projectPath = "."): string {
  const dir = projectPath === "." ? `"$(git rev-parse --show-toplevel)"` : `"$(git rev-parse --show-toplevel)"/${shQuote(projectPath)}`;
  return [
    `${BEGIN} ${projectPath} ---`,
    `# Managed by openspec-arch: validates the staged snapshot of the OpenSpec project at '${projectPath}'. Do not remove these markers.`,
    "if command -v openspec-arch >/dev/null 2>&1; then",
    `  (case "\${GIT_INDEX_FILE:-}" in ''|/*) ;; *) GIT_INDEX_FILE="$PWD/$GIT_INDEX_FILE"; export GIT_INDEX_FILE ;; esac`,
    `   cd ${dir} && openspec-arch validate --staged --no-beads) || exit $?`,
    "else",
    '  echo >&2 "openspec-arch: not installed; architecture was not validated"',
    "fi",
    `${END} ${projectPath} ---`,
  ].join("\n");
}

const git = (cwd: string, args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** The directory Git runs hooks from for the repository at `root`. */
export function hooksDir(root: string): string {
  const dir = git(root, ["rev-parse", "--git-path", "hooks"]);
  return isAbsolute(dir) ? dir : join(root, dir);
}

/** The project's path from the repository's top level, `/`-separated, `.` at the top level. */
export function projectPath(root: string): string {
  const top = git(root, ["rev-parse", "--show-toplevel"]);
  const rel = relative(top, root).split(sep).join("/");
  if (rel.startsWith("..")) throw new HookError(`'${root}' is not inside its Git repository's working tree`);
  if (/[\n\r]/.test(rel)) throw new HookError("the project path contains a line break; add the hook line by hand");
  return rel === "" ? "." : rel;
}

/** Shells whose syntax the block is written in. A hook without a shebang is run by `sh`. */
function isShellHook(text: string): boolean {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  if (!first.startsWith("#!")) return true;
  return /^#!\s*(?:\/\S*\/)?(?:env\s+(?:-\S+\s+)*)?(?:sh|bash|dash|zsh|ksh|ash|busybox\s+sh)(?:\s|$)/.test(first);
}

interface Located {
  start: number;
  end: number;
  text: string;
}

/**
 * Find this project's block: one BEGIN line and one END line, in that order,
 * with no other BEGIN or END for the project between them. Anything else is
 * reported rather than guessed at, so a damaged hook is never cut wrongly.
 */
function locate(lines: string[], project: string): Located | undefined {
  const begin = `${BEGIN} ${project} ---`;
  const end = `${END} ${project} ---`;
  const begins = lines.flatMap((l, i) => (l.trimEnd() === begin ? [i] : []));
  const ends = lines.flatMap((l, i) => (l.trimEnd() === end ? [i] : []));
  if (begins.length === 0 && ends.length === 0) return undefined;
  if (begins.length !== 1 || ends.length !== 1 || ends[0]! < begins[0]!) {
    throw new HookError(`the pre-commit hook has damaged openspec-arch markers for '${project}' (${begins.length} BEGIN, ${ends.length} END); fix them by hand`);
  }
  return { start: begins[0]!, end: ends[0]!, text: lines.slice(begins[0]!, ends[0]! + 1).join("\n") };
}

export type HookStatus = "installed" | "outdated" | "absent";

const splitLines = (text: string): { lines: string[]; eol: string } => {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return { lines: text.split(eol), eol };
};

export function hookStatus(root: string): { path: string; project: string; status: HookStatus } {
  const project = projectPath(root);
  const path = join(hooksDir(root), "pre-commit");
  if (!existsSync(path)) return { path, project, status: "absent" };
  const found = locate(splitLines(readFileSync(path, "utf8")).lines, project);
  if (found === undefined) return { path, project, status: "absent" };
  return { path, project, status: found.text.replace(/\r/g, "") === hookBlock(project) ? "installed" : "outdated" };
}

/**
 * Install or update the block. It goes directly after the shebang, so an
 * early `exit` or `exec` later in the hook cannot skip it; everything else in
 * the file is kept as it was.
 */
export function installHook(root: string): { path: string; project: string; action: "created" | "added" | "updated" | "unchanged" } {
  const project = projectPath(root);
  const dir = hooksDir(root);
  const path = join(dir, "pre-commit");
  const block = hookBlock(project);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, `#!/usr/bin/env sh\n${block}\n`);
    chmodSync(path, 0o755);
    return { path, project, action: "created" };
  }
  const text = readFileSync(path, "utf8");
  if (!isShellHook(text)) {
    throw new HookError(
      `the existing pre-commit hook is not a shell script (${text.split(/\r?\n/, 1)[0]}); add a call to 'openspec-arch validate --staged --no-beads' from '${project}' to it by hand`,
    );
  }
  const { lines, eol } = splitLines(text);
  const found = locate(lines, project);
  const blockLines = block.split("\n");
  let updated: string[];
  let action: "added" | "updated" | "unchanged";
  if (found !== undefined) {
    if (found.text.replace(/\r/g, "") === block) return { path, project, action: "unchanged" };
    updated = [...lines.slice(0, found.start), ...blockLines, ...lines.slice(found.end + 1)];
    action = "updated";
  } else {
    const at = lines[0]?.startsWith("#!") === true ? 1 : 0;
    updated = [...lines.slice(0, at), ...blockLines, ...lines.slice(at)];
    action = "added";
  }
  writeFileSync(path, updated.join(eol));
  chmodSync(path, 0o755);
  return { path, project, action };
}

/** Remove the block, leaving the rest of the hook exactly as it was. */
export function uninstallHook(root: string): { path: string; project: string; action: "removed" | "absent" } {
  const project = projectPath(root);
  const path = join(hooksDir(root), "pre-commit");
  if (!existsSync(path)) return { path, project, action: "absent" };
  const { lines, eol } = splitLines(readFileSync(path, "utf8"));
  const found = locate(lines, project);
  if (found === undefined) return { path, project, action: "absent" };
  writeFileSync(path, [...lines.slice(0, found.start), ...lines.slice(found.end + 1)].join(eol));
  return { path, project, action: "removed" };
}
