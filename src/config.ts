import { parse as parseYaml } from "yaml";
import { diagnostic, type Diagnostic } from "./diagnostics.js";
import type { FileSource } from "./integrations/git/file-source.js";

export const CONFIG_PATH = "openspec/arch.yaml";

/**
 * `openspec/arch.yaml` (design D8). Each task group adds the keys it owns;
 * keys reserved for later groups are accepted without effect.
 */
export interface ArchConfig {
  /** Globs of source files scanned for implementation citations. */
  sources: string[];
  /** Globs of test files scanned for verification citations. Tests win over sources. */
  tests: string[];
  /** Globs of instruction files (AGENTS.md, CLAUDE.md, skills, READMEs) tracked as freshness consumers. They win over sources and tests. */
  instructions: string[];
  /** IDs whose changes create one triage obligation instead of per-consumer suspicion (their descendants too). */
  principles: string[];
  /** Finding types reported as errors instead of their usual severity, e.g. `suspect-relationship`. */
  blocking: string[];
  limits: {
    /** Estimated tokens (characters ÷ 4) above which a governing slice is reported as oversized. */
    governingTokens: number;
    /** Governing consumers above which an ID is reported as high fan-out. */
    fanOut: number;
  };
  /** Context budgets in estimated tokens (characters ÷ 4). */
  budgets: {
    /** `context`. */
    context: number;
    /** Each read or search hook call: `context --file`, `context --search-output`. */
    hook: number;
    /** `prime`. */
    prime: number;
  };
  /** Harness hooks. */
  hooks: {
    /**
     * Before a bead write citing governing text the session hasn't seen: `block` stops it once and shows the
     * text; `after` lets it run and adds the text afterwards.
     */
    beadWrites: "block" | "after";
  };
  /** Discovered code evidence: `auto` uses Codebase Memory when its CLI is found; `none` turns it off. */
  evidence: {
    provider: "auto" | "none" | "codebase-memory";
  };
}

const RESERVED_KEYS = new Set<string>();

export function defaultConfig(): ArchConfig {
  return {
    sources: [],
    tests: [],
    instructions: [],
    principles: [],
    blocking: [],
    // From the sd-scripts measurements (docs/qualification.md): a slice must fit, with its ancestors and notices,
    // in the hook budget (2000), so a Read can show it whole; 25 governing consumers flags the few central decisions.
    limits: { governingTokens: 1500, fanOut: 25 },
    budgets: { context: 24000, hook: 2000, prime: 3000 },
    hooks: { beadWrites: "block" },
    evidence: { provider: "auto" },
  };
}

export function readConfig(source: FileSource): { config: ArchConfig; diagnostics: Diagnostic[] } {
  const config = defaultConfig();
  const diagnostics: Diagnostic[] = [];
  const fail = (message: string): void => void diagnostics.push(diagnostic("malformed-config", "error", message, CONFIG_PATH));

  const read = source.read(CONFIG_PATH);
  if (read.kind === "missing") return { config, diagnostics };
  if (read.kind === "error") {
    diagnostics.push(diagnostic("unreadable", "error", `could not read '${CONFIG_PATH}': ${read.message}; defaults were used`, CONFIG_PATH));
    return { config, diagnostics };
  }
  let data: unknown;
  try {
    data = parseYaml(read.text);
  } catch (error) {
    fail(`arch.yaml is not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    return { config, diagnostics };
  }
  if (data === null || data === undefined) return { config, diagnostics };
  if (typeof data !== "object" || Array.isArray(data)) {
    fail("arch.yaml must be a mapping");
    return { config, diagnostics };
  }
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (key === "sources" || key === "tests" || key === "instructions" || key === "principles" || key === "blocking") {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) fail(`'${key}' must be a list of strings`);
      else config[key] = value as string[];
    } else if (key === "limits") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        fail("'limits' must be a mapping");
        continue;
      }
      for (const [name, limit] of Object.entries(value as Record<string, unknown>)) {
        if (name !== "governingTokens" && name !== "fanOut") {
          diagnostics.push(diagnostic("unknown-config-key", "warning", `unknown key 'limits.${name}' in arch.yaml`, CONFIG_PATH));
        } else if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) {
          fail(`'limits.${name}' must be a positive integer`);
        } else {
          config.limits[name] = limit;
        }
      }
    } else if (key === "budgets") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        fail("'budgets' must be a mapping");
        continue;
      }
      for (const [name, budget] of Object.entries(value as Record<string, unknown>)) {
        if (name !== "context" && name !== "hook" && name !== "prime") {
          diagnostics.push(diagnostic("unknown-config-key", "warning", `unknown key 'budgets.${name}' in arch.yaml`, CONFIG_PATH));
        } else if (typeof budget !== "number" || !Number.isInteger(budget) || budget < 1) {
          fail(`'budgets.${name}' must be a positive integer`);
        } else {
          config.budgets[name] = budget;
        }
      }
    } else if (key === "hooks") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        fail("'hooks' must be a mapping");
        continue;
      }
      for (const [name, setting] of Object.entries(value as Record<string, unknown>)) {
        if (name !== "beadWrites") diagnostics.push(diagnostic("unknown-config-key", "warning", `unknown key 'hooks.${name}' in arch.yaml`, CONFIG_PATH));
        else if (setting !== "block" && setting !== "after") fail("'hooks.beadWrites' must be 'block' or 'after'");
        else config.hooks.beadWrites = setting;
      }
    } else if (key === "evidence") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        fail("'evidence' must be a mapping");
        continue;
      }
      for (const [name, setting] of Object.entries(value as Record<string, unknown>)) {
        if (name !== "provider") diagnostics.push(diagnostic("unknown-config-key", "warning", `unknown key 'evidence.${name}' in arch.yaml`, CONFIG_PATH));
        else if (setting !== "auto" && setting !== "none" && setting !== "codebase-memory") fail("'evidence.provider' must be 'auto', 'none' or 'codebase-memory'");
        else config.evidence.provider = setting;
      }
    } else if (!RESERVED_KEYS.has(key)) {
      diagnostics.push(diagnostic("unknown-config-key", "warning", `unknown key '${key}' in arch.yaml`, CONFIG_PATH));
    }
  }
  return { config, diagnostics };
}
