# Tasks

## 1. Package setup

- [x] 1.1 Create `package.json` (name `openspec-arch`, `bin`, `engines.node >=20.19`, ESM), `tsconfig.json` (strict), vitest config and pnpm lockfile; verify `pnpm install`, `pnpm build` and `pnpm test` succeed on an empty test suite
- [x] 1.2 Add the `src/` module layout from design D3 with a CLI entry that prints help and version, plus the shared exit-code and `--json` output conventions (D12); verify `node dist/cli/index.js --help` lists no commands yet and exits 0
- [x] 1.3 Add test helpers that create temporary Git repositories with given files, staged changes and commits; verify a sample test creates a repo, commits and reads it back

## 2. Document model

- [x] 2.1 Implement frontmatter and mdast parsing with source positions (D2), and architecture-location discovery for `openspec/architecture/` and change overlay directories; verify tests for the architecture-location scenarios
- [x] 2.2 Implement document and section IDs, ID-comment parsing with `requires`, ID syntax and duplicate detection, `status:` warning; verify tests for each architecture-documents identity scenario
- [x] 2.3 Implement section tree, parentage by containment, prefix-mismatch warning and `What holds` governing slices; verify tests for parentage and governing-slice scenarios, including nested headings
- [x] 2.4 Implement the `ids.yaml` registry (renamed with chain collapse, removed, legacy) with cycle errors; verify tests for rename-chain and alias-cycle scenarios
- [x] 2.5 Document the document format (frontmatter, ID comments, `What holds`, `ids.yaml`) in `docs/documents.md`; verify every example in it parses in a test

## 3. References

- [x] 3.1 Implement citation extraction from mdast (skipping code and inline code, `\§` escapes, trailing-dot handling) and relationship kinds by location; verify tests for citation-syntax, ignored-citation and location scenarios
- [x] 3.2 Implement redundant and uncited `requires` detection; verify tests for both scenarios
- [x] 3.3 Implement the OpenSpec spec parser over `FileSource` (main specs, change deltas, archived deltas), delta application (ADDED, MODIFIED, REMOVED, RENAMED), `§spec:` slugs, slug-collision errors, derived renames, change-view resolution and pending references in accepted architecture; verify tests using fixtures with an archived rename and a change that adds, renames and removes requirements, plus a contract test against `openspec show --type spec --json`
- [x] 3.4 Implement code/test scanning over globs from `arch.yaml` with scan coverage counts, and bead citation reading through `bd --json`; verify tests for docstring, moved-file and bead-citation scenarios (bd stubbed by a fixture script on PATH)
- [x] 3.5 Implement renamed/removed/unknown citation resolution and the reverse index behind `openspec-arch impact <id>`; verify tests for reverse lookup grouped by kind
- [x] 3.6 Document the citation grammar and relationship table in `docs/references.md`; verify its examples in a test

## 4. Fingerprints and project model

- [x] 4.1 Implement the canonical renderer and `normalizer: 1` (D5), including requires-set inclusion and spec-requirement blocks; verify tests for rewrap, code-indentation, list-nesting and requires-order scenarios
- [x] 4.2 Implement `FileSource` for working tree, Git index and revision, and the content-hash parse cache under the Git path (D4); verify tests that the same model is produced from each source for a committed, unmodified tree
- [x] 4.3 Implement the project model with accepted tree, whole-document overlays that hide every ID of the replaced document, change-scoped resolution and cross-change notices (D6); verify tests for overlay isolation with two changes, an overlay removing a section, and a section moved between overlaid documents

## 5. Validation

- [x] 5.1 Implement `validate` checks and finding objects with stable identities, severities, coverage and recommended actions, in text and `--json`; verify tests for each error and warning type and the same-finding-twice scenario
- [x] 5.2 Implement `--area`, changed-scope (`--since <rev>`), staged-snapshot and `--ci <rev>` modes with specs read from the same snapshot, and live-state labelling for bead-dependent findings; verify tests for changed-scope duplicate detection, unstaged-fix, untracked-file, staged-spec-differs and bead-finding scenarios
- [x] 5.3 Implement `validate --fix` for renamed citations only, and coverage reporting for empty projects and unavailable CLIs; verify tests for fix, nothing-enrolled, unreadable-spec and beads-unavailable scenarios
- [x] 5.4 Implement pre-commit hook installation that chains with existing hooks; verify a test repository with an existing Beads-style hook runs both after installation
- [x] 5.5 Document validation, finding format and hook installation in `docs/validation.md`; verify the documented JSON example matches `validate --json` output for its fixture

