# OpenSpec Modular

**Consolidated architecture and implementation proposal**  
2026-12-01 · Proposed design, not an implemented or ratified specification

## 1. Purpose and scope

Extend OpenSpec to support large, evolving architectural changes and persistent living architecture without forking OpenSpec, introducing another specification workflow, or replacing Beads. The extension is one repository/package/CLI, `openspec-modular`. The previously suggested `openspec-context` name is retired; context management is a capability of this package.

The motivating problem is not simply long Markdown files. Large changes accumulate overlapping decisions, governing constraints, implementation details, research, examples, and work items. Agents retrieve fragments without necessarily seeing the current applicable rules. Splitting a document improves retrieval but does not, by itself, solve authority, consistency, or maintenance. These concerns must be addressed together.

The trainer rework provides a useful stress case: the reported design is roughly 7,000 lines and 130k tokens, with additional specifications and tasks reported at approximately 105k tokens combined. The local agent also found earlier and later decisions on the same subjects, code comments referring to historical decisions, and rules repeated in instructions and tests. These are motivating observations, not a claim that OpenSpec caused those issues. The extension should be general-purpose and useful for both ordinary projects and long-running architectural reworks.

### Responsibility boundaries

| System | Owns |
|---|---|
| OpenSpec | Change lifecycle, proposals, artifact schemas, behavioral specifications and deltas, specification synchronization and archival |
| Beads | Work decomposition, dependencies, prioritization, progress, maintenance queue and execution |
| openspec-modular | Persistent architecture, modular design, stable addressing, selective context, dependency and freshness tracking, decision provenance, maintenance workflow and integration |
| Optional Codebase Memory | Discovered code relationships, implementation and test impact evidence, candidate documentation consumers |

Markdown and Git remain the durable architectural source of truth. No mandatory database, embeddings, MCP server, graph engine, LLM runtime, or separately maintained work tracker. Optional providers supplement, never replace, deterministic native behavior.

## 2. OpenSpec integration and artifact layout

Use an opt-in `modular` schema derived from `spec-driven`, with normal changes continuing to use native OpenSpec workflows.

```text
openspec/
  config.yaml
  schemas/modular/
  architecture/
    index.md
    principles.md
    terminology.md
    runstate/
      index.md
      ownership.md
      publication.md
      restoration.md
    decisions/
  specs/
  changes/<change>/
    proposal.md
    design.md
    design/
    decisions/
    research/
    specs/
    tasks.md
  .modular/
    reviews/
    acceptance/
```

- Persistent architecture contains accepted governing design. It survives change archival. It can describe an accepted target that is not yet realized.
- `design.md` is a compact change overview; detailed proposed design lives under `design/`. Research is evidence and exploration, not automatically authoritative. Decisions preserve rationale and provenance. OpenSpec specs own behavioral requirements; avoid copying those requirements into architecture when a citation suffices.
- Keep a single native `tasks.md` compatible with existing OpenSpec–Beads integration. For large changes it may be a concise milestone/epic mapping rather than duplicating a complete feature-level task list. Beads retains the executable work graph.
- Do not register detailed design files as an artifact glob that makes stock apply read them all. OpenSpec 2.x supports custom schemas, multiple-file artifacts, artifact-level dependencies and machine-readable workflow instructions, but the reviewed 2.2.0 apply workflow enumerates registered context files and expects agents to read them. Detailed design supporting files can stay outside that list. Selective retrieval must also cover specs and tasks, since those alone can exceed a practical context budget.
- Keep upstream-generated skills intact where possible. Provide a modular-aware apply workflow for modular changes where stock apply's all-files behavior is incompatible. Do not fork the core or maintain unnecessary copies of upstream skills. Use custom schema instructions, project configuration and supplemental skills for remaining behavior. Use the OpenSpec 2.x skill terminology, not removed `/opsx:*` commands.
- Support both a large modular change and a Beads epic coordinating multiple bounded OpenSpec changes. Do not require decomposition into multiple changes solely because design is large.

