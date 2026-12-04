/**
 * Code-evidence providers (spec: code-evidence). A provider answers questions
 * about code relationships from its own index. Everything it says is a
 * candidate: it is reported apart from declared citations and never creates a
 * governing dependency, a review obligation or acceptance state. Native
 * commands work without one; a missing or failing provider only reduces the
 * evidence reported, and says so. openspec-arch never asks a provider to
 * reindex.
 */

/** An answer, or why there is none: a question a provider can't answer is not an empty result. */
export type Answer<T> =
  /** `partial`: the provider answered only part of the question (it truncated its output, say), and why. */
  | { kind: "ok"; value: T; partial?: string }
  | { kind: "unsupported"; reason: string }
  | { kind: "failed"; reason: string };

export interface Candidate {
  kind: "symbol" | "caller" | "document" | "test";
  /** A qualified name, or a document section's title. */
  name: string;
  path?: string;
  line?: number;
  /** What it was found through: the changed symbol it calls or mentions. */
  via?: string;
}

export interface Coverage {
  /** `fresh`: the index matches the working tree as far as the provider can tell. */
  state: "fresh" | "stale" | "partial" | "unknown";
  detail: string;
  /** What the state affects: files or directories, when the provider says. */
  scope?: string;
}

export interface Provider {
  name: string;
  /** Whether the provider can be used here, and its version. */
  detect(): Promise<{ available: true; version: string } | { available: false; reason: string }>;
  coverage(): Promise<Answer<Coverage>>;
  /** Symbols changed by the diff, and the base the provider compared with. */
  changedSymbols(diff: { since: string }): Promise<Answer<{ base: string; symbols: Candidate[] }>>;
  /** Consumers of code locations: callers, and documents mentioning them. */
  consumers(symbols: Candidate[]): Promise<Answer<Candidate[]>>;
  /** Symbols related to one (same file, similar, co-changed). */
  relatedSymbols(symbol: Candidate): Promise<Answer<Candidate[]>>;
  affectedTests(diff: { since: string }): Promise<Answer<Candidate[]>>;
  /** Stop whatever is still running (subprocesses); called when the caller stops waiting. */
  cancel?(): void;
}

export type DiscoveredEvidence =
  | { kind: "unavailable"; reason: string }
  | {
      kind: "ok";
      provider: { name: string; version: string };
      coverage: Answer<Coverage>;
      changed: Answer<{ base: string; symbols: Candidate[] }>;
      consumers: Answer<Candidate[]>;
      tests: Answer<Candidate[]>;
    };

/** How long discovered evidence may take in all, by default. */
export const EVIDENCE_DEADLINE_MS = 30_000;

/** What a provider can say about a diff. Failures, and questions still open at the deadline, become answers; nothing here throws. */
export async function discoverEvidence(
  provider: Provider | undefined,
  since: string,
  why = "no code-evidence provider is configured or installed",
  deadlineMs = EVIDENCE_DEADLINE_MS,
): Promise<DiscoveredEvidence> {
  if (provider === undefined) return { kind: "unavailable", reason: why };
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<{ kind: "failed"; reason: string }>((resolve) => {
    timer = setTimeout(() => {
      resolve({ kind: "failed", reason: `the provider took longer than ${Math.round(deadlineMs / 1000)} s in all` });
      provider.cancel?.();
    }, deadlineMs);
  });
  const guard = async <T>(f: () => Promise<Answer<T>>): Promise<Answer<T>> => {
    const answer = (async (): Promise<Answer<T>> => {
      try {
        return await f();
      } catch (error) {
        return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
      }
    })();
    return Promise.race([answer, expired]);
  };
  try {
    const detected = await guard(async () => ({ kind: "ok" as const, value: await provider.detect() }));
    if (detected.kind !== "ok") return { kind: "unavailable", reason: `${provider.name} failed: ${detected.reason}` };
    if (!detected.value.available) return { kind: "unavailable", reason: detected.value.reason };
    // Independent questions at once; consumers need the changed symbols.
    const [coverage, changed, tests] = await Promise.all([guard(() => provider.coverage()), guard(() => provider.changedSymbols({ since })), guard(() => provider.affectedTests({ since }))]);
    const consumers: Answer<Candidate[]> = changed.kind === "ok" ? await guard(() => provider.consumers(changed.value.symbols)) : { kind: "failed", reason: "changed symbols are unknown" };
    return { kind: "ok", provider: { name: provider.name, version: detected.value.version }, coverage, changed, consumers, tests };
  } finally {
    clearTimeout(timer);
  }
}

const where = (c: Candidate): string => (c.path === undefined ? "" : `  ${c.path}${c.line === undefined ? "" : `:${c.line}`}`);
const not = (a: { kind: "unsupported" | "failed"; reason: string }): string => (a.kind === "unsupported" ? `not checked (${a.reason})` : `not checked (failed: ${a.reason})`);

const partialNote = (a: { partial?: string }): string[] => (a.partial === undefined ? [] : [`    partial: ${a.partial}`]);

/** The text section `impact --diff` prints. */
export function renderEvidence(e: DiscoveredEvidence, since: string): string[] {
  if (e.kind === "unavailable") return ["Discovered code evidence: unavailable (" + e.reason + "); declared impact above is complete."];
  const lines = [`Discovered code evidence from ${e.provider.name} ${e.provider.version} (candidates, not declared relationships; nothing here becomes suspect):`];
  if (e.coverage.kind === "ok") {
    const c = e.coverage.value;
    lines.push(`  index: ${c.state}${c.scope === undefined ? "" : ` (${c.scope})`}: ${c.detail}${c.state === "fresh" ? "" : "; not reindexing"}`);
  } else lines.push(`  index: ${not(e.coverage)}`);
  if (e.changed.kind !== "ok") {
    lines.push(`  changed symbols: ${not(e.changed)}`);
  } else {
    const base = e.changed.value.base === since ? "" : ` (compared with the provider's own base, ${e.changed.value.base}, not ${since}; callers and affected tests use it too)`;
    lines.push(`  changed symbols (${e.changed.value.symbols.length})${base}:`, ...partialNote(e.changed), ...e.changed.value.symbols.map((s) => `    ${s.name}${where(s)}`));
  }
  if (e.consumers.kind !== "ok") lines.push(`  candidate consumers: ${not(e.consumers)}`);
  else {
    const callers = e.consumers.value.filter((c) => c.kind !== "document");
    const docs = e.consumers.value.filter((c) => c.kind === "document");
    lines.push(...partialNote(e.consumers), `  candidate callers (${callers.length}):`, ...callers.map((c) => `    ${c.name}${where(c)}${c.via === undefined ? "" : ` → ${c.via}`}`));
    lines.push(`  candidate documents (${docs.length}):`, ...docs.map((c) => `    ${c.name}${where(c)}${c.via === undefined ? "" : ` mentions ${c.via}`}`));
  }
  lines.push(e.tests.kind === "ok" ? `  affected tests (${e.tests.value.length}):` : `  affected tests: ${not(e.tests)}`, ...(e.tests.kind === "ok" ? e.tests.value.map((t) => `    ${t.name}${where(t)}`) : []));
  return lines;
}
