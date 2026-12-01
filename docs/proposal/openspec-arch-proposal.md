# openspec-arch

**Consolidated architecture and implementation proposal**  
2026-12-01 · Design direction agreed; document grammar, identities, references, records, budgets and language settled 2026-12-01. Not implemented.

Earlier drafts: [scratchpad_1.md](scratchpad_1.md) and [scratchpad_2.md](scratchpad_2.md), written under the earlier name `openspec-modular`. This document supersedes them where they differ.

## 1. Purpose and scope

Extend OpenSpec to support large, evolving architectural changes and persistent living architecture without forking OpenSpec, introducing another specification workflow, or replacing Beads. The extension is one repository/package/CLI, `openspec-arch`. Context management is a capability of this package, not a separate tool.

The motivating problem is not simply long Markdown files. Large changes accumulate overlapping decisions, governing constraints, implementation details, research, examples, and work items. Agents retrieve fragments without necessarily seeing the current applicable rules. Splitting a document improves retrieval but does not, by itself, solve authority, consistency, or maintenance. These concerns must be addressed together.

The trainer rework provides a useful stress case: the reported design is roughly 7,000 lines and 130k tokens, with additional specifications and tasks reported at approximately 105k tokens combined. The local agent also found earlier and later decisions on the same subjects, code comments referring to historical decisions, and rules repeated in instructions and tests. These are motivating observations, not a claim that OpenSpec caused those issues. The extension should be general-purpose and useful for both ordinary projects and long-running architectural reworks.

### Responsibility boundaries

| System | Owns |
|---|---|
| OpenSpec | Change lifecycle, proposals, artifact schemas, behavioral specifications and deltas, specification synchronization and archival |
| Beads | Work decomposition, dependencies, prioritization, progress, maintenance queue and execution |
| openspec-arch | Persistent architecture, stable addressing, selective context, dependency and freshness tracking, decision provenance, maintenance workflow and integration |
| Optional Codebase Memory | Discovered code relationships, implementation and test impact evidence, candidate documentation consumers |

Markdown and Git remain the durable architectural source of truth. No mandatory database, embeddings, MCP server, graph engine, LLM runtime, or separately maintained work tracker. Optional providers supplement, never replace, deterministic native behavior.

Knowledge homes:

| Knowledge | Home |
|---|---|
| Governing architectural rule | `openspec/architecture/` |
| Behavioral requirement | OpenSpec specification |
| Workflow lesson or incident | Beads memory |
| Implementation obligation | Beads task |

## 2. OpenSpec integration and artifact layout

Use an opt-in `arch` schema derived from `spec-driven`, with normal changes continuing to use native OpenSpec workflows.

```text
openspec/
  config.yaml                  # OpenSpec's own; openspec-arch never writes it
  arch.yaml                    # openspec-arch configuration: budgets, enrolled paths
  schemas/arch/
  architecture/                # accepted architecture
    ids.yaml                   # renamed, removed and legacy identities
    index.md
    principles.md
    terminology.md
    runstate/
      index.md
      ownership.md
      publication.md
      restoration.md
  .arch/                       # durable records, Git-tracked
    reviews/<consumer-id>.yaml
    acceptance/<id>.yaml
  specs/
  changes/<change>/
    proposal.md
    design.md
    design/
    architecture/              # proposed overlays: same relative paths and IDs as architecture/
    research/
    specs/
    tasks.md
    .arch/reviews/             # reviews of this change's proposed content
```

- Persistent architecture contains accepted governing design. It survives change archival. It can describe an accepted target that is not yet realized.
- A change proposes new or revised architecture as overlays under its own `architecture/` (§4). `design.md` is a compact change overview; detailed change-specific design that does not become persistent architecture lives under `design/`. Research is evidence and exploration, not automatically authoritative. OpenSpec specs own behavioral requirements; avoid copying those requirements into architecture when a citation suffices.
- Keep a single native `tasks.md` compatible with existing OpenSpec–Beads integration. For large changes it may be a concise milestone/epic mapping rather than duplicating a complete feature-level task list. Beads retains the executable work graph.
- Do not register detailed design files as an artifact glob that makes stock apply read them all. OpenSpec 2.x supports custom schemas, multiple-file artifacts, artifact-level dependencies and machine-readable workflow instructions, but the reviewed 2.2.0 apply workflow enumerates registered context files and expects agents to read them; for the trainer rework that is about 240k tokens. Detailed design supporting files can stay outside that list. Selective retrieval must also cover specs and tasks, since those alone can exceed a practical context budget.
- Keep upstream-generated skills intact. `openspec update` replaces OpenSpec's own skill folders, so openspec-arch additions live in its own skills, `arch.yaml`, the schema and hooks, never in OpenSpec's skill files. Provide an architecture-aware apply workflow for `arch` changes where stock apply's all-files behavior is incompatible. Use the OpenSpec 2.x skill terminology, not removed `/opsx:*` commands. `config.yaml`'s `context:` does not reach the apply instructions in 2.2.0, so it is not relied on for context delivery.
- Support both a large architecture change and a Beads epic coordinating multiple bounded OpenSpec changes. Do not require decomposition into multiple changes solely because design is large.

