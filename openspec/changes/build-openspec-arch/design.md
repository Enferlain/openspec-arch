# Design

## Context

See proposal.md for motivation. The agreed design is [docs/proposal/openspec-arch-proposal.md](../../../docs/proposal/openspec-arch-proposal.md), and the specs in this change state the required behavior. This document covers how the tool is built.

The repository has no code yet. The environment has Node 24 and pnpm, OpenSpec 2.2.0 (installed globally through pnpm), bd 1.3.2, and optionally the `codebase-memory` CLI. The first real content to test against is the committed trainer rework in `~/Projects/sd-scripts`:
- design.md is 7,000 lines;
- the main specs hold 84 uniquely named requirements;
- code and tests cite D-numbers about 400 times.

That content is used read-only, as fixtures copied into tests, and as a manual qualification target.

## Goals / Non-Goals

**Goals:**
- One CLI that holds all parsing and policy. Hooks, skills and CI contain none.
- Every command is deterministic and fast enough for hooks: a cached `context --file` under about 300 ms on a repository the size of sd-scripts.
- All durable state is Git-tracked, deterministic YAML. All other state can be rebuilt.

**Non-Goals:**
- No server, database, embeddings or LLM calls.
- No custom AST or call-graph analysis. Code evidence comes from the optional provider.
- Distinguishing citations in code comments from citations in string literals. The scanner treats both as citations; see Risks.
- Adapters other than Claude Code. They are documented only.

## Decisions

### D1. TypeScript on Node, ESM, distributed through npm

The runtime is Node ≥20.19, the same floor as OpenSpec. The language is TypeScript in strict mode, built with `tsc` to ESM. Tests use vitest, and pnpm is the package manager.

- **Alternative: Python.** It's the maintainer's main language. Rejected because Node is guaranteed wherever OpenSpec runs, and it matches the skills installer and the OpenCode/OMP plugin APIs.
- **Alternative: Bun-compiled binary.** Rejected for now. A single binary is an optimization that can be added later without a design change.

### D2. Markdown parsing with mdast and GFM

`mdast-util-from-markdown` with the GFM extensions (tables, strikethrough) parses each document into a tree with exact source positions. Everything below works on this tree:
- section boundaries;
- `What holds` slices;
- ID comments;
- citation extraction, which skips `code` and `inlineCode` nodes;
- the canonical rendering used for fingerprints.

Frontmatter is split off before parsing and read with the `yaml` package.

- **Alternative: line-based regex parsing.** Rejected. It can't reliably tell code fences, nested lists and tables apart, and fingerprints have to tell them apart.

### D3. Module layout

The modules follow the proposal's suggested structure:

```text
src/
  cli/              command definitions, argument parsing, output formatting (text/JSON), exit codes
  documents/        parse, sections, ids, governing slices, ids.yaml registry, mv
  references/       citation grammar, location semantics, §spec slugs, code/test/bead scanning
  fingerprints/     canonical rendering, normalizer versions, hashing
  model/            the project model: accepted tree + overlays per change, resolution, reverse index
  authority/        computed authority, acceptance records, editorial, accept/withdraw transactions
  freshness/        review records, suspicion, indirect impact, principle triage
  context/          closure, fill order, budgets, notices, dedupe ledger, prime
  validation/       checks, findings, scoped/staged/CI snapshots
  maintenance/      finding→bead mapping, review packages
  migration/        inventory, legacy crosswalk, rewrites
  integrations/
    openspec/       CLI wrapper, spec parsing via documented file format, archived RENAMED deltas
    beads/          bd CLI wrapper (--json)
    codebase-memory/ provider
    git/            snapshots (working tree, index, revision), git-path, hooks chaining
  adapters/claude-code/   hook entry script + settings fragment
schemas/arch/       OpenSpec schema
skills/             openspec-arch skills
docs/               user docs, adapter docs
```

`model` is the hub. It builds an immutable snapshot of the project from one of three sources:
- the working tree;
- the Git index;
- a revision.