## 3. Document model

Organize by architectural subject, not historical decision number or mandatory code-package correspondence. Package boundaries are useful initial hints. Cross-cutting concerns may have independent homes. A single document may grow into a hierarchical area or be split/merged without changing its stable identities.

Illustrative Markdown (not a finalized grammar):

```markdown
---
id: runstate
title: Run state
status: accepted
requires:
  - principles
---

# Run state

## What holds

- Ownership follows §iro.owner-seam.
- References are minted exclusively by their owner and are never reused.

## Publication
<!-- id: runstate.publication -->

### What holds

- A single swap installs the next generation.

### Design

Detailed mechanisms and explanation.

## Restoration
<!-- id: runstate.restoration -->

### What holds

- Identity guarantees established by §runstate.publication apply where relevant.

### Design

Detailed mechanisms and explanation.
```

The content above is illustrative, not a newly approved trainer invariant. Use the actual accepted trainer source when migrating.

### Stable addressing and governing sections

Document IDs in frontmatter; explicitly addressed sections use invisible HTML comments immediately after headings. IDs do not depend on path, title, nesting depth, or line number. Support relocation and promotion of a section to a document without breaking existing references. Require explicit migration/alias mappings for semantic renames or removals; detect duplicates and alias cycles. Preserve historical D-number crosswalks during migration rather than treating historical IDs as current authority.

Use `§id` (section sign U+00A7 followed by ID) as the common citation convention in Markdown, code/docstrings, tests, Beads descriptions, and enrolled instruction files. Ordinary Markdown links remain valid for navigation. Generated hyperlinks may improve editor navigation without making physical locations authoritative. Exact parser grammar, escaping of examples/code fences, and editor ergonomics are implementation decisions. Do not require an ID for every paragraph.

`What holds` marks governing invariants, constraints and boundaries at document level and optionally within addressed sections. A section context includes applicable parent governing content. Explicitly inherited guarantees must remain available when a section is moved. Independently referenced sections should contain governing text or explicitly inherit it. Preserve inheritance in the model rather than inferring it only from filename prefixes. Fingerprint the actual governing slice and relevant inherited guarantees, not unrelated explanatory text. A detail-level consumer can explicitly depend on a more specific section/body when needed; never imply that all implementation details are covered by a top-level contract hash.

### Relationships: author once, derive the rest

Avoid manually synchronizing citations, `requires`, `specs`, implementation file lists, and change read/write inventories. The recommended convention is:

| Source | Relationship |
|---|---|
| `§id` inside governing content | Governing dependency: mandatory context and review |
| `§id` in explanatory prose | Traceability/supporting reference by default |
| Optional `requires` | Additional document- or section-wide mandatory dependencies, including principles not repeated inline |
| `§id` in source or tests | Implementation/verification reference, discovered from code side |
| Ordinary Markdown link | Navigation/supporting reference, not automatically mandatory |
| Bead reference to design/spec/change | Work obligation and context seed |

Explicitly typed reference syntax is an alternative if location-based semantics prove too ambiguous; choose one canonical representation and test it before committing to a grammar. Do not make a citation and a matching `requires` entry mandatory for the same relationship. A `requires` entry without an inline citation can be legitimate. Validate unresolved references and report suspicious or redundant declarations. Derive forward/reverse indexes, code locations and affected documents from actual citations and diffs. Optional path/directory mappings are useful for legacy code or generated sources but are not the primary source of truth.

Use stable references for OpenSpec requirements as well: identify the capability and requirement/section using native names where unambiguous or a stable extension mapping where necessary. Do not silently alter OpenSpec's native spec syntax to force IDs.

## 4. Authority and architectural evolution

Design is maintained in place, not as append-only successive overrides. Separate historical decisions and research from the current governing text. An accepted decision must result in reconciliation of applicable canonical content, rather than relying on an agent reading a later decision that overrides an older one.