## 3. Document model

Organize by architectural subject, not historical decision number or mandatory code-package correspondence. Package boundaries are useful initial hints. Cross-cutting concerns may have independent homes. A single document may grow into a hierarchical area or be split/merged without changing its stable identities.

```markdown
---
id: runstate
title: Run state
requires:
  - principles
---

# Run state

## What holds

- Ownership follows §iro.owner-seam.
- References are minted exclusively by their owner and are never reused.

## Publication
<!-- id: runstate.publication requires: principles.single-writer -->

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

The content above is illustrative, not a newly approved trainer invariant. Use the actual accepted trainer source when migrating. Architecture documents carry no `status:` field: authority is computed from location and records (§4).

### 3.1 Identities

- A document's ID is `id:` in frontmatter. A section gets an ID only when something cites it on its own, as an HTML comment on the line after its heading: `<!-- id: <id> [requires: <id>, …] -->`. The comment is invisible in rendered Markdown and plain text for agents.
- ID syntax: lowercase dot-separated parts, `[a-z][a-z0-9-]*(\.[a-z0-9-]+)*`.
- IDs are declared, never derived from path, title, nesting depth or line number. The index finds them by scanning, so moving a file or section needs no bookkeeping. Promoting a section to a document moves its comment ID into frontmatter unchanged.
- A dotted prefix is a naming convention, not structure. A section's parent is the document or section that actually contains it. When a prefix and the actual location disagree after a move, `validate` warns and suggests a rename.
- Duplicate IDs and alias cycles are errors. Do not require an ID for every paragraph.

`openspec/architecture/ids.yaml` records identity history:

```yaml
renamed:            # old -> new; chains collapse, cycles are errors
  runstate.swap: runstate.publication
removed:
  runstate.legacy-handles: {reason: "folded into runstate.owners", see: runstate.owners}
legacy:             # historical crosswalk, may be many-to-many, never auto-rewritten
  D19: [runstate, runstate.restoration]
  "D19/Identities across restoration": runstate.restoration
```

- `openspec-arch mv <old> <new>` changes the declaration, adds the `renamed` entry, rewrites citations across Markdown, code and tests, and moves the ID's review and acceptance records. It rewrites Beads descriptions only with `--beads`, since those writes go to Dolt rather than Git.
- A citation of a renamed ID resolves, with a warning; `validate --fix` rewrites it. A citation of a removed ID is an error naming its replacement.
- Legacy entries preserve historical crosswalks (D-numbers and similar) without treating them as current authority. One historical ID may map to several new ones, so legacy rewrites are proposed by the tool and confirmed individually. In the trainer rework, code and tests cite D-numbers about 400 times, the design cites its own D/G numbers about 800 times and Beads descriptions about 550 times.

### 3.2 Citations and relationships

`§id` (section sign U+00A7 followed by an ID) is the citation in Markdown, code/docstrings, tests, Beads descriptions and enrolled instruction files. A citation ends at the first character outside the ID syntax; a trailing `.` is dropped so a citation can end a sentence. Citations in fenced code, inline code, and escaped as `\§` are ignored. Ordinary Markdown links remain valid for navigation.

The kind of relationship is decided by where the citation sits. There are no typed reference markers, and no relationship is declared twice.

| Source | Relationship |
|---|---|
| `§id` inside a `What holds` section | Governing dependency: mandatory context and review |
| `requires` in frontmatter or a section's ID comment | Governing dependency not cited in the text (for example principles not repeated inline) |
| `§id` elsewhere in architecture prose | Supporting reference: listed, loaded on request |
| `§id` in source or tests | Implementation/verification reference, discovered from the code side |
| Ordinary Markdown link | Navigation, never mandatory |
| `§id` in a bead description | Work obligation and context seed |

A `What holds` section extends from its heading (any level) to the next heading of the same or higher level. To mention an ID inside `What holds` without depending on it, use an ordinary Markdown link. `validate` reports unresolved references, a governing citation that is also listed in `requires` (redundant), and a `requires` entry that the text never cites (advisory; it can be legitimate). Forward/reverse indexes, code locations and affected documents are derived from actual citations and diffs. Optional path/directory mappings are useful for legacy code or generated sources but are not the primary source of truth.

### 3.3 Governing parts and inheritance

`What holds` marks governing invariants, constraints and boundaries at document level and optionally within addressed sections. Independently referenced sections should contain governing text or explicitly inherit it.

| Relationship | Loaded into context | Triggers review |
|---|---|---|
| Parent governing text | Yes | Only if cited |
| Explicitly inherited guarantee (cited in the section's own `What holds`) | Yes | Yes |
| Required external contract | Yes | Yes |
| Supporting reference | On request | No |

Explicit inheritance is a citation, so it needs no further grammar and survives moves. Universal constraints belong in principles and must still reach their actual consumers (§6B). Fingerprint the governing slice and its governing dependencies, not unrelated explanatory text. A detail-level consumer can explicitly depend on a more specific section/body when needed; never imply that all implementation details are covered by a top-level contract hash.

### 3.4 OpenSpec requirement references

`§spec:<capability>` cites a capability; `§spec:<capability>/<requirement-slug>` cites one requirement. The slug is the text after `### Requirement:`, lowercased, with each run of other characters replaced by `-`. Two requirements in one capability with the same slug are an error.

