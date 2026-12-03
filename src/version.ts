import { readFileSync } from "node:fs";

let cached: string | undefined;

/** The openspec-arch package version. */
export function packageVersion(): string {
  if (cached === undefined) {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    cached = pkg.version;
  }
  return cached;
}

/** The installed package's root directory: where `schemas/` and `skills/` ship. */
export function packageRoot(): string {
  return new URL("..", import.meta.url).pathname;
}