Distinguish three independent dimensions:

- Authority: proposed, accepted, superseded.
- Review: unreviewed, current, suspect (and pending/deferred obligations).
- Realization: planned, partial, realized, based on linked work and verification rather than a second manually maintained progress tracker.

An accepted target can be current and unimplemented. Source code is not automatically more authoritative than accepted design. Implementation disagreement produces a finding; it does not license rewriting the design to match a bug. Do not flag intentional unimplemented target architecture as incorrect merely for being unfinished.

### Changes and acceptance

1. Explore proposed modifications within an OpenSpec change; do not silently override persistent accepted architecture.
2. Record decision and approval provenance for material governing changes.
3. Reconcile accepted architecture and affected requirements before dependent implementation relies on them. Keep proposed overlays scoped to their change and visibly labeled; conflicting concurrent changes need explicit resolution rather than last-writer-wins precedence.
4. Identify affected documents and work, reconcile blocking dependencies, queue remaining justified maintenance in Beads.
5. Implement and verify, synchronize native specs through OpenSpec, and verify surviving architecture/references at archival.

A short decision record may link a Beads discussion rather than duplicate its text. Beads owns deliberation/work, architecture owns the accepted outcome, Git-tracked records preserve durable rationale and evidence. Keep historical records retrievable but outside default authoritative context.

### Approval vs review

Consistency review is not architectural acceptance. Agents should be authorized to perform normal reviews, editorial repairs, and implementation verification, with reviewer attribution and rationale. Material changes to governing guarantees require the project's designated decision authority. For the user's repos this will normally be the maintainer unless explicitly delegated. Do not require the maintainer to personally approve every review across a large area.

Bind acceptance to the affected stable IDs and exact governing revision(s), with a decision source (e.g. bead ID), reviewer/approver identity and provenance. `Decision:` and optional `Editorial:` commit trailers can aid discovery and enforcement but are not sufficient proof by themselves. A writable `approved-by` field or existing bead ID is not a trusted approval mechanism. Strong authorization requires a separately trusted operation, signed/verified approval evidence, or protected review process; specify the enforcement level honestly. Keep ordinary editorial changes lightweight: normalize formatting-only differences, record meaning-preserving changes with reason, and do not silently clear downstream review obligations. Hashes cannot distinguish a semantic change from a paraphrase. No claim of automatic semantic or human-approval verification.

## 5. Context engine

The CLI is the complete harness-independent interface. Agents, skills, hooks and CI call it rather than implementing independent parsers or policies.

Proposed command surface (exact options not finalized):

```sh
openspec-modular prime
openspec-modular index [area]
openspec-modular search <query>
openspec-modular context <id> [--index|--contract|--full]
openspec-modular context --change <name>
openspec-modular context --bead <id>
openspec-modular context --spec <capability>
openspec-modular impact <id>
openspec-modular impact --diff
openspec-modular validate [--area <id>] [--freshness]
openspec-modular status [area]
openspec-modular review <id>
openspec-modular maintain [area]
```

`index` discovers IDs, areas, titles, sizes, summaries and status. `search` discovers candidates (lexical search and optional provider evidence); search rank does not determine governing authority. `context` resolves selected work, applicable principles, parent guarantees, required dependency closure, relevant spec slices, scoped change design, task obligations and pending reviews. Optional explanatory context is separate from required context. Provide provenance (path, stable ID, change/authority and revision), deduplicate, handle cycles, use deterministic ordering and report coverage.

Progressive disclosure: index (navigation and area inventory), contract (authored governing text and applicable dependencies), full (complete selected source unit and required context). Do not maintain independently generated semantic summaries as alternative authority. Generated extracts and inventories can be rebuilt from source. Area index retrieval must not recursively load every descendant. Support explicit full-area exploration when appropriate, not by default.

