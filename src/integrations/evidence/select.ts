import type { ArchConfig } from "../../config.js";
import { CodebaseMemoryProvider } from "../codebase-memory/index.js";
import type { Provider } from "./index.js";

/**
 * The provider a project uses: by `evidence.provider` in arch.yaml. `auto`
 * (the default) and `codebase-memory` both use Codebase Memory when its CLI
 * is found; `none` turns discovered evidence off.
 */
export function selectProvider(config: ArchConfig, root: string, env?: NodeJS.ProcessEnv): { provider?: Provider; reason: string } {
  if (config.evidence.provider === "none") return { reason: "turned off in arch.yaml (evidence.provider: none)" };
  const bin = env?.["OPENSPEC_ARCH_CODEBASE_MEMORY"];
  return { provider: new CodebaseMemoryProvider({ root, ...(env === undefined ? {} : { env }), ...(bin === undefined || bin === "" ? {} : { bin }) }), reason: "" };
}