## 6. Freshness

- [x] 6.1 Implement review records (paths, schema, deterministic serializer) and computed suspicion with per-relationship fingerprints; verify tests for the dependencies-reviewed-at-different-times, detail-only and re-recording scenarios
- [x] 6.2 Implement `review <id>` presenting diffs, paths, specs and beads, recording outcomes, with stale-write protection; verify tests for deferred review and concurrent-change refusal
- [x] 6.3 Implement indirect impact traversal with dependency paths and cycle reporting, and `impact --diff`; verify tests for the A←B←C scenario
- [x] 6.4 Implement principle configuration, triage obligations and `triage` recording; verify tests for principle-reworded and triage-selects-consumers scenarios
- [x] 6.5 Implement enrolled instruction consumers; verify the instruction-file scenario
- [x] 6.6 Document freshness, review and triage in `docs/freshness.md`; verify its command examples run against a fixture

## 7. Authority and acceptance

- [x] 7.1 Implement computed authority and the `overlay` command writing `arch-base`; verify tests for direct-edit-unaccepted and proposal-committed scenarios
- [x] 7.2 Implement stale-base detection; verify tests for detail-edited-after-overlay and competing-proposal scenarios
- [x] 7.3 Implement the transaction journal and recovery (D7), then `accept` promoting whole overlay documents (section IDs select their document) with TTY check, ID-diff/consumer display, confirmation, removed-ID citation check, acceptance records and review carry-over; verify tests for no-terminal, declined, accepting-by-section-ID, removed-ID-still-cited, duplicate-ID-rollback, simulated-crash recovery and carry-over scenarios (TTY simulated in tests)
- [x] 7.4 Implement `editorial`, `seen` and `withdraw`; verify tests for agent-rewords and editorial-pending scenarios
- [x] 7.5 Implement `mv` on the transaction mechanism, moving records and rewriting citations (beads only with `--beads`); verify tests for rename-with-code-citations and target-exists scenarios
- [x] 7.6 Implement the archive check (remaining overlays, reconciled overlays removed, surviving references evaluated against the specs after the change's deltas are synchronized, blocking obligations); verify the archiving-with-pending-overlay and reference-broken-by-the-sync scenarios
- [x] 7.7 Write `accept --help` and `docs/acceptance.md` stating the safeguard is not a security boundary; verify the help-text scenario

## 8. Context

- [x] 8.1 Implement `index` and `search`; verify area-index and search-in-explanatory-text scenarios
- [x] 8.2 Implement closure computation, disclosure levels and change-scoped context (D9); verify context-for-bead, cycle, full-level and overlay-in-change scenarios
- [x] 8.3 Implement budgets from `arch.yaml`, notices-first with collapse, slice-boundary filling, omitted list, exit code 3, `--allow-incomplete`, and always-progress for explicit IDs; verify each architecture-context budget scenario and byte-identical repeated output
- [x] 8.4 Implement `context --file --lines`, search-output parsing from `path:line:` prefixes, the session ledger, `session --compacted` and `use <change>`; verify read-middle-of-section, repeated-read, after-compaction and grep-output scenarios
- [x] 8.5 Implement `prime`; verify the session-start scenario
- [x] 8.6 Document context commands, budgets and exit codes in `docs/context.md`; verify its examples against a fixture

## 9. OpenSpec integration and agent guidance

- [ ] 9.1 Create the `arch` schema in `schemas/arch/` and `init` installing it; verify on a fixture that `openspec instructions apply --json` for an `arch` change with many overlays does not list them
- [ ] 9.2 Write the skills (entry/navigation, design/revision, maintenance/review, architecture-aware apply) and `init` installing them into `.agents/skills/`; verify installation leaves OpenSpec skill folders byte-identical and `openspec update` afterwards overwrites nothing of ours
- [ ] 9.3 Implement the managed block in `AGENTS.md`/`CLAUDE.md`; verify the existing-Beads-block scenario
- [ ] 9.4 Implement generated instruction blocks and `generate`, with validation of out-of-date blocks; verify the principle-changed scenario
- [ ] 9.5 Implement OpenSpec version detection, lifecycle-integration detection and `status` reporting, and wire the archive check into the archive skill instructions and lifecycle config when supported; verify the version-reported and no-lifecycle scenarios
- [ ] 9.6 Verify on a fixture that a stock `spec-driven` change is created, validated and archived identically with and without openspec-arch installed
- [ ] 9.7 Document setup and the OpenSpec workflow in `docs/openspec.md`; verify the documented `init` steps on a fresh fixture

## 10. Claude Code adapter

- [ ] 10.1 Verify the installed Claude Code's hook payloads (session ID, SessionStart source values, PostToolUse fields for Read, Grep and Bash, PreToolUse blocking with a reason, additional-context output) and record them with captured samples in `docs/adapters/claude-code.md`
- [ ] 10.2 Implement `hook claude-code <event>` for the events in design D11 using the captured samples as test inputs; verify tests for read, grep, Bash search, compaction, and bead writes (blocked once for unseen text, allowed when seen, post-write unresolved IDs, blocking disabled)
- [ ] 10.3 Implement `init --adapter claude-code` merging hooks and the accept permission rule into `.claude/settings.json`; verify merging preserves existing hooks and settings
- [ ] 10.4 Implement time limits and failure notes; verify the CLI-error-during-read scenario
- [ ] 10.5 Verify manually in a Claude Code session on a fixture project that reading an architecture file adds context and that running `openspec-arch accept` prompts for permission; record the result in the adapter doc
- [ ] 10.6 Write `docs/adapters/` pages for Codex, Antigravity, OMP, OpenCode and Hermes mapping each behavior to the harness's mechanism or to the CLI fallback; verify each page covers every adapter behavior from the harness-adapters spec

## 11. Maintenance and code evidence

- [ ] 11.1 Implement `maintain` dry run and apply, the finding-to-bead metadata key, update-not-duplicate behavior and the finding-handling table; verify repeated-maintenance, new-revision and broken-reference-blocks scenarios against a stub `bd` (finding identity stored in bead metadata)
- [ ] 11.2 Implement principle triage beads, `review --bead` writing per-reference baselines to bead metadata, the creation-time fallback baseline, and closed-bead impact reporting; verify the principle-triaged, progress-update-does-not-reset, bead-reviewed, cited-contract-changed and closed-bead scenarios
- [ ] 11.3 Implement `maintain --package` review packages and recording of agent findings as proposals; verify package-for-area and agent-reports-contradiction scenarios
- [ ] 11.4 Implement the provider interface, degraded-coverage reporting and candidate labelling; verify provider-absent, unsupported-question and stale-index scenarios with a stub provider
- [ ] 11.5 Implement the Codebase Memory provider over its CLI, verified against the installed `codebase-memory` version on a fixture project
- [ ] 11.6 Document maintenance and providers in `docs/maintenance.md`; verify its examples against a fixture

## 12. Migration

- [ ] 12.1 Implement `migrate inventory` (headings, sizes, historical identifiers, citing locations, unmapped headings, memory candidates via `bd memories`); verify the inventory, unmapped-heading and memory-candidate scenarios
- [ ] 12.2 Implement legacy-citation resolution to candidates and `migrate rewrite-legacy` with individual confirmation or a mapping file; verify the two-candidates and partial-confirmation scenarios
- [ ] 12.3 Implement `accept --import --from` with provenance; verify the baseline-for-an-area scenario
- [ ] 12.4 Document the migration procedure in `docs/migration.md`; verify it step by step on the sd-scripts run-state fixture

## 13. Qualification

- [ ] 13.1 Build the sd-scripts run-state fixture (design D13), migrate it, and verify end to end: bounded context for a bead, a section move preserving citations, a detail-only change leaving consumers current, and a governing change producing suspicion and impact
- [ ] 13.2 Replay the proposal's incidents with fresh agents on the fixture (per-scenario framing, unagreed governing text, rule absent at the moment of writing) and record the outcomes in `docs/qualification.md`
- [ ] 13.3 Measure context size, hook latency and review fan-out on the full sd-scripts design read-only, check the hook latency goal from design Goals, and set the default slice size limit from the measurements
- [ ] 13.4 Adopt openspec-arch in this repository for its own architecture (init, adapter, first accepted area) and verify `validate` passes in pre-commit and `--ci` mode
- [ ] 13.5 Update `README.md` with installation and usage, and verify `pnpm pack` produces a package that installs and runs `openspec-arch --version` in a clean directory

## Workflow follow-up

- Archive the change once the review requirements are satisfied, running the openspec-arch archive check first.
- Publishing to npm is a separate decision for the maintainer.
