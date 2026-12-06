# Project Instructions for AI Agents

This file provides instructions and context for AI coding agents working on this project.

## This project

openspec-arch is an OpenSpec extension for persistent, addressable architecture: stable IDs and `§id` citations, `What holds` governing text, freshness and review tracking, and (later) acceptance, context and harness adapters. See [README.md](README.md) for status.

- **Design:** [proposal](docs/proposal/openspec-arch-proposal.md); the archived v1 change [`build-openspec-arch`](openspec/changes/archive/2026-12-06-build-openspec-arch/) holds `design.md` (decisions D1–D13) and `tasks.md`, and its requirements are the main specs in [`openspec/specs/`](openspec/specs/). Follow-up work is in beads (`bd ready`); each bead's design field holds its agreed approach.
- **User docs:** [documents](docs/documents.md), [references](docs/references.md), [validation](docs/validation.md), [freshness](docs/freshness.md), [acceptance](docs/acceptance.md), [context](docs/context.md), [OpenSpec integration](docs/openspec.md), [maintenance](docs/maintenance.md), [migration](docs/migration.md), [qualification](docs/qualification.md), [adapters](docs/adapters/). Their examples are checked by `tests/docs/examples.test.ts`; keep them in step with behavior changes.
- **Code:** TypeScript (strict, ESM) in `src/`: `cli/` (commands), `documents/`, `references/`, `fingerprints/`, `freshness/`, `validation/`, `model/` (project loading, views), `integrations/` (Git sources and hooks, OpenSpec specs, beads, code-evidence providers in `evidence/` and `codebase-memory/`, whose tests replay outputs captured in `tests/fixtures/codebase-memory/`). `authority/` (acceptance, overlays, transactions, `mv`), `context/` (context assembly, navigation, session ledger), `setup/` (`init`, managed and generated blocks). The shipped `schemas/arch/` and `skills/` are installed into projects by `init`. `adapters/` (the hook core every harness adapter shares, `shell.ts` for reading shell commands, and the translators `claude-code/` and `codex/`; their tests run on payloads captured in `tests/fixtures/claude-code/` and `tests/fixtures/codex/`). `maintenance/` (findings to beads, bead baselines, review packages and reported findings; tested against a stub `bd` from `tests/helpers/stub-bd.ts`). `migration/` (inventory, legacy citations and confirmed rewrites; `docs/migration.md` is checked step by step on `tests/fixtures/sd-scripts-runstate/`, excerpts of sd-scripts at c6367d93).
- **Commands** (Node ≥ 20.19, pnpm):

  ```bash
  pnpm install
  pnpm build        # compile to dist/
  pnpm test         # builds, then runs vitest
  pnpm typecheck
  node dist/cli/index.js --help
  ```

- **Tests:** a fix for a reported bug gets a regression test under `tests/regressions/` that fails on the code before the fix. Test repositories come from `tests/helpers/git-repo.ts`, which isolates them from the caller's `GIT_*` environment.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:1105d646 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

<!-- BEGIN OPENSPEC-ARCH v:1 -->
## Architecture (openspec-arch)

Persistent architecture lives in `openspec/architecture/`. `What holds` and `requires` establish governing constraints. `§id` cites architecture; `§spec:<capability>/<requirement>` cites a requirement.

- Start sessions with `openspec-arch prime`. Before planning, implementing or reviewing work governed by architecture, retrieve the relevant context with `openspec-arch context <id>…` or `--bead <id>`. Include `--change <c>` when working within a change. Retrieve all omitted mandatory context before proceeding.
- Treat accepted architecture as authoritative. Proposed overlays govern only their change's proposed implementation; unaccepted text is not an agreed decision.
- Propose changes to governing meaning through overlays. Only the maintainer may accept them. Never run `openspec-arch accept`. Use `editorial` only for changes that preserve meaning.
- Review affected dependencies explicitly using `openspec-arch review`. Editing a document does not resolve a review obligation.
- Run `openspec-arch validate` before committing and `openspec-arch archive-check <c>` before archiving an `arch` change.
- Use the relevant skill: `openspec-arch`, `openspec-arch-design`, `openspec-arch-maintain` or `openspec-arch-apply`.
<!-- END OPENSPEC-ARCH -->