- Renames are computed from archived changes' `## RENAMED Requirements` `FROM:`/`TO:` pairs. No alias is maintained by hand.
- Inside a change, references also resolve against its ADDED and MODIFIED deltas, labelled as proposed.
- A requirement's fingerprint covers the whole requirement block, scenarios included.
- OpenSpec's native spec syntax is not altered.

### 3.5 Fingerprints

Fingerprints are taken over a canonical rendering of the parsed Markdown, not raw text:

| Element | Normalized | Preserved |
|---|---|---|
| Paragraph text | Whitespace runs, line wrapping | Every word and punctuation mark |
| Inline emphasis and code | `*` vs `_` markers | That something is emphasized or code, and its text |
| Lists | Bullet character, numbering style | Nesting, ordered vs unordered, item order |
| Tables | Cell padding and alignment | Rows, columns, cell text |
| Code blocks | Nothing | Everything, including indentation and language |
| A section's ID comment | Order of `requires` entries | The `requires` set; the ID itself is excluded |

The normalizer is versioned, and every record stores the version it used, so a normalizer change does not silently invalidate records. Hashes cannot distinguish a semantic change from a paraphrase.

## 4. Authority and architectural evolution

Design is maintained in place, not as append-only successive overrides. Separate historical decisions and research from the current governing text. An accepted decision must result in reconciliation of applicable canonical content, rather than relying on an agent reading a later decision that overrides an older one. Superseded text is deleted from the working tree; history stays in Git, Beads and change archives.

Three independent dimensions, all computed rather than stored as a field:

- Authority: proposed (an overlay in a change), accepted (in `architecture/` with a matching acceptance record), unaccepted (in `architecture/` without one: an error).
- Review: unreviewed, current, suspect (and deferred obligations).
- Realization: planned, partial, realized, based on linked work and verification rather than a second manually maintained progress tracker.

An accepted target can be current and unimplemented. Source code is not automatically more authoritative than accepted design. Implementation disagreement produces a finding; it does not license rewriting the design to match a bug. Do not flag intentional unimplemented target architecture as incorrect merely for being unfinished.

### 4.1 Proposed architecture as overlays

- A change proposes new or revised architecture under `openspec/changes/<c>/architecture/`, at the same relative path and with the same IDs as the accepted document it replaces. Proposals can always be committed; the acceptance gate applies only to `openspec/architecture/`.
- Each overlay records a `base`: the fingerprint of everything it replaces in the accepted text, governing and non-governing. Accepting an overlay therefore never overwrites intervening edits to details.
- Context with `--change <c>` shows accepted text with that change's overlays applied, labelled proposed. Without a change selected, only accepted text is shown, with a notice naming changes that propose revisions to the IDs shown. One change never sees another's overlays.
- When two changes overlay the same ID, accepting one makes the other's `base` stale. `validate` reports it as needing a rebase, and `accept` refuses until it is rebased. Conflicting proposals are resolved explicitly, never last-writer-wins.
- Archival refuses while a change still has overlays. Each must be accepted, explicitly withdrawn, or reconciled first.

### 4.2 Changes and acceptance

1. Explore proposed modifications within an OpenSpec change as overlays; do not silently override persistent accepted architecture.
2. Record decision and approval provenance for material governing changes.
3. Accept overlays into persistent architecture and reconcile affected requirements before dependent implementation relies on them.
4. Identify affected documents and work, reconcile blocking dependencies, queue remaining justified maintenance in Beads.
5. Implement and verify, synchronize native specs through OpenSpec, and verify surviving architecture/references at archival.

A short decision record may link a Beads discussion rather than duplicate its text. Beads owns deliberation/work, architecture owns the accepted outcome, Git-tracked records preserve durable rationale and evidence.

### 4.3 Approval, review and the threat model

Consistency review is not architectural acceptance. Agents may perform normal reviews, editorial repairs and implementation verification, with reviewer attribution and rationale. Material changes to governing guarantees require the project's designated decision authority, normally the maintainer unless explicitly delegated. Do not require the maintainer to personally approve every review across a large area.

The safeguard protects against good-faith agent mistakes, not hostile agents. Agents run as the user, with the user's Git identity and credentials, and can write any trailer, record or approval. `openspec-arch accept <id>… [--change <c>] --decision <source>` therefore requires an interactive terminal (TTY): it shows the governing diff, the decision source and affected consumers, then asks for confirmation. Agent shells have no terminal. This is documented as a workflow safeguard, not a security boundary. Stronger authorization (signed approvals, protected review) can be added as an option.

Acceptance is transactional. Promoting overlays, validating the result and writing acceptance records either all succeed or leave `architecture/`, the overlays and the records unchanged.

`Decision:` and `Editorial:` commit trailers may aid discovery but are not proof; CI checks the records.