Bound context by size/token budget. Never silently omit a mandatory dependency and present output as complete: report exact missing IDs, why they were omitted, and continuation/retrieval options; block or require explicit incomplete-context handling for work requiring those dependencies. Distinguish proposed, accepted, stale and historical content. Context cannot override authority simply because an item ranks higher.

`prime` remains compact with project navigation, governing principles, active work/change selection guidance, high-priority unresolved reviews and commands. Startup/compaction should restore selected work context where possible, not dump all architecture or all beads. Run alongside `bd prime`, preserving the existing Beads output.

## 6. Maintainability: three complementary approaches

The large-content problem requires internal design consistency, design–implementation consistency and design–work consistency. The three approaches evaluated below are not three separate tools.

| Approach | Benefits | Costs and limits | Role |
|---|---|---|---|
| A. Change-driven maintenance | Fits native OpenSpec lifecycle; cheap; natural Beads integration | Depends on agents identifying all affected areas; weak out-of-band coverage | Normal development workflow |
| B. Dependency-aware freshness | Deterministic, durable, bounded review obligations; works across sessions | Depends on explicit relationship coverage; false positives and fan-out | Primary maintenance mechanism |
| C. Semantic maintenance | Finds contradictions, duplication and missing links beyond declared graph | Agent cost, incomplete coverage, nondeterministic judgment | Targeted supplemental review |

### A. Change-driven workflow

Compute modified architecture from Git/worktree diffs rather than require up-front reads/modifies lists. Use explicit relationships to identify direct consumers; inspect likely additional relationships. Reconcile affected design and specs and update Beads. Before implementation, ensure relevant governing material is available; before archive, check persistence and unresolved obligations. A-only is insufficient because changes can occur outside OpenSpec and agents can miss relationships.

### B. Dependency-aware freshness

Track the source revision of every reviewed governing dependency. Compare stable IDs and normalized content fingerprints; use appropriate narrow slices (document contract, section contract, explicit detail, or code anchor). Report broken identities separately from changed content, unreviewed baselines, deferred reviews and incomplete coverage. Editing a dependent document does not count as reviewing it.

Use per-document sharded Git-tracked review records under `.modular/reviews/` keyed by stable identity, not a shared global lockfile. Record consumer revision, dependency ID and fingerprint, review conclusion, reason, reviewer, and provenance. A review must check current content and reject a stale snapshot if concurrent modifications occur. Format deterministic, versioned and merge-friendly. Avoid storing duplicate current status that can be derived.

For A <- B <- C (B depends on A, C depends on B): when A changes, B's direct dependency is suspect; C is a potential indirect impact and must see unresolved upstream issues if relying on B. Do not automatically require full review of C when B's contract is unchanged and B has been reconciled. If B's governing interface changes, C becomes directly suspect. Traverse reverse graph with cycle handling and show dependency paths; distinguish mandatory context closure from maintenance propagation. High fan-out global principles warrant careful review, not a blanket policy to invalidate everything for every edit.

A review offers old/current content or accessible diff, affected slice, dependency path, associated specs/work, and existing evidence. Outcomes: revised and reviewed, unchanged with justification, deferred into a linked obligation, or escalated as architectural conflict. Explicit review is required to refresh baselines; no automatic re-stamping after arbitrary edits. Historic approval may remain valid for an unchanged governing slice while a dependency review is stale.

### C. Semantic maintenance

Provide bounded review packages for existing agents, not a new LLM runtime. Include diffs, applicable governing content, explicit dependencies, relevant related documents, requirements, code and beads. Agents can discover contradictions, missing links, duplications, invalid task scopes, outdated instructions, oversize units, and opportunities to split/merge areas. Findings are proposals/evidence until reviewed; semantic inference must not automatically become a blocking governing dependency or accepted architectural decision.

Trigger at significant changes, milestones, recurring inconsistency findings, cross-cutting revisions, or archive review; avoid constant full-repository audits. For large areas, split review by subject and track independent review beads. Maintain area-level status, context size, unresolved findings, and structural warnings. No guarantee of comprehensive semantic verification.