Every command works against a snapshot. That's how validation checks the staged snapshot for pre-commit and a given revision for CI with the same code (spec: architecture-validation).

### D4. Snapshots and caching

A snapshot is read through a `FileSource` interface with three implementations: working tree, `git show :path` for the index, and `git show <rev>:path` for a revision. Parsed documents are cached under `$(git rev-parse --git-path openspec-arch)/cache/`, keyed by content hash. That makes the cache worktree-local, untracked and safe to delete. Hooks only use the working-tree source, which goes through the cache.

- **Alternative: a persistent index file in the repository.** Rejected. It would be derived state that can drift from the files it describes.

### D5. Canonical rendering for fingerprints

The renderer walks the mdast tree of a slice and writes a canonical text form:
- paragraph text with whitespace runs collapsed;
- emphasis as `*…*`, strong as `**…**`;
- list items with fixed markers, keeping nesting depth and whether the list is ordered;
- table rows as cell text trimmed and joined with `|`;
- code blocks verbatim, with their language.

For a section, the sorted `requires` set is appended. The fingerprint is `sha256:` plus the hex digest. The rendering rules are versioned as `normalizer: 1`, and each version stays callable so older records can be checked against it (spec: architecture-freshness, versioned normalization).

### D6. Resolution model and overlays

`model` holds the accepted tree plus, for each change, a set of overlay documents keyed by relative path. An overlay is a whole-document replacement, and its effect is computed per document, not per ID.
- To build change `c`'s view, start from the accepted tree. For each of `c`'s overlay documents, remove every ID declared by the accepted document at that path, then add every ID the overlay declares. An ID the overlay leaves out is removed in `c`'s view and never falls back to accepted text. A section moved between two overlaid documents resolves to its new home. A section that appears in an overlay while still declared in a non-overlaid accepted document is a duplicate (spec: architecture-acceptance).
- Other changes are only consulted to produce notices.
- `accept` works per overlay document. A section ID given to it selects the overlay document containing it. The confirmation shows the document's ID diff: added, changed and removed IDs.
- An overlay file holds the whole replacement document at the same relative path. Its `base` is written in the overlay's frontmatter as `arch-base: sha256:…`, computed over the full canonical rendering of every unit it replaces.
- `openspec-arch overlay <id> --change <c>` creates an overlay by copying the accepted document and recording its base. This gives agents a correct starting point and spares them computing hashes.
- An overlay whose text is identical to the accepted text counts as "reconciled". The archive gate accepts it and the tool removes it (spec: architecture-acceptance, archive gate).

### D7. Transactional acceptance

`accept` works in four steps:
1. Compute every file write and deletion in memory: promoted documents, removed overlays, acceptance records and carried-over reviews.
2. Build a model of the resulting tree and validate it. Any error aborts before anything is written.
3. Write a journal to `$(git-path)/openspec-arch/accept.journal` listing the original contents.
4. Write each file to a temporary sibling and rename it into place, then delete the journal.

If the journal exists when a command starts, the tool restores the original contents first and reports the interrupted acceptance. `withdraw` and `mv` use the same mechanism.

- **Alternative: a Git commit as the transaction.** Rejected. It would commit unrelated staged changes and take control of the user's commits away from them.

### D8. Records and their files

| Record | Path | Notes |
|---|---|---|
| Review | `openspec/.arch/reviews/<consumer-id>.yaml`, `openspec/changes/<c>/.arch/reviews/<consumer-id>.yaml` | Per-relationship fingerprints for both sides |
| Acceptance | `openspec/.arch/acceptance/<id>.yaml` | Latest acceptance plus editorial chain and `seen` marker |
| Principle triage | `openspec/.arch/triage/<principle-id>.yaml` | Fingerprint triaged against, affected consumers chosen |
| Bead finding map | Bead metadata keys `openspec_arch.finding` and `openspec_arch.revision` (bd accepts only `[a-zA-Z_][a-zA-Z0-9_./]*` as a key, so not `openspec-arch`) | Set through `bd create --metadata` and `bd update --set-metadata`; no repository state |
| Bead review baseline | Bead metadata key `openspec_arch.reviewed`: JSON with the normalizer, the commit, and a map from cited reference to fingerprint | Written only by `review --bead`; other bead updates never touch it |