### 4.4 Acceptance records

`openspec/.arch/acceptance/<id>.yaml`, latest state only, deterministic key order:

```yaml
version: 1
id: runstate.publication
accepted:
  fingerprint: sha256:…
  normalizer: 1
  decision: sd-scripts-syv.77      # bead, or another source
  approver: imi
  method: terminal                 # terminal | imported-baseline
  at: 2026-12-01T10:12:00Z
  provenance: {imported-from: "openspec/changes/rework-model-strategy-trainer/design.md:5120-5188@c6367d9"}
editorial:                         # agents may add
  - {from: sha256:…, to: sha256:…, reason: "split one bullet into two", by: {kind: agent, harness: claude-code}, at: …}
```

- Governing text whose current fingerprint is neither the accepted one nor reachable from it through editorial entries is an error at commit and in CI. The remedy is to move the edit into a change, or record it as editorial if its meaning is unchanged.
- Editorial entries keep ordinary rewording lightweight. They are shown in `prime` until the maintainer has seen them. They never clear downstream reviews: consumers of the changed slice still become suspect, and `review` offers a fast path showing the editorial reason.

## 5. Context engine

The CLI is the complete harness-independent interface. Agents, skills, hooks and CI call it rather than implementing independent parsers or policies.

Command surface (exact options not finalized):

```sh
openspec-arch prime
openspec-arch index [area]
openspec-arch search <query>
openspec-arch context <id>… [--index|--contract|--full] [--change <c>]
openspec-arch context --ids <id>,<id>
openspec-arch context --change <name>
openspec-arch context --bead <id>
openspec-arch context --spec <capability>
openspec-arch context --file <path> --lines <from>:<to>
openspec-arch impact <id>
openspec-arch impact --diff
openspec-arch validate [--area <id>] [--freshness] [--fix]
openspec-arch status [area]
openspec-arch review <id>
openspec-arch accept <id>… [--change <c>] [--import] --decision <source>
openspec-arch mv <old-id> <new-id> [--beads]
openspec-arch maintain [area]
```

`index` discovers IDs, areas, titles, sizes, summaries and status. `search` discovers candidates (lexical search and optional provider evidence); search rank does not determine governing authority. `context` resolves selected work, applicable principles, parent governing text, required dependency closure, relevant spec slices, scoped change overlays, task obligations and pending reviews. Optional explanatory context is separate from required context. Provide provenance (path, stable ID, change/authority and revision), deduplicate, handle cycles, use deterministic ordering and report coverage.

Progressive disclosure: index (navigation and area inventory), contract (authored governing text and applicable dependencies), full (complete selected source unit and required context). Do not maintain independently generated semantic summaries as alternative authority. Area index retrieval must not recursively load every descendant.

### 5.1 Budgets and incomplete context

- Budgets are estimated tokens (characters ÷ 4), deterministic and tokenizer-free, configured in `arch.yaml`. Starting defaults: `context` 24k, read and search hooks 2k per call, `prime` 3k.
- Notices (pending acceptance, conflicts, open reviews, proposed revisions in other changes) come first, in a reserved share of the budget. If they exceed it, they collapse to counts by type plus the command that lists them. They are never dropped.
- Fill order after notices: the target's governing text; applicable principles; parent governing text; governing slices of required dependencies, closest first; the target's full text with `--full`; supporting references as ID and size only. Ties break by ID.
- Mandatory content is never cut mid-slice. When it does not fit, output stops at a slice boundary and an `Omitted (mandatory)` block lists each missing ID, its size, why it is required and the exact command to fetch it. The exit code is 3 and JSON output has `"complete": false`. Skills instruct agents to fetch the remainder before working; `--allow-incomplete` acknowledges an incomplete result explicitly.
- Retrieval always progresses: an explicitly requested single ID is always returned whole, marked over-budget if necessary, so a follow-up command never returns the same incomplete result. An oversized governing slice is a structural warning in `validate`.
- Context cannot override authority simply because an item ranks higher.

### 5.2 Context on direct reads and searches

Agents keep using ordinary Read, Grep and shell tools. Where a harness has hooks, the adapter passes what was read to `context --file … --lines …`:

| Operation | Additional context |
|---|---|
| Read an architecture section | Its governing text and parent governing text |
| Search architecture | Matched IDs and governing text of the first matches, with a count of the rest |
| Edit governing content | Acceptance state and affected consumers |
| Read stale or proposed design | Outstanding review obligations, pending overlays |

Each piece of governing text is shown once per session. A per-session ledger under `git rev-parse --git-path openspec-arch/` (untracked, worktree-local) records what was shown; it resets on compaction, and a slice is shown again if its text changed. For harnesses without hooks, repository instructions and skills are the fallback; they cannot guarantee that an agent reading only a fragment sees them.

`prime` stays compact: project navigation, governing principles, active work/change selection guidance, high-priority unresolved reviews, unseen editorial entries and commands. Startup/compaction restores selected work context where possible, not all architecture or all beads. It runs alongside `bd prime`, preserving the existing Beads output.