## 7. Derived knowledge and code traceability

Distinguish references (resolve source), generated content (rebuild from source and detect divergence), and derived content (independent interpretation requiring review). Enroll relevant `AGENTS.md`, `CLAUDE.md`, skills, module READMEs, tests and comments; avoid automatically treating every document or memory as authoritative. Managed instruction blocks can extract compact governing principles and workflow guidance, leaving unrelated user-authored text intact. Track copies that encode actual architectural rules, not every incidental mention. External agent memories require explicit integration and cannot be assumed accessible.

Code-side `§id` citations survive file relocation and supply reverse references. Tests cite the requirements or design guarantees they verify. A simple deterministic scanner is enough for the native baseline; distinguish comments, examples, strings and real citations as feasible, report scan coverage and ambiguity. Fingerprint explicitly enrolled implementation references (start with files or well-defined text/symbol slices; normalize syntax later where supported). Keep code drift distinct from an implementation that is intentionally incomplete. Requirement and test relationships are evidence, not proof of semantic correctness.

## 8. Optional Codebase Memory integration

The local agent's index inspection reported Markdown Section nodes and document-to-code mentions, code call/import/test relationships and change analysis, but no stable architectural IDs, section-to-section governing edges, resolved code-to-historical-design links, or architectural review semantics. It also reported substantial unresolved/ambiguous mentions. Those findings are best-effort, not proof of full graph coverage.

Codebase Memory's standalone CLI exposes its tools independently of harness MCP configuration. Use it as the first optional implementation-evidence provider; do not require it. A small provider interface may support `find_consumers`, `find_related_symbols`, `analyze_changes`, `find_affected_tests`, `check_coverage`. A missing/stale/partial index produces explicit degraded coverage, not false success. Do not automatically force full reindexing from hooks. Avoid duplicating AST/call-graph infrastructure if the provider can supply sufficient evidence.

Combine declared impact (citations, fingerprints, governing dependencies and beads) with discovered impact (changed symbols, callers, mentioned docs and tests). Label inferred relationships as candidates, never silently elevate them into authoritative edges. Codebase Memory identifies what might need review; the extension records what was reviewed and at which revisions. Keep decisions and approval evidence in Git/Beads, not its separate ADR database. Provider integration is portable through CLI, not a separate adapter per coding harness. Validate actual installed version, CLI contracts and worktree/index freshness when implementing.

## 9. Beads integration and maintenance execution

Each relevant bead references its OpenSpec change, applicable stable design IDs and specification requirements, and has appropriate acceptance/verification criteria. Initially plain IDs in descriptions are sufficient; derive reverse links and support structured fields only where available/needed. Beads owns all execution dependencies and progress. Native OpenSpec tasks remain milestones and links where practical, not a second issue database.

On bead selection and authoring, present relevant governing content, not merely a successful reference check. For existing work, detect changed referenced contracts and show review requirements. Preserve closed-task evidence; do not automatically reopen every closed bead after architectural evolution. Create corrective work when the previous result no longer suffices.

Finding handling:

| Finding | Action |
|---|---|
| Broken required reference | Repair before affected work proceeds |
| Unresolved governing conflict | Reconcile or block affected work |
| Direct suspect dependency | Review inline if cheap, otherwise queue bounded review work |
| Indirect/candidate impact | Triage; queue if meaningful |
| Outdated non-governing explanation | Normal maintenance backlog |
| Implementation violation | Corrective implementation bead |
| Structural opportunity | Optional refactoring bead |

Stable finding identities should be based on the obligation/consumer/relationship, not a new ID for every run. Repeated checks update/deduplicate existing work; a new revision can invalidate prior review evidence without multiplying beads. Separate detection from mutation: default reports read-only, explicit authorized operation creates/updates beads. Record reason, scope, source change and dependencies; block only work that actually depends on unresolved governing content. Validation may discover findings even if no bead has been created. Beads is the maintenance scheduler, not a duplicate storage system for fingerprints.

