import { describe, expect, it } from "vitest";
import { main, version, type Io } from "../../src/cli/index.js";
import { ExitCode } from "../../src/cli/exit-codes.js";

function capture(): { io: Io; out: () => string; err: () => string } {
  let out = "";
  let err = "";
  return {
    io: { stdout: { write: (t) => void (out += t) }, stderr: { write: (t) => void (err += t) }, cwd: process.cwd(), env: process.env },
    out: () => out,
    err: () => err,
  };
}

describe("cli", () => {
  it("prints help and exits 0 with no arguments", async () => {
    const c = capture();
    expect(await main([], c.io)).toBe(ExitCode.Ok);
    expect(c.out()).toContain("Usage: openspec-arch <command>");
    expect(c.out()).toContain("impact");
  });

  it("prints the package version", async () => {
    const c = capture();
    expect(await main(["--version"], c.io)).toBe(ExitCode.Ok);
    expect(c.out().trim()).toBe(version());
  });

  it("wraps JSON output in a versioned envelope", async () => {
    const c = capture();
    expect(await main(["--version", "--json"], c.io)).toBe(ExitCode.Ok);
    expect(JSON.parse(c.out())).toEqual({ version: 1, packageVersion: version() });
  });

  it("reports an unknown command as a usage error", async () => {
    const c = capture();
    expect(await main(["nope"], c.io)).toBe(ExitCode.Usage);
    expect(c.err()).toContain("unknown command 'nope'");
  });
});