## 6. Maintainability: three complementary approaches

The large-content problem requires internal design consistency, design–implementation consistency and design–work consistency. The three approaches below are not three separate tools.

| Approach | Benefits | Costs and limits | Role |
|---|---|---|---|
| A. Change-driven maintenance | Fits native OpenSpec lifecycle; cheap; natural Beads integration | Depends on agents identifying all affected areas; weak out-of-band coverage | Normal development workflow |
| B. Dependency-aware freshness | Deterministic, durable, bounded review obligations; works across sessions | Depends on explicit relationship coverage; false positives and fan-out | Primary maintenance mechanism |
| C. Semantic maintenance | Finds contradictions, duplication and missing links beyond declared graph | Agent cost, incomplete coverage, nondeterministic judgment | Targeted supplemental review |

### A. Change-driven workflow

Compute modified architecture from Git/worktree diffs and change overlays rather than require up-front reads/modifies lists. Use explicit relationships to identify direct consumers; inspect likely additional relationships. Reconcile affected design and specs and update Beads. Before implementation, ensure relevant governing material is available; before archive, check overlays, persistence and unresolved obligations. A-only is insufficient because changes can occur outside OpenSpec and agents can miss relationships.

### B. Dependency-aware freshness

Track the reviewed revision of every governing relationship. Compare stable IDs and normalized fingerprints over narrow slices (document contract, section contract, explicit detail, spec requirement, or code anchor). Report broken identities separately from changed content, unreviewed baselines, deferred reviews and incomplete coverage. Editing a dependent document does not count as reviewing it.

Review records are sharded per consumer: `openspec/.arch/reviews/<consumer-id>.yaml` for accepted architecture and `openspec/changes/<c>/.arch/reviews/` for a change's proposed content. Each relationship records both sides as they were when that pair was reviewed:

```yaml
version: 1
consumer: runstate.restoration
dependencies:
  runstate.publication:
    slice: contract              # contract | full | spec | code
    consumer-fingerprint: sha256:…
    fingerprint: sha256:…
    normalizer: 1
    outcome: unchanged           # revised | unchanged | deferred | escalated
    reason: "Restoration reads the installed generation; swap semantics unaffected."
    reviewer: {kind: agent, harness: claude-code, session: 7d00…}   # or {kind: human, name: imi}
    at: 2026-12-01T10:12:00Z
    commit: d1ad87b
    obligation: openspec-arch-xyz   # deferred only
```

- A relationship is suspect when either side's current fingerprint differs from its record. Suspicion is computed, never stored.
- Records hold the latest state only; history is in Git. Serialization is deterministic and merge-friendly.
- `review` re-reads fingerprints and the record file immediately before writing and refuses if either changed since it presented the review. Concurrent reviews of the same pair conflict in Git and are resolved by reviewing again.
- When an overlay is accepted, its change-scoped reviews move into `openspec/.arch/reviews/` only where their fingerprints still match.

For A <- B <- C (B depends on A, C depends on B): when A changes, B's direct dependency is suspect; C is a potential indirect impact and must see unresolved upstream issues if relying on B. Do not automatically require full review of C when B's contract is unchanged and B has been reconciled. If B's governing interface changes, C becomes directly suspect. Traverse the reverse graph with cycle handling and show dependency paths; distinguish mandatory context closure from maintenance propagation. High fan-out global principles warrant careful review, not a blanket policy to invalidate everything for every edit.

A review offers old/current content or accessible diff, affected slice, dependency path, associated specs/work, and existing evidence. Outcomes: revised and reviewed, unchanged with justification, deferred into a linked obligation, or escalated as architectural conflict. Explicit review is required to refresh baselines; no automatic re-stamping after arbitrary edits. Historic approval may remain valid for an unchanged governing slice while a dependency review is stale.

### C. Semantic maintenance

Provide bounded review packages for existing agents, not a new LLM runtime. Include diffs, applicable governing content, explicit dependencies, relevant related documents, requirements, code and beads. Agents can discover contradictions, missing links, duplications, invalid task scopes, outdated instructions, oversize units, and opportunities to split/merge areas. Findings are proposals/evidence until reviewed; semantic inference must not automatically become a blocking governing dependency or accepted architectural decision.

Trigger at significant changes, milestones, recurring inconsistency findings, cross-cutting revisions, or archive review; avoid constant full-repository audits. For large areas, split review by subject and track independent review beads. Maintain area-level status, context size, unresolved findings, and structural warnings. No guarantee of comprehensive semantic verification.

## 7. Derived knowledge and code traceability

Distinguish references (resolve source), generated content (rebuild from source and detect divergence), and derived content (independent interpretation requiring review). Enroll relevant `AGENTS.md`, `CLAUDE.md`, skills, module READMEs, tests and comments as tracked consumers; these are the most-read copies of architectural rules and must not be invisible to freshness tracking. Managed instruction blocks can extract compact governing principles and workflow guidance, leaving unrelated user-authored text intact. Track copies that encode actual architectural rules, not every incidental mention. External agent memories require explicit integration and cannot be assumed accessible.