## 10. Agent and enforcement integration

Three layers:

1. Harness-independent CLI for deterministic operations.
2. Shared skills and managed repository guidance (`.agents/skills/`, applicable `AGENTS.md`/`CLAUDE.md` blocks), plus a modular-aware apply workflow where necessary.
3. Git/CI and explicit Beads validation for common enforcement; harness-specific hooks supply point-of-work context and faster feedback.

Suggested skill responsibilities: extension entry/navigation, modular design/revision, maintenance/review, selective modular apply. Exact skill packaging/names are open; avoid copies of standard OpenSpec skills unless incompatibility requires an explicit alternative.

| Event | Action |
|---|---|
| Session start / compaction | Prime alongside Beads; restore selected context if available |
| Change creation | Consult affected architecture |
| Bead creation/update | Resolve IDs and show applicable principles; validate scope against them via agent judgment |
| Bead selection | Load governing context, inspect freshness |
| Design edit / relevant code diff | Compute changed slices and affected obligations |
| Apply/review | Use bounded context; check design/spec/code consistency |
| Bead closure | Check applicable review obligations and verification references |
| Commit/CI | Check staged/committed snapshot, references, governing acceptance evidence, configured freshness |
| Archive | Reconcile persistent architecture, verify surviving references, no undisclosed blocking obligations |

Hooks perform cheap deterministic checks at meaningful boundaries, not expensive semantic analysis after every tool use. Context injection alone cannot guarantee an already-issued bead write follows principles; a harness may need pre-write denial/retry or post-write validation. Git hooks are bypassable and direct Beads/Dolt writes do not pass through Git, so do not claim universal enforcement. CI should evaluate the actual candidate snapshot, not unstaged working files; chain existing Beads hooks, avoid overwriting them. Support explicit CLI fallback when a harness lacks hooks.

OpenSpec native lifecycle actions were reported merged on Nov 28–29, after 2.2.0, and instruction-based rather than independently executable enforcement. Integrate `change.create.before`, `change.apply.before`, `change.apply.completed`, `change.archive.before`, `change.archive.completed` when supported by the installed version. Apply-before alone does not solve all-files context loading if the skill has already requested it. Recheck released behavior before implementation; do not depend on unreleased features.

Initial reference adapter: Claude Code is a reasonable default, not a requirement to build adapters for all harnesses at once. Document adapter contract for Codex, Antigravity/agy, OMP, OpenCode, Hermes (and other applicable agents). User uses Claude Code/Codex/Antigravity VS Code extensions for interactive work and CLIs for delegation, OMP CLI for both, expects OpenCode primarily for delegation, and Hermes more as command center. Same event names do not guarantee compatible payloads or behavior. Test CLI and interactive surfaces separately. Additional adapters can be implemented when needed; shared CLI and instructions must work independently.

## 11. Validation, coverage and failure behavior

Deterministic errors: duplicate/missing IDs, invalid required references, alias cycles, unresolved required spec/bead references where enrolled, malformed metadata, missing required governing content, invalid or missing required acceptance evidence, broken generated blocks, and blocking unresolved review obligations under configured policy. Warnings/advisories: suspect dependencies not blocking current work, unreviewed optional content, incomplete provider/index/scan coverage, untracked candidates, excessive size/fan-out, ambiguous relationships and potential duplicates.

Return machine-readable, versioned findings with stable identity, type, severity, authority, affected IDs, source locations, revision, dependency path, coverage and recommended action. Distinguish check failure from inability to check. A zero-finding report with no enrolled anchors is not full verification. Validation is read-only by default; generation, review acknowledgment, acceptance, and bead mutations require explicit operations. Avoid blindly refreshing locks to pass CI. Support normal full structural checks and changed-scope checks with safe global identity/reference validation. Cache and graph data reconstructable; acceptance and review evidence durable. Design for concurrent agents/worktrees, deterministic serialization and stale-write detection.

