/**
 * Reading shell commands the way the adapters need (spec: harness-adapters, context for shell reads):
 * which simple commands a command line runs, whether one writes a bead, and which files and lines a
 * simple read command prints. Only plain forms are recognized; anything else reads nothing, since a
 * missed read costs context and a wrong one would mislead.
 */

/**
 * The simple commands a command line runs, as words. The line is split at `;`, `&`, `|`, `(`, `)` and
 * newlines outside quotes, and each part into words, with quotes removed and backslash escapes resolved.
 * Redirections (`>`, `>>`, `<`, `2>`, `&>`, `2>&1`, with or without a space before the target) and their
 * targets are dropped, so they are never taken for arguments.
 */
export function simpleCommands(command: string): string[][] {
  const commands: string[][] = [[]];
  let word = "";
  let quote: string | undefined;
  let inWord = false;
  let quoted = false;
  const end = (): void => {
    if (inWord) commands.at(-1)!.push(quoted ? `\u0000${word}` : word);
    word = "";
    inWord = false;
    quoted = false;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote !== undefined) {
      if (c === quote) quote = undefined;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
      quoted = true;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
      inWord = true;
    } else if (c === "&" && (word.endsWith(">") || command[i + 1] === ">")) {
      // `2>&1`, `>&2` and `&>` are redirections, not command separators.
      word += c;
      inWord = true;
    } else if (/[;&|()\n]/.test(c)) {
      end();
      commands.push([]);
    } else if (/\s/.test(c)) {
      end();
    } else {
      word += c;
      inWord = true;
    }
  }
  end();
  return commands.map(dropRedirections).filter((words) => words.length > 0);
}

/** Words without redirections and their targets; a quoted word is never a redirection. */
function dropRedirections(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w.startsWith("\u0000")) {
      out.push(w.slice(1));
      continue;
    }
    const m = /^(\d*|&)(>>?|<)(&?\d*)(.*)$/.exec(w);
    if (m === null) {
      out.push(w);
      continue;
    }
    // `>file` carries its target; a bare `>` takes the next word; `2>&1` needs none.
    if (m[4] === "" && m[3] === "") i++;
  }
  return out;
}

/** Environment assignments (`A=1 cmd`) before a command's name. */
function commandStart(words: string[]): number {
  let i = 0;
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) i++;
  return i;
}

/**
 * Whether a command line runs `bd create` or `bd update` (and not merely mentions it): a simple command
 * whose name is `bd` (or a path ending in `/bd`) and whose subcommand, after any global flags, is
 * `create` or `update`.
 */
export function writesBead(command: string): boolean {
  return simpleCommands(command).some((words) => {
    let i = commandStart(words);
    if (words[i] !== "bd" && !words[i]?.endsWith("/bd")) return false;
    for (i++; i < words.length; i++) {
      const w = words[i]!;
      if (w === "create" || w === "update") return true;
      if (!w.startsWith("-")) {
        // A word right after a flag without `=` may be that flag's value (`--actor me`); otherwise it is the subcommand.
        const previous = words[i - 1]!;
        if (previous.startsWith("--") && !previous.includes("=")) continue;
        return false;
      }
    }
    return false;
  });
}

/** A file and the lines a command prints of it; `to` undefined means to the end of the file. */
export interface ShellRead {
  path: string;
  from: number;
  to: number | undefined;
  /** For `tail`: the last N lines, resolved against the file's length by the caller. */
  last?: number;
}

const WHOLE = new Set(["cat", "less", "more", "bat", "batcat", "nl"]);

/** The files and lines a command line prints with simple read commands (design: shell reads). */
export function shellReads(command: string): ShellRead[] {
  const reads: ShellRead[] = [];
  for (const words of simpleCommands(command)) {
    const start = commandStart(words);
    const name = words[start]?.split("/").at(-1);
    const args = words.slice(start + 1);
    if (name === undefined) continue;
    if (WHOLE.has(name)) {
      for (const f of operands(args)) reads.push({ path: f, from: 1, to: undefined });
    } else if (name === "head" || name === "tail") {
      reads.push(...headTail(name, args));
    } else if (name === "sed") {
      reads.push(...sed(args));
    }
  }
  return reads;
}

/** Arguments that aren't options (everything after `--` counts). */
function operands(args: string[]): string[] {
  const out: string[] = [];
  let ended = false;
  for (const a of args) {
    if (!ended && a === "--") ended = true;
    else if (ended || !a.startsWith("-") || a === "-") out.push(a);
  }
  return out.filter((a) => a !== "-");
}

function headTail(name: "head" | "tail", args: string[]): ShellRead[] {
  let count = 10;
  let fromLine: number | undefined; // `tail -n +K`
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    let value: string | undefined;
    if (a === "-n" || a === "--lines") value = args[++i];
    else if (a.startsWith("--lines=")) value = a.slice(8);
    else if (/^-n[+\d]/.test(a)) value = a.slice(2);
    else if (/^-\d+$/.test(a)) value = a.slice(1);
    else if (a.startsWith("-")) return []; // bytes (-c) and other modes print something else
    else files.push(a);
    if (value !== undefined) {
      if (name === "tail" && value.startsWith("+") && /^\+\d+$/.test(value)) fromLine = Number(value.slice(1));
      else if (/^\d+$/.test(value)) count = Number(value);
      else return [];
    }
  }
  if (count < 1 && fromLine === undefined) return [];
  return files.map((path) => {
    if (name === "head") return { path, from: 1, to: count };
    if (fromLine !== undefined) return { path, from: Math.max(1, fromLine), to: undefined };
    return { path, from: 1, to: undefined, last: count };
  });
}

/** `sed -n 'Ap' F`, `sed -n 'A,Bp' F`, `sed -n 'A,$p' F` (also with `-e` before the script). */
function sed(args: string[]): ShellRead[] {
  let quiet = false;
  let script: string | undefined;
  const files: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "-n" || a === "--quiet" || a === "--silent") quiet = true;
    else if (a === "-e" || a === "--expression") script = args[++i];
    else if (a.startsWith("-")) return []; // -i edits, -E/-r change the language: not a plain range print
    else if (script === undefined) script = a;
    else files.push(a);
  }
  if (!quiet || script === undefined) return [];
  const m = /^\s*(\d+)\s*(?:,\s*(\d+|\$))?\s*p\s*;?\s*$/.exec(script);
  if (m === null) return [];
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : m[2] === "$" ? undefined : Number(m[2]);
  if (from < 1 || (to !== undefined && to < from)) return [];
  return files.map((path) => ({ path, from, to }));
}
