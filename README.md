# openspec-arch

An extension of [OpenSpec](https://github.com/Fission-AI/OpenSpec) for large,
evolving architecture. It keeps an accepted architecture in
`openspec/architecture/` that outlives individual changes, addresses its parts
by stable IDs, gives agents the governing text their work depends on, and
tracks which documents need review when what they depend on changes.

OpenSpec keeps the change lifecycle and the specs. Beads keeps the work.

## Installation

Requires Node 20.19 or later and Git; OpenSpec (`openspec`) for the change workflow, and optionally
[Beads](https://github.com/gastownhall/beads) (`bd`) for work tracking and
[Codebase Memory](https://github.com/DeusData/codebase-memory-mcp) for code evidence. Not on npm yet; install
from GitHub, which builds it:

```sh
npm install -g github:Enferlain/openspec-arch
openspec-arch --version
```

Or from a checkout: `pnpm install`, then put `node <checkout>/dist/cli/index.js` on the path (`npm link`, or a two-line wrapper script).

## Usage

In a Git repository using OpenSpec:

```sh
openspec-arch init                       # the arch schema, the agent skills, a block in AGENTS.md/CLAUDE.md
openspec-arch init --adapter claude-code # also Claude Code hooks: context on reads and searches, bead checks
openspec-arch init --adapter codex       # the same hooks for Codex (trust them in Codex once)
openspec-arch git-hooks install          # validate the staged snapshot before each commit
```

Write architecture in `openspec/architecture/` (see [documents](docs/documents.md)), or bring existing design
text in ([migration](docs/migration.md)); the maintainer accepts it at a terminal (`openspec-arch accept`).
Then agents start sessions with `openspec-arch prime`, fetch the governing text their work depends on with
`openspec-arch context <id>`, propose changes to it through overlays in OpenSpec changes
(`openspec new change <c> --schema arch`), and `openspec-arch status` lists what needs review. The skills
installed by `init` tell agents how.

To upgrade, install again, then `openspec-arch init --check` reports what is out of date and `openspec-arch
init` (with the same `--adapter`) updates it.

## Status

All 13 task groups are implemented (69 of 69 tasks),
tracked in the OpenSpec change
[`build-openspec-arch`](openspec/changes/archive/2026-12-06-build-openspec-arch/),
now archived; its requirements are the main specs in
[`openspec/specs/`](openspec/specs/). It isn't published yet.

Working now:

| Command | What it does |
|---|---|
| `openspec-arch prime` | Session-start orientation: areas, principles, active change, open obligations |
| `openspec-arch index [<id>]` / `search <words>` | Navigate areas; find IDs (rank never confers authority) |
| `openspec-arch context <id>…` | The governing text work depends on, within a budget, listing anything mandatory left out; also for a change, a bead, a spec, a file range or search output |
| `openspec-arch use <c>` / `session <id> --compacted` | A session's active change; forget what it was shown |
| `openspec-arch validate` | Checks architecture, references, specs and review records, on the working tree, the staged snapshot (`--staged`) or a commit (`--ci`); scoped by `--area` or `--since`; `--fix` rewrites citations of renamed IDs |
| `openspec-arch impact <id>` | Everything that cites an ID or `spec:` reference; `--diff` shows what governing changes since a revision affect, ending with candidates from a code-evidence provider (Codebase Memory) or a note that none is available |
| `openspec-arch status` | Open obligations: unaccepted text, overlays needing a rebase, unseen editorial entries, reviews and triage |
| `openspec-arch review <consumer>` | Shows a consumer's governing dependencies, and what changed, and records a review; `--bead <id>` records that a bead was reconciled with what it cites |
| `openspec-arch triage <principle>` | Records which consumers a changed principle affects |
| `openspec-arch migrate inventory <file>…` / `rewrite-legacy` | Inventories existing design text (headings, historical identifiers like `D19` and every citation of them, what isn't mapped yet, memory candidates); rewrites legacy citations to `§id` only where confirmed |
| `openspec-arch maintain` | Lists the beads findings would become (`--apply` writes them through bd, one bead per finding); `--package <area>` prepares a review package for an agent, `--report` records its findings as proposals |
| `openspec-arch overlay <id> --change <c>` | Starts a change's proposal from the accepted document, recording its base; `--rebase` updates the base |
| `openspec-arch accept <id>…` | Accepts proposed (`--change`) or edited governing text, at an interactive terminal only, as one transaction; `--import --from <file>:<lines>` accepts migrated text as a baseline with its provenance |
| `openspec-arch editorial <id>` / `seen` | Records a rewording that keeps the meaning; the maintainer marks entries seen |
| `openspec-arch withdraw --change <c> <id>` | Withdraws an overlay from a change |
| `openspec-arch mv <old> <new>` | Renames an ID: declaration, `ids.yaml`, citations and records |
| `openspec-arch archive-check <c>` | Checks a change can be archived: no overlays left, no citation broken by its spec sync, no blocking obligation |
| `openspec-arch init [--adapter claude-code\|codex]…` | Installs the `arch` schema, the agent skills and the managed block in `AGENTS.md`/`CLAUDE.md`; with an adapter, Claude Code or Codex hooks that add context on reads (including shell reads) and searches and check bead writes |
| `openspec-arch generate` | Rebuilds architecture blocks generated into instruction files |
| `openspec-arch git-hooks install` | Adds a pre-commit block that validates the staged snapshot |

The Claude Code and Codex adapters are
built; `docs/adapters/` maps the others (OpenCode, OMP, Hermes,
Antigravity) onto their hook systems. OpenSpec has no lifecycle actions yet, so
the archive check runs from the skills.

## Documentation

- [Architecture documents](docs/documents.md): IDs, sections, `What holds`, `ids.yaml`
- [References](docs/references.md): `§` citations, what they mean where, resolution, `impact`
- [Validation](docs/validation.md): checks, snapshots, scopes, findings, the pre-commit hook
- [Freshness](docs/freshness.md): review records, suspicion, triage, `impact --diff`
- [Acceptance](docs/acceptance.md): authority, overlays, `accept`, editorial entries, `mv`, the archive check
- [Context](docs/context.md): `prime`, `index`, `search`, `context`, budgets, sessions
- [OpenSpec integration](docs/openspec.md): setup, the `arch` schema, the workflow, agent guidance, generated blocks
- [Maintenance](docs/maintenance.md): findings to beads, bead baselines, review packages, code evidence
- [Migration](docs/migration.md): inventory, extraction, the legacy crosswalk, imported baselines, confirmed rewrites
- [Qualification](docs/qualification.md): the end-to-end check, measurements on sd-scripts, incident replay
- [Adapters](docs/adapters/claude-code.md): Claude Code and [Codex](docs/adapters/codex.md) (built, with captured hook payloads), and [OpenCode](docs/adapters/opencode.md), [OMP](docs/adapters/omp.md), [Hermes](docs/adapters/hermes.md), [Antigravity](docs/adapters/antigravity.md)

The design is in the [proposal](docs/proposal/openspec-arch-proposal.md),
the archived change's [design](openspec/changes/archive/2026-12-06-build-openspec-arch/design.md)
and the [specs](openspec/specs/). The two scratchpads in
[`docs/proposal/archive/`](docs/proposal/archive/) are the earlier drafts the
proposal consolidates, written under the earlier name `openspec-modular`.

## Development

Requires Node 20.19 or later and pnpm.

```sh
pnpm install
pnpm build        # compile to dist/
pnpm test         # build, then run the tests
pnpm typecheck
node dist/cli/index.js --help
```

`npm link` (or a wrapper script running `node dist/cli/index.js`) puts `openspec-arch` on the path. `node scripts/qualification/measure-sd-scripts.mjs`
repeats the [qualification](docs/qualification.md) measurements on an sd-scripts checkout. Work is tracked with
[Beads](https://github.com/gastownhall/beads) (`bd ready`).
