# Proposal

## Why

Large OpenSpec changes that carry a whole architecture become unmaintainable as single documents. The trainer rework's design is about 7,000 lines (130k tokens), with specs and tasks adding about 105k more. Agents read fragments by search and miss the rules that govern them. Older text contradicts newer text, and decisions settled elsewhere never reach the design. Rules sitting in startup memories are absent when a bead or design edit is written. Stock apply would load about 240k tokens for that change.

OpenSpec owns the change lifecycle and behavioral specs, and Beads owns work. Neither keeps an accepted architecture that outlives changes, addresses its parts stably, hands agents only the text governing their work, or tracks what needs review when something it depends on changes. The agreed design is in [docs/proposal/openspec-arch-proposal.md](../../../docs/proposal/openspec-arch-proposal.md); this change builds it.

## What Changes

- A new standalone CLI, `openspec-arch`, published to npm. The CLI is the whole tool; skills, hooks and CI call it.
- Persistent accepted architecture in `openspec/architecture/`: Markdown documents with declared stable IDs, `What holds` governing parts, `§id` citations whose kind follows from where they sit, and an `ids.yaml` registry of renamed, removed and legacy IDs.
- `§spec:` references to OpenSpec capabilities and requirements, using OpenSpec's own names, with renames derived from archived deltas.
- Markdown-aware fingerprints of governing slices, per-relationship review records, computed suspicion and reverse impact.
- Proposed architecture as overlays inside changes, transactional terminal-only acceptance, acceptance records with editorial entries, and an archive gate for remaining overlays.
- Bounded context resolution (`index`, `search`, `context`, `prime`) that reports omitted mandatory content and always permits progress, plus context on direct reads and searches, deduplicated per session.
- Structural validation with machine-readable findings, Git pre-commit and CI gates, and Beads integration with deduplicated maintenance findings.
- An opt-in `arch` OpenSpec schema, an architecture-aware apply workflow, skills and a managed instruction block, leaving OpenSpec's own files untouched.
- A Claude Code adapter; other harnesses documented.
- An optional Codebase Memory evidence provider.
- Migration support for importing existing architecture with provenance.

No existing behavior changes: projects and changes that don't opt in keep stock OpenSpec behavior.

## Capabilities

### New Capabilities

- `architecture-documents`: document and section identities, `What holds` governing parts, inheritance, the ID registry and ID renames.
- `architecture-references`: the `§id` and `§spec:` citation grammar, relationship kinds by location, resolution and code/test/bead scanning.
- `architecture-freshness`: fingerprints, per-relationship review records, suspicion, reverse impact and review.
- `architecture-acceptance`: authority states, change overlays, acceptance, editorial records and the archive gate.
- `architecture-context`: index, search, context resolution, budgets, incomplete-context reporting, prime and read-time context.
- `architecture-validation`: structural validation, finding format and severity, Git and CI gates.
- `architecture-maintenance`: Beads references, finding-to-bead handling with stable identities, principle triage and semantic review packages.
- `architecture-migration`: importing existing design with provenance, legacy crosswalks, baseline acceptance and memory migration.
- `openspec-integration`: the opt-in `arch` schema, architecture-aware apply, lifecycle integration and coexistence with stock OpenSpec.
- `agent-guidance`: shipped skills, the managed instruction block, and derived instruction content tracked against the architecture.
- `harness-adapters`: the adapter contract, the Claude Code adapter and documentation for other harnesses.
- `code-evidence`: the optional code-evidence provider interface and the Codebase Memory provider.

### Modified Capabilities

None. This repository has no existing specs.

## Impact

- New TypeScript/Node package and CLI in this repository; runtime requirement is Node 20.19+, which OpenSpec already requires.
- Projects that opt in gain `openspec/architecture/`, `openspec/.arch/`, `openspec/arch.yaml`, `openspec/schemas/arch/`, skills in `.agents/skills/`, a managed block in `AGENTS.md`/`CLAUDE.md`, and Git hooks chained with existing Beads hooks.
- Depends on the `openspec` CLI (2.2.0 behavior), the `bd` CLI, and optionally the `codebase-memory` CLI, each used through its command-line interface only.
- OpenSpec lifecycle actions are unreleased as of 2026-12-01; integration with them is conditional on the installed version.