## 12. Implementation sequence (one project, not competing MVPs)

Do not artificially narrow the project to one tiny release or make every future adapter a prerequisite. Implement in dependency order, testing real content early while schema changes remain cheap.

1. Settle document grammar, ID/inheritance rules, reference semantics, authority and acceptance model. Use a settled architectural area as a fixture; do not rely on an unresolved decision as authoritative.
2. Implement discovery/index/search, source slices, context resolution, bounded output and prime; cover native OpenSpec specs/tasks as well as detailed design.
3. Implement fingerprints, reverse impact, review records, structural validation, coverage reporting and explicit reconciliation.
4. Integrate custom OpenSpec schema, modular apply/skills, Beads references and task-context resolution, then work authoring/maintenance operations with stable finding deduplication.
5. Add managed derived knowledge and semantic review packages, Git/CI gates and reference harness adapter. Document other adapters.
6. Add optional Codebase Memory provider and narrow code anchors; defer expensive custom AST/transitive code analysis unless evidence shows provider/native baseline insufficient.
7. Qualify workflows and migrate more real content. This is implementation order, not a mandate to stop after each stage for a new design debate.

Suggested repository structure: `schemas/`, `skills/`, `hooks/`, `src/{cli,documents,authority,dependencies,context,validation,maintenance,integrations/{openspec,beads,codebase-memory}}`, `tests/`, `docs/`. Language, package distribution and adapter APIs remain implementation decisions (Python fits current environment; Node aligns with OpenSpec ecosystem; choose based on actual requirements, not arbitrary preference).

## 13. Migration and qualification

Provide general migration support: inventory existing headings/references/sizes, identify subject boundaries, extract sections, reconcile duplicate and superseded claims, preserve historical crosswalks and decisions, map code citations and Beads references, validate, and establish explicit initial review/acceptance baselines. Do not automatically mark imported prose accepted or reviewed. Human/authorized agent judgment is necessary to reconcile historical conflicts. Preserve the original material in Git; verify that no governing obligation is silently dropped. Migrate one coherent settled area early for testing; migrating the entire trainer project is not a prerequisite for implementing the extension.

Trainer fixture idea from local agent: use run state, following subject boundaries rather than D19 alone; D6/D7/D8/D19 contain overlapping material, and existing `(D19, Identities across restoration)` references may map to a stable restoration ID. Inspect actual source and approval evidence before assigning authority. Historical decision mapping can be many-to-many; do not replace D-numbers mechanically without checking meaning.

Acceptance scenarios for the extension:

- Ordinary stock OpenSpec change remains unaffected.
- Large modular change yields bounded governing context without reading all design/spec/task content; missing mandatory slices are explicit.
- Section move/split/heading rename preserves stable citations, ancestry and correct resolution.
- Detail-only change does not invalidate contract-only consumers; governing change invalidates direct consumers, reports indirect impact and updates work context.
- Editing a dependent document does not clear review state; explicit review against current versions does.
- Unauthorized/unproven governing change is distinguishable from accepted design; editorial changes can be handled without a maintainer approving every review.
- Pending accepted target architecture is not treated as an implementation defect; actual disagreement is surfaced, not silently rewritten.
- Repeated maintenance detection deduplicates beads; parallel reviews cannot overwrite newer baselines unnoticed.
- Derived instruction block changes are synchronized or flagged; code/test citations survive file moves; broken references are reported.
- Compaction restores useful context; CLI fallback and CI work without harness hooks; existing Beads hooks still work.
- Archival retains governing architecture and valid links; conflicting concurrent proposed changes do not silently override each other.
- Optional Codebase Memory absence, partial coverage and stale index degrade discovery only, not native validation.

Measure context size, required-context recall on curated cases, incorrect reference resolution, review fan-out/noise, time/effort to reconcile changes, and maintenance task duplication. Do not present synthetic suitability scores as benchmark data. Compare against the current workflow; incident replay is a useful stress case but not the sole purpose of the tool.

