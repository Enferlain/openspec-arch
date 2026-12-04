import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * A throwaway Git repository for tests. Git runs for real, isolated from the
 * user's global and system configuration so global hooks, signing or
 * templates cannot affect results.
 */
export interface TestRepo {
  root: string;
  /** Write files (path relative to the repo root → content) to the working tree. */
  write(files: Record<string, string>): void;
  /** Read a working-tree file. */
  read(path: string): string;
  /** Delete a working-tree file. */
  remove(path: string): void;
  /** Stage paths (all changes when omitted). */
  stage(...paths: string[]): void;
  /** Commit what is staged; returns the new commit hash. */
  commit(message: string): string;
  /** Write, stage and commit files in one step; returns the commit hash. */
  commitFiles(files: Record<string, string>, message?: string): string;
  /** Run git with the isolated environment; returns trimmed stdout. */
  git(...args: string[]): string;
  /** Set the author and committer date of later commits (ISO 8601); 2026-01-01 by default. */
  setDate(iso: string): void;
  /** Remove the repository directory. */
  dispose(): void;
}

/**
 * The caller's environment minus every `GIT_*` variable. Git hooks set
 * `GIT_DIR`, `GIT_INDEX_FILE` and others; inherited, they would point the
 * test repository's commands at the real repository.
 */
const withoutGitVariables = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));

const isolatedEnv = (date = "2026-01-01T00:00:00Z"): NodeJS.ProcessEnv => ({
  ...withoutGitVariables(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
  GIT_AUTHOR_DATE: date,
  GIT_COMMITTER_DATE: date,
});

export function createTestRepo(files: Record<string, string> = {}): TestRepo {
  const root = mkdtempSync(join(tmpdir(), "openspec-arch-test-"));
  // The environment is built per call, so a test that changes PATH (e.g. to
  // put a stub on it for a Git hook) is seen by later Git commands.
  let date: string | undefined;
  const git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: root, env: isolatedEnv(date), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

  git("init", "--quiet", "--initial-branch=main");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");

  const repo: TestRepo = {
    root,
    write(entries) {
      for (const [path, content] of Object.entries(entries)) {
        const full = join(root, path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
      }
    },
    read: (path) => readFileSync(join(root, path), "utf8"),
    remove: (path) => rmSync(join(root, path), { force: true }),
    stage: (...paths) => void git("add", "--all", "--", ...(paths.length > 0 ? paths : ["."])),
    commit(message) {
      git("commit", "--quiet", "--allow-empty", "-m", message);
      return git("rev-parse", "HEAD");
    },
    commitFiles(entries, message = "commit") {
      repo.write(entries);
      repo.stage(...Object.keys(entries));
      return repo.commit(message);
    },
    git,
    setDate: (iso) => void (date = iso),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };

  if (Object.keys(files).length > 0) repo.commitFiles(files, "initial");
  return repo;
}