All YAML is written by one serializer with fixed key order, dependencies sorted by ID, and a `version: 1` header. `review` implements the stale-write check by comparing a hash of the record file and the fingerprints taken when the review was presented with the values just before writing.

Configuration lives in `openspec/arch.yaml`:
- budgets;
- enrolled source, test and instruction-consumer globs;
- principle IDs;
- slice size limits;
- which obligations block.

Defaults apply when it's absent.

### D9. Context assembly

Context is assembled in three steps:
1. Compute the closure: the target, applicable principles, ancestors' governing text, and the governing-dependency closure by breadth-first search ordered by distance then ID. Each node is visited once, and a cycle is reported when a back edge is found.
2. Collect the notices.
3. Fill the budget in the order the spec gives:
   - notices first, capped at 20% of the budget, collapsing to counts beyond that;
   - then whole slices until the next one doesn't fit;
   - then the omitted list.

The first explicitly requested slice is always emitted. Exit code 3 marks an incomplete result. The JSON output has the same content as the text output, plus `complete`, `omitted` and `budget` fields.

The dedupe ledger is `$(git-path)/openspec-arch/sessions/<session-id>.json`. It maps each ID to the fingerprint last shown. `openspec-arch session --compacted <id>` clears it, and ledgers older than 7 days are pruned whenever one is written.

### D10. OpenSpec from the snapshot, Beads as live state

- **OpenSpec specs come from the snapshot.** `integrations/openspec` parses spec files in OpenSpec's documented format through the same `FileSource` as architecture (D4):
  - main specs (`openspec/specs/**/spec.md`);
  - active change deltas;
  - archived deltas.

  Validating the index or a revision therefore never mixes in working-tree specs.
- **The spec model can apply a change's deltas.** It handles ADDED, MODIFIED, REMOVED and RENAMED, which gives:
  - each change's view;
  - pending-reference detection in accepted architecture;
  - the archive check's evaluation of the specs as they will be after the sync (spec: architecture-references, architecture-acceptance).
- **The OpenSpec CLI** is used only for `openspec --version` and lifecycle detection. Lifecycle integration is enabled only when the detected version supports `lifecycle:`.
- **A contract test guards against format drift.** It compares the parser with `openspec show --type spec --json` on fixture specs under the installed OpenSpec, and fails when the two disagree.
- **Beads** is live external state, accessed only through `bd … --json`:
  - `show` and `list` to read citations, `created_at`, metadata and status;
  - `create` and `update` (including `--set-metadata`) for maintenance and bead reviews;
  - `memories` for migration.

  Findings that depend on bead data say they were read live.
- **A bead's baseline per cited reference:**
  - the fingerprint recorded under `openspec_arch.reviewed`, if there is one;
  - otherwise, the governing content at the last commit before its `created_at`.

  `created_at` never changes, so ordinary progress updates can't reset a baseline (spec: architecture-maintenance).

### D11. Claude Code adapter

The adapter is one Node entry script, `openspec-arch hook claude-code <event>`. It reads the hook's JSON payload from stdin and calls the same in-process functions as the CLI commands, which avoids starting a second process. It writes the result as additional context.

| Event | Matcher | Action |
|---|---|---|
| SessionStart | startup, resume | `prime` |
| SessionStart | compact | `session --compacted`, then `prime` |
| PostToolUse | Read | `context --file … --lines …` for architecture paths |
| PostToolUse | Grep, Bash | search context from output `path:line:` prefixes |
| PreToolUse | Bash running `bd create` or `bd update` | block once with the cited governing text if it hasn't been shown this session at its current fingerprint; otherwise allow |
| PostToolUse | Bash running `bd create` or `bd update` | report cited IDs that don't resolve |