Code-side `§id` citations survive file relocation and supply reverse references. Tests cite the requirements or design guarantees they verify. A simple deterministic scanner is enough for the native baseline; distinguish comments, examples, strings and real citations as feasible, report scan coverage and ambiguity. Fingerprint explicitly enrolled implementation references (start with files or well-defined text/symbol slices; normalize syntax later where supported). Keep code drift distinct from an implementation that is intentionally incomplete. Requirement and test relationships are evidence, not proof of semantic correctness.

## 8. Optional Codebase Memory integration

Codebase Memory indexes Markdown headings as Section nodes (named by heading text, recording only the heading line), document-to-code mention edges, code call/import/test relationships and `detect_changes` diff analysis. It has no stable architectural IDs, section-to-section governing edges, code-to-design links, or review semantics, and reports substantial unresolved/ambiguous mentions. Its ADR store lives in its own database rather than Git.

Its standalone CLI exposes its tools independently of harness MCP configuration. Use it as the first optional implementation-evidence provider; do not require it. A small provider interface may support `find_consumers`, `find_related_symbols`, `analyze_changes`, `find_affected_tests`, `check_coverage`. A missing/stale/partial index produces explicit degraded coverage, not false success. Do not automatically force full reindexing from hooks. Avoid duplicating AST/call-graph infrastructure if the provider can supply sufficient evidence. Its document-to-code edges are also a way to find copies of rules in instruction files and READMEs.

Combine declared impact (citations, fingerprints, governing dependencies and beads) with discovered impact (changed symbols, callers, mentioned docs and tests). Label inferred relationships as candidates, never silently elevate them into authoritative edges. Codebase Memory identifies what might need review; openspec-arch records what was reviewed and at which revisions. Keep decisions and approval evidence in Git/Beads, not its ADR store. Validate the installed version, CLI contracts and worktree/index freshness when implementing.

## 9. Beads integration and maintenance execution

Each relevant bead references its OpenSpec change, applicable stable design IDs and specification requirements as `§id` and `§spec:` citations in its description, and has appropriate acceptance/verification criteria. Derive reverse links; use structured fields only where available/needed. Beads owns all execution dependencies and progress. Native OpenSpec tasks remain milestones and links where practical, not a second issue database.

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

Stable finding identities are based on the obligation/consumer/relationship, not a new ID for every run. Repeated checks update/deduplicate existing work; a new revision can invalidate prior review evidence without multiplying beads. Separate detection from mutation: default reports read-only, explicit authorized operation creates/updates beads. Record reason, scope, source change and dependencies; block only work that actually depends on unresolved governing content. Beads is the maintenance scheduler, not a duplicate storage system for fingerprints.

## 10. Agent and enforcement integration

Three layers:

1. The harness-independent CLI is the whole tool. Anything a hook does is a single CLI call.
2. Shared skills in `.agents/skills/` and a managed block in `AGENTS.md`/`CLAUDE.md` (the pattern Beads uses), plus an architecture-aware apply workflow.
3. Git/CI and explicit Beads validation for common enforcement; harness-specific hooks supply point-of-work context and faster feedback.

Suggested skill responsibilities: extension entry/navigation, architecture design/revision, maintenance/review, selective apply. Exact skill names are open and follow OpenSpec's `openspec-*` naming; avoid copies of standard OpenSpec skills.

| Event | Action |
|---|---|
| Session start / compaction | Prime alongside Beads; restore selected context; reset the read-context ledger on compaction |
| Read or search architecture | Governing and parent context, deduplicated per session (§5.2) |
| Change creation | Consult affected architecture |
| Bead creation/update | Resolve IDs and show the applicable governing text itself; validate scope against it via agent judgment |
| Bead selection | Load governing context, inspect freshness |
| Design edit / relevant code diff | Compute changed slices and affected obligations |
| Apply/review | Use bounded context; check design/spec/code consistency |
| Bead closure | Check applicable review obligations and verification references |
| Commit/CI | Check staged/committed snapshot, references, acceptance records, configured freshness |
| Archive | Refuse with remaining overlays; verify surviving references; no undisclosed blocking obligations |

Hooks perform cheap deterministic checks at meaningful boundaries, not expensive semantic analysis after every tool use. Context injection alone cannot guarantee an already-issued bead write follows principles; a harness may need pre-write denial/retry or post-write validation. Git hooks are bypassable and Beads writes go to Dolt rather than through Git commits, so do not claim universal enforcement; in harnesses without tool hooks, the bead-write check falls back to skill instructions plus `validate` flagging beads whose cited IDs have changed. CI evaluates the actual candidate snapshot, not unstaged working files. Chain existing Beads Git hooks; never overwrite them.

OpenSpec lifecycle actions (`change.create.before`, `change.apply.before`, `change.apply.completed`, `change.archive.before`, `change.archive.completed`, plus `custom.*`) merged to OpenSpec main on 2026-11-28, after 2.2.0. They are configured under `lifecycle:` in `config.yaml`, run in suggest or auto mode, and are instructions rather than executed enforcement. Integrate them once released. Apply-before alone does not solve all-files context loading if the skill has already requested it.

