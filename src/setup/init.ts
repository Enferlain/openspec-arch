/**
 * `openspec-arch init` (spec: openspec-integration, opt-in arch schema;
 * agent-guidance, shipped skills, managed instruction block): install the
 * `arch` schema, the skills and the managed block. Nothing of OpenSpec's is
 * touched: not `openspec/config.yaml`, not its skill folders, not text
 * outside our block. Re-running updates only what is ours.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { PlannedWrite } from "../authority/transaction.js";
import type { FileSource } from "../integrations/git/file-source.js";
import { packageRoot } from "../version.js";
import { eolOf, findBlocks, withEol } from "./blocks.js";
import { mergeClaudeSettings, SETTINGS_PATH } from "./claude-code.js";

export const MANAGED_TAG = "OPENSPEC-ARCH";
/** What follows the tag in the managed block's BEGIN marker: its format version. */
export const MANAGED_ARGUMENT = " v:(\\d+)";
export const SCHEMA_DIR = "openspec/schemas/arch";
export const SKILL_DIRS = [".agents/skills", ".claude/skills"] as const;
export const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"] as const;

export const MANAGED_BODY = `## Architecture (openspec-arch)

Persistent architecture lives in \`openspec/architecture/\`. \`What holds\` and \`requires\` establish governing constraints. \`§id\` cites architecture; \`§spec:<capability>/<requirement>\` cites a requirement.

- Start sessions with \`openspec-arch prime\`. Before planning, implementing or reviewing work governed by architecture, retrieve the relevant context with \`openspec-arch context <id>…\` or \`--bead <id>\`. Include \`--change <c>\` when working within a change. Retrieve all omitted mandatory context before proceeding.
- Treat accepted architecture as authoritative. Proposed overlays govern only their change's proposed implementation; unaccepted text is not an agreed decision.
- Propose changes to governing meaning through overlays. Only the maintainer may accept them. Never run \`openspec-arch accept\`. Use \`editorial\` only for changes that preserve meaning.
- Review affected dependencies explicitly using \`openspec-arch review\`. Editing a document does not resolve a review obligation.
- Run \`openspec-arch validate\` before committing and \`openspec-arch archive-check <c>\` before archiving an \`arch\` change.
- Use the relevant skill: \`openspec-arch\`, \`openspec-arch-design\`, \`openspec-arch-maintain\` or \`openspec-arch-apply\`.
`;

/** The managed block as it is written, with markers. */
export const managedBlock = (): string => `<!-- BEGIN ${MANAGED_TAG} v:1 -->\n${MANAGED_BODY}<!-- END ${MANAGED_TAG} -->`;

/** Every file under a directory of the package, relative to it. */
function shipped(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const path = rel === "" ? name : `${rel}/${name}`;
      if (statSync(join(dir, path)).isDirectory()) walk(path);
      else out.push(path);
    }
  };
  if (existsSync(dir)) walk("");
  return out;
}

/** The skills this package ships, by name. */
export function shippedSkills(): string[] {
  const dir = join(packageRoot(), "skills");
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.startsWith("openspec-arch")).sort() : [];
}

/** Text of a file with the managed block added or updated, or a refusal when its markers are damaged. */
export function withManagedBlock(text: string | undefined): { text: string } | { refused: string } {
  const block = managedBlock();
  if (text === undefined || text === "") return { text: `${block}\n` };
  const scan = findBlocks(text, MANAGED_TAG, MANAGED_ARGUMENT);
  if (scan.kind === "damaged") return { refused: `${scan.message} (line ${scan.line}); fix the markers by hand` };
  const eol = eolOf(text);
  if (scan.blocks.length > 1) return { refused: `it has ${scan.blocks.length} ${MANAGED_TAG} blocks; remove all but one` };
  const existing = scan.blocks[0];
  if (existing !== undefined) return { text: text.slice(0, existing.start) + withEol(block, eol) + text.slice(existing.end) };
  const separator = text.endsWith(`${eol}${eol}`) ? "" : text.endsWith(eol) ? eol : `${eol}${eol}`;
  return { text: `${text}${separator}${withEol(block, eol)}${eol}` };
}

export interface InitPlan {
  writes: PlannedWrite[];
  /** Files already as they should be. */
  unchanged: string[];
  refused: string[];
}

/** Plan installing the schema, skills and managed block into a project, read through a snapshot; with `adapter`, the harness adapter too. */
export function planInit(root: string, source: FileSource, options: { adapter?: "claude-code" } = {}): InitPlan {
  const plan: InitPlan = { writes: [], unchanged: [], refused: [] };
  const want = (path: string, content: string | null): void => {
    const r = source.read(path);
    const current = r.kind === "ok" ? r.text : null;
    if (current === content) plan.unchanged.push(path);
    else plan.writes.push({ path, content });
  };
  // The schema and skills are ours: mirrored exactly, files no longer shipped removed.
  const mirror = (from: string, to: string): void => {
    const files = shipped(from);
    for (const f of files) want(`${to}/${f}`, readFileSync(join(from, f), "utf8"));
    for (const existing of source.list(to).files) if (!files.includes(relative(to, existing).split("\\").join("/"))) want(existing, null);
  };
  mirror(join(packageRoot(), "schemas/arch"), SCHEMA_DIR);
  for (const dir of SKILL_DIRS) {
    // `.agents/skills` always; `.claude/skills` where the project has it, since Claude Code reads only that.
    if (dir !== ".agents/skills" && !existsSync(join(root, dir)) && options.adapter !== "claude-code") continue;
    for (const skill of shippedSkills()) mirror(join(packageRoot(), "skills", skill), `${dir}/${skill}`);
  }
  if (options.adapter === "claude-code") {
    const r = source.read(SETTINGS_PATH);
    const merged = r.kind === "error" ? { refused: `it can't be read (${r.message})` } : mergeClaudeSettings(r.kind === "ok" ? r.text : undefined);
    if ("refused" in merged) plan.refused.push(`${SETTINGS_PATH}: ${merged.refused}`);
    else want(SETTINGS_PATH, merged.text);
  }
  for (const file of INSTRUCTION_FILES) {
    const r = source.read(file);
    const result = withManagedBlock(r.kind === "ok" ? r.text : undefined);
    if ("refused" in result) plan.refused.push(`${file}: ${result.refused}`);
    else want(file, result.text);
  }
  return plan;
}