## 14. Decisions still to finalize during implementation

The architecture above is the recommended consolidated direction, not a declaration that all details have been approved by the maintainer. In particular settle the citation grammar (location-derived vs explicit typed marker), ID migration and ancestry semantics, spec-reference mapping, exact review/acceptance format and trusted approval policy, lock/merge behavior, budget and incomplete-context protocol, OpenSpec skill routing for modular vs stock changes, Beads field/command compatibility, language/package choice and initial adapter behavior. These are bounded engineering decisions within the agreed extension, not reasons to replace it with a different development system.

## 15. Research references and verification limits

- [OpenSpec custom schemas](https://github.com/Fission-AI/OpenSpec/blob/main/docs-lab/reference/schemas/schema-yaml.md), [customization](https://github.com/Fission-AI/OpenSpec/blob/main/docs/customization.md), [agent contract](https://github.com/Fission-AI/OpenSpec/blob/main/docs/agent-contract.md), [workflow instructions](https://github.com/Fission-AI/OpenSpec/blob/main/src/commands/workflow/instructions.ts), [lifecycle implementation](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/lifecycle.ts). Reviewed behavior and local agent tests relate to 2.2.0 and main as discussed on Dec 1; confirm installed release before relying on newer actions.
- [Beads](https://github.com/gastownhall/beads): existing work graph and priming pattern; preserve `bd prime` and hook compatibility.
- [grund](https://github.com/agent-grounds/grund): stable typed citations, selective reads, generated indexes/guidance, [declaration maintenance](https://github.com/agent-grounds/grund/blob/main/docs/user-facing/structure.md#maintaining-declarations), [section locks](https://github.com/agent-grounds/grund/blob/main/docs/functional-spec/FS-section-lock.md), [co-change recipe](https://github.com/agent-grounds/grund/blob/main/docs/user-facing/cochange.md). Structural checking and address-change detection are not semantic consistency proof.
- [c-docc](https://github.com/ljleb/c-docc): [symbol graphs](https://github.com/ljleb/c-docc/blob/main/docs/explanation/symbol-graphs.md), [review workflow](https://github.com/ljleb/c-docc/blob/main/docs/how-to/review-linked-docs.md), [approval format](https://github.com/ljleb/c-docc/blob/main/docs/reference/cli.md). Recursive fingerprints and dependency-path diagnostics inspire impact tracking. Do not copy its implicit re-baselining of edited sections.
- [Drift](https://github.com/fiberplane/drift): [agent skill](https://github.com/fiberplane/drift/blob/main/.claude/skills/drift/SKILL.md), [relink gate](https://github.com/fiberplane/drift/tree/main/examples/relink-gate), [JSON coverage report](https://github.com/fiberplane/drift/blob/main/docs/check-json-schema.md). Narrow syntax-aware anchors and explicit review inspire reconciliation; acknowledgment flags alone do not prove review.
- [Doorstop](https://github.com/doorstop-dev/doorstop): suspect-link fingerprints; [Living Docs](https://github.com/ejklock/living-docs-skill): progressive disclosure and effective knowledge; [SpecD](https://github.com/specd-sdd/SpecD): context compilation ideas; [arc42](https://arc42.org/): architecture organization. Borrow mechanisms rather than adopt an alternative specification workflow.
- [Codebase Memory](https://github.com/DeusData/codebase-memory-mcp#cli-mode): optional standalone CLI evidence provider. Local graph counts and coverage are reported by the user's agent, not independently reproduced here.

Repository documentation/source and local agent reports informed the proposal. The reference projects' binaries and this extension were not executed here; no implementation or migration has been performed. Commands and metadata examples are illustrative proposed interfaces. The document consolidates prior recommendations and subsequent feedback; where earlier answers disagreed, the later refined recommendation is used (one CLI, selective retrieval for all relevant artifacts, computed relationships, separate acceptance/review, optional providers and deferred additional adapters).
