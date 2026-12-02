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
  limits: {
    /** Estimated tokens (characters ÷ 4) above which a governing slice is reported as oversized. */
    governingTokens: number;
    /** Governing consumers above which an ID is reported as high fan-out. */
    fanOut: number;
  };
}

const RESERVED_KEYS = new Set(["instructions", "principles", "budgets", "blocking", "hooks"]);

export function defaultConfig(): ArchConfig {
  // Provisional limits; task 13.3 sets the defaults from measurements on real content.
  return { sources: [], tests: [], limits: { governingTokens: 2000, fanOut: 25 } };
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
    if (key === "sources" || key === "tests") {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) fail(`'${key}' must be a list of glob strings`);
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
    } else if (!RESERVED_KEYS.has(key)) {
      diagnostics.push(diagnostic("unknown-config-key", "warning", `unknown key '${key}' in arch.yaml`, CONFIG_PATH));
    }
  }
  return { config, diagnostics };
}