### Harness adapters

Claude Code gets the first adapter. The others are documented and built when needed. The same event names do not guarantee compatible payloads or behavior, so CLI and interactive surfaces are tested separately.

| Harness | Use | Extension mechanism |
|---|---|---|
| Claude Code | VS Code extension (interactive), CLI (delegation) | Hooks and plugins |
| Codex | VS Code extension, CLI | `hooks.json` with the same event names as Claude Code |
| Antigravity (`agy`) | VS Code extension, CLI | Plugins; no hooks found |
| OMP | CLI, interactive and delegation | Hook and extension files (`--hook`, `-e`) |
| OpenCode | Expected delegation | Plugins |
| Hermes | Command center, future delegation | Shell-script hooks |

## 11. Validation, coverage and failure behavior

Deterministic errors: duplicate/missing IDs, invalid required references, citations of removed IDs, alias cycles, unresolved required spec/bead references where enrolled, malformed metadata, missing required governing content, unaccepted governing text in `architecture/`, stale overlay bases at acceptance, remaining overlays at archive, broken generated blocks, and blocking unresolved review obligations under configured policy. Warnings/advisories: citations of renamed IDs, prefix/location mismatches, redundant or uncited `requires`, suspect dependencies not blocking current work, unreviewed optional content, incomplete provider/index/scan coverage, untracked candidates, excessive size/fan-out, ambiguous relationships and potential duplicates.

Return machine-readable, versioned findings with stable identity, type, severity, authority, affected IDs, source locations, revision, dependency path, coverage and recommended action. Distinguish check failure from inability to check. A zero-finding report with no enrolled anchors is not full verification. Validation is read-only by default (except `--fix` for renamed citations); generation, review, acceptance, and bead mutations require explicit operations. Avoid blindly refreshing records to pass CI. Support full structural checks and changed-scope checks with safe global identity/reference validation. Caches and graph data are reconstructable; acceptance and review records are durable. Design for concurrent agents/worktrees, deterministic serialization and stale-write detection.

## 12. Implementation

The tool is not a large system: Markdown parsing, IDs, a dependency graph, hashes, and calls to `bd`, `openspec` and optionally `codebase-memory`. Build the full design in dependency order rather than a reduced first version, testing against real content early while the document model is still cheap to change. Any part of the committed trainer rework can serve as test content.

1. Document model: parsing, IDs and `ids.yaml`, citations, `What holds` slices, spec references, fingerprints.
2. Discovery/index/search, context resolution, budgets, prime; cover native OpenSpec specs/tasks as well as architecture.
3. Reverse impact, review records, acceptance and overlays, structural validation, coverage reporting.
4. `arch` OpenSpec schema, architecture-aware apply and skills, Beads references and task-context resolution, maintenance operations with stable finding deduplication.
5. Managed derived knowledge, semantic review packages, Git/CI gates, Claude Code adapter. Document other adapters.
6. Optional Codebase Memory provider and narrow code anchors; defer custom AST/transitive code analysis unless evidence shows the provider/native baseline insufficient.
7. Qualify workflows and migrate more real content.

Language: TypeScript on Node, published to npm as `openspec-arch`. Every OpenSpec user already has Node (OpenSpec requires 20.19+), it matches OpenSpec's ecosystem and the skills installer, and OpenCode/OMP plugins are JS/TS. Markdown parsing uses a CommonMark parser with exact source positions (micromark/mdast). OpenSpec is used only through its CLI and `--json` output, never its internals.

Suggested repository structure: `schemas/`, `skills/`, `hooks/`, `src/{cli,documents,authority,dependencies,context,validation,maintenance,integrations/{openspec,beads,codebase-memory}}`, `tests/`, `docs/`.

## 13. Migration and qualification

Provide general migration support: inventory existing headings/references/sizes, identify subject boundaries, extract sections, reconcile duplicate and superseded claims, preserve historical crosswalks in `ids.yaml`'s `legacy`, map code citations and Beads references, validate, and establish explicit baselines. Preserve the original material in Git; verify that no governing obligation is silently dropped.

- Import records whatever provenance is available (source file, lines, commit, decision references). Missing recorded evidence is not an unresolved decision; acceptance history spread across commits, specs, Beads and sessions does not make a design unsettled.
- Imported prose is never marked accepted automatically. Each imported area is accepted once as a baseline through `accept --import`, which records `method: imported-baseline` and the import provenance.
- Beads memories are a migration source. Memories that state architectural rules move into the architecture (usually principles); the memory shrinks to its incident and a citation. Workflow lessons and incidents stay memories.
- Historical decision mapping can be many-to-many; do not replace D-numbers mechanically without checking meaning.

Acceptance scenarios for the extension:

