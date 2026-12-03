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

export const MANAGED_TAG = "OPENSPEC-ARCH";
/** What follows the tag in the managed block's BEGIN marker: its format version. */
export const MANAGED_ARGUMENT = " v:(\\d+)";
export const SCHEMA_DIR = "openspec/schemas/arch";
export const SKILL_DIRS = [".agents/skills", ".claude/skills"] as const;
export const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"] as const;

export const MANAGED_BODY = `## Architecture (openspec-arch)

This project keeps persistent architecture in \`openspec/architecture/\`, managed with openspec-arch. Text under a \`What holds\` heading is governing: the guarantees other work relies on. \`§id\` cites an ID.

- Start a session with \`openspec-arch prime\`. Before relying on architecture, get it with \`openspec-arch context <id>…\` (or \`--bead <id>\`, \`--change <c>\`). If it lists anything as omitted, fetch that before working.
- To change governing text, propose an overlay in a change (\`openspec-arch overlay <id> --change <c>\`) and ask the maintainer to accept it. Never run \`openspec-arch accept\`.
- When text you depend on changed, record a review with \`openspec-arch review <id>\`; editing never clears an obligation.
- Run \`openspec-arch validate\` before committing, and \`openspec-arch archive-check <c>\` before archiving a change.
- Skills: \`openspec-arch\` (finding and reading architecture), \`openspec-arch-design\` (proposing changes), \`openspec-arch-maintain\` (reviews and triage), \`openspec-arch-apply\` (applying \`arch\` changes).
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

/** Plan installing the schema, skills and managed block into a project, read through a snapshot. */
export function planInit(root: string, source: FileSource): InitPlan {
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
    if (dir !== ".agents/skills" && !existsSync(join(root, dir))) continue;
    for (const skill of shippedSkills()) mirror(join(packageRoot(), "skills", skill), `${dir}/${skill}`);
  }
  for (const file of INSTRUCTION_FILES) {
    const r = source.read(file);
    const result = withManagedBlock(r.kind === "ok" ? r.text : undefined);
    if ("refused" in result) plan.refused.push(`${file}: ${result.refused}`);
    else want(file, result.text);
  }
  return plan;
}
