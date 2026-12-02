import { parse as parseYaml } from "yaml";
import { diagnostic, type Diagnostic } from "../diagnostics.js";
import { isValidId } from "./ids.js";

export interface RemovedId {
  reason: string;
  see?: string;
}

/**
 * `openspec/architecture/ids.yaml`: renamed, removed and legacy identifiers
 * (spec: architecture-documents, ID registry).
 */
export interface IdRegistry {
  path: string;
  /** Direct entries: old → new, as written. */
  renamed: Map<string, string>;
  removed: Map<string, RemovedId>;
  /** Historical identifier → candidate IDs. Never applied automatically. */
  legacy: Map<string, string[]>;
  diagnostics: Diagnostic[];
}

export type RenameResolution =
  /** The ID is not renamed. */
  | { kind: "unchanged"; id: string }
  /** The ID was renamed, possibly through a chain; `chain` lists each step after the original. */
  | { kind: "renamed"; id: string; chain: string[] }
  /** Following renames loops. */
  | { kind: "cycle"; cycle: string[] };

export function emptyRegistry(path: string): IdRegistry {
  return { path, renamed: new Map(), removed: new Map(), legacy: new Map(), diagnostics: [] };
}

export function parseRegistry(path: string, text: string | undefined): IdRegistry {
  const registry = emptyRegistry(path);
  if (text === undefined) return registry;
  const fail = (message: string): void => void registry.diagnostics.push(diagnostic("malformed-registry", "error", message, path));

  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (error) {
    fail(`ids.yaml is not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    return registry;
  }
  if (data === null || data === undefined) return registry;
  if (typeof data !== "object" || Array.isArray(data)) {
    fail("ids.yaml must be a mapping with optional 'renamed', 'removed' and 'legacy' keys");
    return registry;
  }
  const top = data as Record<string, unknown>;
  for (const key of Object.keys(top)) {
    if (!["renamed", "removed", "legacy"].includes(key)) fail(`unknown key '${key}' in ids.yaml`);
  }

  for (const [from, to] of entries(top["renamed"], "renamed", fail)) {
    if (!isValidId(from)) fail(`renamed: '${from}' is not a valid ID`);
    else if (typeof to !== "string" || !isValidId(to)) fail(`renamed: target of '${from}' is not a valid ID`);
    else if (from === to) fail(`renamed: '${from}' is renamed to itself`);
    else registry.renamed.set(from, to);
  }

  for (const [id, value] of entries(top["removed"], "removed", fail)) {
    if (!isValidId(id)) {
      fail(`removed: '${id}' is not a valid ID`);
      continue;
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      fail(`removed: '${id}' needs a mapping with 'reason' and optional 'see'`);
      continue;
    }
    const v = value as Record<string, unknown>;
    if (typeof v["reason"] !== "string" || v["reason"].trim() === "") {
      fail(`removed: '${id}' has no 'reason'`);
      continue;
    }
    const entry: RemovedId = { reason: v["reason"] };
    if (v["see"] !== undefined) {
      if (typeof v["see"] !== "string" || !isValidId(v["see"])) fail(`removed: 'see' of '${id}' is not a valid ID`);
      else entry.see = v["see"];
    }
    if (registry.renamed.has(id)) fail(`'${id}' is listed as both renamed and removed`);
    else registry.removed.set(id, entry);
  }

  for (const [historical, value] of entries(top["legacy"], "legacy", fail)) {
    const targets = Array.isArray(value) ? value : [value];
    const valid = targets.filter((t): t is string => typeof t === "string" && isValidId(t));
    if (valid.length !== targets.length || valid.length === 0) {
      fail(`legacy: '${historical}' must map to one or more valid IDs`);
      continue;
    }
    registry.legacy.set(historical, valid);
  }

  for (const cycle of findCycles(registry.renamed)) {
    registry.diagnostics.push(
      diagnostic("alias-cycle", "error", `renames form a cycle: ${[...cycle, cycle[0]].join(" → ")}`, path, { ids: cycle }),
    );
  }
  return registry;
}

/** Follow renames to the current ID. */
export function resolveRename(registry: IdRegistry, id: string): RenameResolution {
  const chain: string[] = [];
  const seen = new Set<string>([id]);
  let current = id;
  for (;;) {
    const next = registry.renamed.get(current);
    if (next === undefined) break;
    if (seen.has(next)) {
      const start = [id, ...chain].indexOf(next);
      return { kind: "cycle", cycle: [id, ...chain].slice(start) };
    }
    chain.push(next);
    seen.add(next);
    current = next;
  }
  return chain.length === 0 ? { kind: "unchanged", id } : { kind: "renamed", id: current, chain };
}

function entries(value: unknown, key: string, fail: (m: string) => void): [string, unknown][] {
  if (value === undefined || value === null) return [];
  if (typeof value !== "object" || Array.isArray(value)) {
    fail(`'${key}' must be a mapping`);
    return [];
  }
  return Object.entries(value as Record<string, unknown>);
}

/** Each rename cycle once, rotated to start at its smallest ID. */
function findCycles(renamed: Map<string, string>): string[][] {
  const cycles = new Map<string, string[]>();
  for (const start of renamed.keys()) {
    const path: string[] = [];
    const index = new Map<string, number>();
    let current: string | undefined = start;
    while (current !== undefined && !index.has(current)) {
      index.set(current, path.length);
      path.push(current);
      current = renamed.get(current);
    }
    if (current === undefined) continue;
    const cycle = path.slice(index.get(current));
    const min = cycle.reduce((a, b) => (b < a ? b : a));
    const rotated = [...cycle.slice(cycle.indexOf(min)), ...cycle.slice(0, cycle.indexOf(min))];
    cycles.set(rotated.join(","), rotated);
  }
  return [...cycles.values()];
}