No hook runs while the agent is composing a bead. The earliest point is the finished command. Blocking it once with the governing text lets the agent revise the bead before it lands. The session ledger (D9) records what was shown, so a retry, or a bead whose cited text was already shown, runs unblocked. Pre-write blocking can be switched off in `arch.yaml`. The adapter then adds the text after the write instead.

`openspec-arch init --adapter claude-code` writes these into `.claude/settings.json`, merging with existing hooks, together with a permission `ask` rule for `Bash(openspec-arch accept:*)`. Each hook has a time limit. A failure becomes a note in the agent's context, never a block. The deliberate bead-write block is the one exception.

The exact payload field names are verified against the installed Claude Code before this is built (task 10.1): session ID, compaction source, PostToolUse output for Read, Grep and Bash, and how PreToolUse blocks with a reason. Anything that differs changes only this adapter.

The active change is taken from, in order:
1. a path inside `openspec/changes/<c>/`;
2. a per-session selection made with `openspec-arch use <change>`, stored in the session ledger;
3. none.

The branch-name fallback from the proposal is left out. Branch names aren't reliably change names, and guessing wrong would show one change's proposals inside another.

### D12. CLI surface

The CLI surface is the proposal's surface plus commands the specs require:
- `init`, `overlay`, `withdraw`, `editorial`, `seen`;
- `triage`, `use`, `session`, `generate`;
- `migrate inventory`, `migrate rewrite-legacy`;
- `hook`.

Every command supports `--json`. Exit codes are:
- 0 for success;
- 1 for findings or a refused operation;
- 2 for usage errors;
- 3 for incomplete context.

### D13. Building and testing against real content

Each module group is tested with small fixture repositories created in temporary directories, and Git is used for real in tests rather than mocked. One larger fixture comes from a copied extract of the sd-scripts run-state material (D6, D7, D8, D19 and the `library/runstate` docstrings). It's used for:
- end-to-end tests of migration, context, freshness and acceptance;
- replaying the incidents listed in the proposal, §13.

This repository adopts openspec-arch for its own architecture once acceptance works (task group 13). That way the tool is exercised on itself before archive.

## Risks / Trade-offs

- **[Code scanner counts citations in string literals]** → It's documented as a limitation. Files can be excluded through `arch.yaml`, and a `§` that isn't followed by a valid ID is never a citation. Syntax-aware scanning can come later through the provider.
- **[Fingerprints treat a paraphrase as a change]** → This is inherent to hashing. Editorial entries make rewording cheap, and the review fast path shows the reason.
- **[Terminal-only acceptance adds friction in VS Code]** → It's accepted as the price of the safeguard. The permission rule adds a second prompt rather than replacing it.
- **[OpenSpec CLI output or delta format changes]** → All OpenSpec access goes through `integrations/openspec`, contract-tested against the installed version. The version is reported in `status`.
- **[Lifecycle actions not released]** → The archive check also runs from skill instructions. Lifecycle integration is enabled only when detected.
- **[Hook latency on large repositories]** → The parse cache is keyed by content hash, and hooks parse only the files touched. If the time limit is exceeded, a note replaces the context.
- **[Spec parser drifts from OpenSpec's format]** → A contract test against the installed `openspec show --json` catches drift. The parser lives only in `integrations/openspec`.
- **[Pre-write bead blocking annoys agents]** → It blocks once per unseen governing text per session, and it can be switched off.
- **[Interrupted acceptance]** → The journal is restored on the next command, and the restoration is reported.

## Migration Plan

This is a new tool, so there's nothing to deploy in this repository beyond building it.
- **Adopting it in a project:** `openspec-arch init`, then `migrate inventory`, extraction, and `accept --import` per area.
- **Rolling back:** delete `openspec/architecture/`, `openspec/.arch/`, `openspec/arch.yaml`, the schema, the skills and the managed block, and remove the chained hook. Stock OpenSpec and Beads keep working, because nothing of theirs was changed.

## Open Questions

- The exact Claude Code hook payload fields (task 10.1). Only the adapter's input mapping depends on them.
- The default slice size limit for the oversized-slice warning. It's configurable, and will be set from the sd-scripts fixture's distribution.