- Ordinary stock OpenSpec change remains unaffected.
- Large architecture change yields bounded governing context without reading all design/spec/task content; missing mandatory slices are explicit and always retrievable.
- Section move/split/heading rename preserves stable citations, ancestry and correct resolution.
- Detail-only change does not invalidate contract-only consumers; governing change invalidates direct consumers, reports indirect impact and updates work context.
- Editing a dependent document does not clear review state; explicit review against current versions does.
- Unaccepted governing change is distinguishable from accepted design and from proposed overlays; editorial changes can be handled without a maintainer approving every review.
- Two changes proposing the same ID neither see nor overwrite each other; accepting one forces the other to rebase.
- A failed acceptance leaves architecture, overlays and records unchanged.
- Pending accepted target architecture is not treated as an implementation defect; actual disagreement is surfaced, not silently rewritten.
- Repeated maintenance detection deduplicates beads; parallel reviews cannot overwrite newer baselines unnoticed.
- Derived instruction block changes are synchronized or flagged; code/test citations survive file moves; broken references are reported.
- Compaction restores useful context; CLI fallback and CI work without harness hooks; existing Beads hooks still work.
- Archival is refused with remaining overlays, and retains governing architecture and valid links.
- Optional Codebase Memory absence, partial coverage and stale index degrade discovery only, not native validation.

Measure context size, required-context recall on curated cases, incorrect reference resolution, review fan-out/noise, time/effort to reconcile changes, and maintenance task duplication. Replay real incidents from the trainer rework with fresh agents (per-scenario framing of syv.87–89; the library-imports-IR rule entering without agreement and being copied into CLAUDE.md and a test; rules present in memories but absent at the moment of writing). Do not present synthetic suitability scores as benchmark data.

## 14. Open items

Proposed by the agent, not yet confirmed:

- A change to a principle creates one triage obligation (a review of which documents it actually affects), rather than marking every consumer suspect.
- An optional harness ask-permission rule on `openspec-arch accept`, supplementing the terminal check (unverified whether auto mode bypasses it).
- For shell searches (`grep -n`, `rg`), the read hook takes file paths from the output's `path:line:` prefixes rather than parsing the command.

To settle during implementation:

- How a read hook knows the active change outside a change's own files (path, a per-session `use <change>` selection, or the branch name), together with verifying Claude Code's hook payloads (session ID, compaction source, PostToolUse context for Read/Grep/Bash).
- Skill routing for `arch` vs stock changes.
- Beads field and command compatibility.

## 15. Research references and verification limits

- [OpenSpec custom schemas](https://github.com/Fission-AI/OpenSpec/blob/main/docs-lab/reference/schemas/schema-yaml.md), [customization](https://github.com/Fission-AI/OpenSpec/blob/main/docs/customization.md), [agent contract](https://github.com/Fission-AI/OpenSpec/blob/main/docs/agent-contract.md), [workflow instructions](https://github.com/Fission-AI/OpenSpec/blob/main/src/commands/workflow/instructions.ts), [lifecycle implementation](https://github.com/Fission-AI/OpenSpec/blob/main/src/core/lifecycle.ts). Installed version 2.2.0; lifecycle actions are on main only as of 2026-12-01.
- [Beads](https://github.com/gastownhall/beads): existing work graph and priming pattern; preserve `bd prime` and hook compatibility.
- [grund](https://github.com/agent-grounds/grund): stable typed citations, selective reads, generated indexes/guidance, [declaration maintenance](https://github.com/agent-grounds/grund/blob/main/docs/user-facing/structure.md#maintaining-declarations), [section locks](https://github.com/agent-grounds/grund/blob/main/docs/functional-spec/FS-section-lock.md), [co-change recipe](https://github.com/agent-grounds/grund/blob/main/docs/user-facing/cochange.md).
- [c-docc](https://github.com/ljleb/c-docc): [symbol graphs](https://github.com/ljleb/c-docc/blob/main/docs/explanation/symbol-graphs.md), [review workflow](https://github.com/ljleb/c-docc/blob/main/docs/how-to/review-linked-docs.md), [approval format](https://github.com/ljleb/c-docc/blob/main/docs/reference/cli.md). Recursive fingerprints and dependency-path diagnostics inspire impact tracking. Do not copy its implicit re-baselining of edited sections.
- [Drift](https://github.com/fiberplane/drift): [agent skill](https://github.com/fiberplane/drift/blob/main/.claude/skills/drift/SKILL.md), [relink gate](https://github.com/fiberplane/drift/tree/main/examples/relink-gate), [JSON coverage report](https://github.com/fiberplane/drift/blob/main/docs/check-json-schema.md). Narrow syntax-aware anchors and explicit review inspire reconciliation; acknowledgment flags alone do not prove review.
- [Doorstop](https://github.com/doorstop-dev/doorstop): suspect-link fingerprints; [Living Docs](https://github.com/ejklock/living-docs-skill): progressive disclosure; [SpecD](https://github.com/specd-sdd/SpecD): context compilation ideas; [arc42](https://arc42.org/): architecture organization. Borrow mechanisms rather than adopt an alternative specification workflow.
- [Codebase Memory](https://github.com/DeusData/codebase-memory-mcp#cli-mode): optional standalone CLI evidence provider.

grund, c-docc and Drift were described from their documentation and have not been run or verified. No implementation or migration has been performed. Commands and record examples are the agreed shapes; exact options may still change.
