import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The fixture project the Codebase Memory outputs were captured on (codebase-memory-mcp 0.12.1-fork.1). */
export const CBM_FIXTURE_FILES: Record<string, string> = {
  "openspec/config.yaml": "schema: spec-driven\n",
  "openspec/arch.yaml": 'sources: ["src/**"]\n',
  "openspec/architecture/runstate.md": "---\nid: runstate\n---\n# Run state\n\n## What holds\n\n- One swap per generation.\n",
  "src/run.py": "def swap(gen):\n    # §runstate\n    return gen + 1\n\ndef publish(gen):\n    return swap(gen)\n",
  "docs/notes.md": "# Notes\n\n## Swap\n\nThe `swap()` function in `src/run.py` installs the next generation; see `run.swap` and [run.py](../src/run.py).\n",
};
/** The uncommitted change the outputs were captured with. */
export const CBM_FIXTURE_CHANGE: Record<string, string> = { "src/run.py": "def swap(gen):\n    # §runstate\n    return gen + 2\n\ndef publish(gen):\n    return swap(gen)\n" };

/**
 * A stand-in for `codebase-memory-mcp` that replays outputs captured from
 * codebase-memory-mcp 0.12.1-fork.1 on a fixture project (tests/fixtures/codebase-memory/),
 * with `<project>` replaced by the test repository, and logs every call.
 */
export function replayCodebaseMemory(cleanup: string[], root: string, overrides: Record<string, unknown> = {}): { bin: string; calls: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), "openspec-arch-cbm-"));
  cleanup.push(dir);
  const fixtures = join(process.cwd(), "tests/fixtures/codebase-memory");
  const log = join(dir, "calls.log");
  writeFileSync(join(dir, "overrides.json"), JSON.stringify(overrides));
  const script = String.raw`#!/usr/bin/env node
const fs = require("fs"); const path = require("path");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\n");
if (args[0] === "--version") { process.stdout.write(fs.readFileSync(path.join(${JSON.stringify(fixtures)}, "version.txt"), "utf8")); process.exit(0); }
let tool = args[2];
if (tool === "detect_changes" && args.join(" ").includes("--scope tests")) tool = "detect_changes-tests";
const overrides = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, "overrides.json"))}, "utf8"));
const text = tool in overrides ? JSON.stringify(overrides[tool]) : fs.readFileSync(path.join(${JSON.stringify(fixtures)}, tool + ".json"), "utf8");
process.stdout.write(text.split("<project>").join(${JSON.stringify(root)}));
`;
  const bin = join(dir, "codebase-memory-mcp");
  writeFileSync(bin, script);
  chmodSync(bin, 0o755);
  return { bin, calls: () => readFileSync(log, "utf8").trim().split("\n") };
}

