import { execFileSync } from "node:child_process";

/** Some tests run the built CLI in child processes (Git hooks); build it once per run. */
export default function setup(): void {
  execFileSync("pnpm", ["-s", "build"], { cwd: new URL("..", import.meta.url), stdio: "inherit" });
}
