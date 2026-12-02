import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/**
 * The pre-commit hook (spec: architecture-validation, commit gate). It is a
 * marked block inside whatever pre-commit hook the repository already uses,
 * in the directory Git actually runs hooks from (`core.hooksPath`
 * included), the way Beads manages its own block. Nothing outside the block
 * is ever changed.
 */
export const HOOK_BEGIN = "# --- BEGIN OPENSPEC-ARCH ---";
export const HOOK_END = "# --- END OPENSPEC-ARCH ---";

/** The block validates the staged snapshot. Without openspec-arch installed it warns and lets the commit through. */
export function hookBlock(): string {
  return [
    HOOK_BEGIN,
    "# Managed by openspec-arch: validates the staged snapshot. Do not remove these markers.",
    "if command -v openspec-arch >/dev/null 2>&1; then",
    "  openspec-arch validate --staged --no-beads || exit $?",
    "else",
    '  echo >&2 "openspec-arch: not installed; architecture was not validated"',
    "fi",
    HOOK_END,
  ].join("\n");
}

/** The directory Git runs hooks from for the repository at `root`. */
export function hooksDir(root: string): string {
  const dir = execFileSync("git", ["rev-parse", "--git-path", "hooks"], { cwd: root, encoding: "utf8" }).trim();
  return isAbsolute(dir) ? dir : join(root, dir);
}

export type HookStatus = "installed" | "outdated" | "absent";

const blockPattern = new RegExp(`${HOOK_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?${HOOK_END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n?`);

export function hookStatus(root: string): { path: string; status: HookStatus } {
  const path = join(hooksDir(root), "pre-commit");
  if (!existsSync(path)) return { path, status: "absent" };
  const text = readFileSync(path, "utf8");
  const match = blockPattern.exec(text);
  if (match === null) return { path, status: "absent" };
  return { path, status: match[0].trimEnd() === hookBlock() ? "installed" : "outdated" };
}

/**
 * Install or update the block. An existing hook keeps all its content; the
 * block goes at the end, or before the first top-level `exec` line, which
 * would otherwise end the script before the block runs.
 */
export function installHook(root: string): { path: string; action: "created" | "added" | "updated" | "unchanged" } {
  const dir = hooksDir(root);
  const path = join(dir, "pre-commit");
  const block = `${hookBlock()}\n`;
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, `#!/usr/bin/env sh\n${block}`);
    chmodSync(path, 0o755);
    return { path, action: "created" };
  }
  const text = readFileSync(path, "utf8");
  if (blockPattern.test(text)) {
    const updated = text.replace(blockPattern, block);
    if (updated === text) return { path, action: "unchanged" };
    writeFileSync(path, updated);
    return { path, action: "updated" };
  }
  const lines = text.split("\n");
  const execAt = lines.findIndex((l) => /^exec\s/.test(l));
  const updated =
    execAt === -1
      ? `${text}${text.endsWith("\n") || text === "" ? "" : "\n"}${block}`
      : [...lines.slice(0, execAt), block.trimEnd(), ...lines.slice(execAt)].join("\n");
  writeFileSync(path, updated);
  chmodSync(path, 0o755);
  return { path, action: "added" };
}

/** Remove the block, leaving the rest of the hook as it was. */
export function uninstallHook(root: string): { path: string; action: "removed" | "absent" } {
  const path = join(hooksDir(root), "pre-commit");
  if (!existsSync(path)) return { path, action: "absent" };
  const text = readFileSync(path, "utf8");
  if (!blockPattern.test(text)) return { path, action: "absent" };
  writeFileSync(path, text.replace(blockPattern, ""));
  return { path, action: "removed" };
}
