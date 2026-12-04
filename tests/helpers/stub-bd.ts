import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A stand-in for `bd` holding beads in a JSON file. It implements what
 * openspec-arch uses, with bd 1.3.2's JSON shapes: `list --all --limit 0
 * --json` (metadata as an object, dependencies as `depends_on_id` entries),
 * `show`, `create … --metadata <json> --json`, `update` (title, description,
 * status, notes, repeatable `--set-metadata k=v` merged into the metadata, numeric-looking values
 * stored as numbers as bd does),
 * `dep add`, `close` and `memories --json`. Every call is logged, so tests can check that a dry
 * run wrote nothing.
 */
export interface StubBead {
  id: string;
  title: string;
  description?: string;
  status?: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
  dependencies?: { depends_on_id: string }[];
  notes?: string;
}

export interface StubBd {
  dir: string;
  /** PATH with the stub first, plus the state file variable. */
  env(base?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  beads(): StubBead[];
  bead(id: string): StubBead;
  seed(beads: StubBead[]): void;
  /** The argument lists of every call, in order. */
  calls(): string[][];
  /** Beads memories, by key (`bd remember`). */
  remember(memories: Record<string, string>): void;
  /** Creation time given to beads created from now on (ISO 8601). */
  setNow(iso: string): void;
  dispose(): void;
}

const SCRIPT = String.raw`#!/usr/bin/env node
const fs = require("fs");
const state = process.env.STUB_BD_STATE;
const data = JSON.parse(fs.readFileSync(state, "utf8"));
const args = process.argv.slice(2);
data.calls.push(args);
const save = () => fs.writeFileSync(state, JSON.stringify(data, null, 2));
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const flags = (name) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));
const find = (id) => { const b = data.beads.find((x) => x.id === id); if (!b) { process.stderr.write("Error: no issue found: " + id + "\n"); save(); process.exit(1); } return b; };
const [cmd, sub] = args;
if (cmd === "list") { save(); process.stdout.write(JSON.stringify(data.beads)); process.exit(0); }
if (cmd === "memories") { save(); process.stdout.write(JSON.stringify({ ...(data.memories || {}), schema_version: 1 })); process.exit(0); }
if (cmd === "show") { save(); process.stdout.write(JSON.stringify([find(sub)])); process.exit(0); }
if (cmd === "create") {
  const id = "m-" + (++data.next);
  const bead = { id, title: flag("--title"), description: flag("--description") || "", status: "open", priority: Number(flag("--priority") || 2), issue_type: flag("--type") || "task", created_at: data.now, updated_at: data.now, metadata: flag("--metadata") ? JSON.parse(flag("--metadata")) : {}, dependencies: [] };
  data.beads.push(bead); save(); process.stdout.write(JSON.stringify(bead)); process.exit(0);
}
if (cmd === "update") {
  const b = find(sub);
  if (flag("--title") !== undefined) b.title = flag("--title");
  if (flag("--description") !== undefined) b.description = flag("--description");
  if (flag("--status") !== undefined) b.status = flag("--status");
  if (flag("--notes") !== undefined) b.notes = flag("--notes");
  // Like bd 1.3.2: a numeric-looking value is stored as a number.
  for (const kv of flags("--set-metadata")) { const i = kv.indexOf("="); const v = kv.slice(i + 1); b.metadata = { ...(b.metadata || {}), [kv.slice(0, i)]: /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v }; }
  b.updated_at = data.now; save(); process.exit(0);
}
if (cmd === "close") { find(sub).status = "closed"; save(); process.exit(0); }
if (cmd === "dep" && sub === "add") {
  const b = find(args[2]); find(args[3]);
  b.dependencies = [...(b.dependencies || []), { issue_id: b.id, depends_on_id: args[3], type: "blocks" }]; save(); process.exit(0);
}
save(); process.stderr.write("stub bd: unsupported: " + args.join(" ") + "\n"); process.exit(2);
`;

export function createStubBd(): StubBd {
  const dir = mkdtempSync(join(tmpdir(), "openspec-arch-stub-bd-"));
  const state = join(dir, "state.json");
  writeFileSync(state, JSON.stringify({ beads: [], calls: [], next: 0, now: "2026-06-01T00:00:00Z" }));
  writeFileSync(join(dir, "bd"), SCRIPT);
  chmodSync(join(dir, "bd"), 0o755);
  const read = () => JSON.parse(readFileSync(state, "utf8")) as { beads: StubBead[]; calls: string[][]; next: number; now: string };
  const write = (d: ReturnType<typeof read>) => writeFileSync(state, JSON.stringify(d, null, 2));
  return {
    dir,
    env: (base = process.env) => ({ ...base, PATH: `${dir}:${base["PATH"] ?? ""}`, STUB_BD_STATE: state }),
    beads: () => read().beads,
    bead(id) {
      const b = read().beads.find((x) => x.id === id);
      if (b === undefined) throw new Error(`no stub bead ${id}`);
      return b;
    },
    seed(beads) {
      const d = read();
      d.beads.push(...beads.map((b) => ({ status: "open", description: "", metadata: {}, dependencies: [], created_at: d.now, ...b })));
      write(d);
    },
    calls: () => read().calls,
    remember(memories) {
      const d = read() as ReturnType<typeof read> & { memories?: Record<string, string> };
      d.memories = { ...(d.memories ?? {}), ...memories };
      write(d);
    },
    setNow(iso) {
      const d = read();
      d.now = iso;
      write(d);
    },
    dispose: () => {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    },
  };
}
