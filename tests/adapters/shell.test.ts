/** Shell commands as the adapters read them (spec: harness-adapters, context for shell reads). */
import { describe, expect, it } from "vitest";
import { shellReads, simpleCommands, writesBead } from "../../src/adapters/shell.js";

const F = "openspec/architecture/runstate.md";

describe("simple commands", () => {
  it("splits at separators outside quotes and drops quotes", () => {
    expect(simpleCommands(`cat "a b" && echo 'x;y' | wc -l; ls`)).toEqual([["cat", "a b"], ["echo", "x;y"], ["wc", "-l"], ["ls"]]);
  });

  it("drops redirections and their targets, and doesn't split at 2>&1", () => {
    expect(simpleCommands(`cat ${F} 2>&1 > out.txt`)).toEqual([["cat", F]]);
    expect(simpleCommands(`cat ${F} >>log 2>/dev/null`)).toEqual([["cat", F]]);
    expect(simpleCommands(`cat > ${F}`)).toEqual([["cat"]]);
    expect(simpleCommands(`cmd &> all.log`)).toEqual([["cmd"]]);
  });

  it("keeps a quoted '>' as an argument", () => {
    expect(simpleCommands(`echo ">" x`)).toEqual([["echo", ">", "x"]]);
  });
});

describe("shell reads", () => {
  it("cat, less, bat and nl print whole files, each file once", () => {
    expect(shellReads(`cat ${F}`)).toEqual([{ path: F, from: 1, to: undefined }]);
    expect(shellReads(`cat -n ${F} other.md`)).toEqual([
      { path: F, from: 1, to: undefined },
      { path: "other.md", from: 1, to: undefined },
    ]);
    expect(shellReads(`less ${F}`)).toEqual([{ path: F, from: 1, to: undefined }]);
    expect(shellReads(`/usr/bin/bat ${F}`)).toEqual([{ path: F, from: 1, to: undefined }]);
    expect(shellReads(`nl ${F}`)).toEqual([{ path: F, from: 1, to: undefined }]);
  });

  it("head prints the first N lines (10 by default), in every spelling of N", () => {
    expect(shellReads(`head ${F}`)).toEqual([{ path: F, from: 1, to: 10 }]);
    expect(shellReads(`head -n 8 ${F}`)).toEqual([{ path: F, from: 1, to: 8 }]);
    expect(shellReads(`head -n8 ${F}`)).toEqual([{ path: F, from: 1, to: 8 }]);
    expect(shellReads(`head -8 ${F}`)).toEqual([{ path: F, from: 1, to: 8 }]);
    expect(shellReads(`head --lines=8 ${F}`)).toEqual([{ path: F, from: 1, to: 8 }]);
  });

  it("tail prints the last N lines, or from line K with +K", () => {
    expect(shellReads(`tail ${F}`)).toEqual([{ path: F, from: 1, to: undefined, last: 10 }]);
    expect(shellReads(`tail -n 5 ${F}`)).toEqual([{ path: F, from: 1, to: undefined, last: 5 }]);
    expect(shellReads(`tail -n +12 ${F}`)).toEqual([{ path: F, from: 12, to: undefined }]);
  });

  it("sed -n prints a line range, one line, or to the end", () => {
    expect(shellReads(`sed -n 10,15p ${F}`)).toEqual([{ path: F, from: 10, to: 15 }]);
    expect(shellReads(`sed -n '10,15p' ${F}`)).toEqual([{ path: F, from: 10, to: 15 }]);
    expect(shellReads(`sed -n -e '7p' ${F}`)).toEqual([{ path: F, from: 7, to: 7 }]);
    expect(shellReads(`sed -n '12,$p' ${F}`)).toEqual([{ path: F, from: 12, to: undefined }]);
  });

  it("reads inside pipelines and lists count; the read is the command that names the file", () => {
    expect(shellReads(`cd repo && sed -n 1,5p ${F} | cat`)).toEqual([{ path: F, from: 1, to: 5 }]);
    expect(shellReads(`LC_ALL=C cat ${F}`)).toEqual([{ path: F, from: 1, to: undefined }]);
  });

  it("anything else reads nothing", () => {
    for (const command of [
      `wc -l ${F}`,
      `grep -n swap ${F}`,
      `sed -i 's/a/b/' ${F}`,
      `sed 's/a/b/' ${F}`,
      `sed -n 's/a/b/p' ${F}`,
      `sed -n '15,10p' ${F}`,
      `head -c 100 ${F}`,
      `cat > ${F}`,
      `echo cat ${F}`,
      `git show HEAD:${F}`,
    ]) {
      expect(shellReads(command), command).toEqual([]);
    }
  });
});

describe("bead writes", () => {
  it("are recognized as before the split: a bd create or update, not a mention", () => {
    expect(writesBead(`bd create --title "x"`)).toBe(true);
    expect(writesBead(`bd --actor me update x-1 --notes y`)).toBe(true);
    expect(writesBead(`BEADS_DIR=. ./bin/bd create --title x`)).toBe(true);
    expect(writesBead(`echo bd create`)).toBe(false);
    expect(writesBead(`git commit -m "bd create later"`)).toBe(false);
    expect(writesBead(`bd show x-1`)).toBe(false);
  });

  it("aren't hidden by a redirection", () => {
    expect(writesBead(`bd create --title x 2>&1 | tee log`)).toBe(true);
  });
});
