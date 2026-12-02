/**
 * Diagnostics produced while reading architecture. Validation (task group 5)
 * turns these into findings with stable identities; lower layers only report
 * what they observed.
 */
export type Severity = "error" | "warning" | "advisory";

export interface Diagnostic {
  /** Stable kebab-case code, e.g. `duplicate-id`. */
  code: string;
  severity: Severity;
  message: string;
  /** Repository-relative path the diagnostic is about. */
  path: string;
  /** 1-based line, when the diagnostic points at one. */
  line?: number;
  /** IDs the diagnostic concerns. */
  ids?: string[];
  /**
   * What identifies the finding when its message describes changing state
   * (which side of a relationship changed, which dependencies are still
   * unreviewed). Findings with a key are identified by type, file, IDs and
   * key, never by their message.
   */
  key?: string;
}

export function diagnostic(
  code: string,
  severity: Severity,
  message: string,
  path: string,
  extra: { line?: number | undefined; ids?: string[] | undefined; key?: string | undefined } = {},
): Diagnostic {
  const d: Diagnostic = { code, severity, message, path };
  if (extra.line !== undefined) d.line = extra.line;
  if (extra.ids !== undefined && extra.ids.length > 0) d.ids = extra.ids;
  if (extra.key !== undefined) d.key = extra.key;
  return d;
}
