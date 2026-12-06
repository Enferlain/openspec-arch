# architecture-maintenance Specification

## Purpose

Turns findings about architecture into bounded, deduplicated work in Beads, and prepares review packages that let existing agents perform semantic maintenance without the tool becoming an LLM runtime.

## Requirements

### Requirement: Detection is separate from mutation
Commands that detect findings SHALL be read-only. Creating or updating beads from findings SHALL happen only through `openspec-arch maintain` with an explicit apply flag.

#### Scenario: Dry run
- **WHEN** `openspec-arch maintain` runs without the apply flag
- **THEN** it lists the beads it would create or update and modifies nothing

### Requirement: Stable finding-to-bead mapping
Each bead created from a finding SHALL carry the finding's stable identity. Running maintenance again for the same finding SHALL update that bead rather than create another.

#### Scenario: Repeated maintenance
- **WHEN** `maintain` with the apply flag runs twice while the same relationship remains suspect
- **THEN** exactly one bead exists for that finding

#### Scenario: New revision of the same finding
- **WHEN** the dependency changes again before the bead is resolved
- **THEN** the existing bead is updated with the new revision and no second bead is created

### Requirement: Finding handling
Maintenance SHALL map finding types to actions: broken required references and unresolved governing conflicts block the work that depends on them; direct suspect dependencies become review beads; indirect impacts are triaged; outdated explanations go to the normal backlog; implementation violations become corrective beads; structural opportunities become optional beads.

#### Scenario: Broken required reference blocks work
- **WHEN** bead `x-12` cites `§runstate.restoration` and that section's governing dependency is unresolved
- **THEN** the repair bead is created and `x-12` is made to depend on it

### Requirement: Principle triage bead
A principle triage obligation SHALL map to a single bead per principle revision listing its consumers, and recording the triage SHALL convert only the selected consumers into review findings.

#### Scenario: Principle triaged
- **WHEN** a principle triage bead is resolved by naming two affected consumers
- **THEN** maintenance creates review findings for those two consumers only

### Requirement: Bead review baseline
`openspec-arch review --bead <id>` SHALL record in the bead's metadata, for each cited ID and spec reference, the governing fingerprint it was reconciled against. For a cited reference with no recorded fingerprint, the baseline SHALL be its governing content at the last commit before the bead's creation time. Other updates to the bead SHALL NOT change any baseline.

#### Scenario: Progress update does not reset the baseline
- **WHEN** bead `x-12` cites `§runstate.publication`, that section's governing text changes, and `x-12`'s status and notes are then updated
- **THEN** `x-12`'s reference to `runstate.publication` is still reported as changed

#### Scenario: Bead reviewed
- **WHEN** `review --bead x-12` records that `x-12` was reconciled with the current `runstate.publication`
- **THEN** `x-12`'s reference is reported current until that section's governing text changes again

### Requirement: Bead context and freshness
`context --bead <id>` SHALL report each cited ID or spec reference whose current governing content differs from the bead's baseline for it, with the diff command and the review requirement.

#### Scenario: Cited contract changed after bead was written
- **WHEN** bead `x-12` cites `§runstate.publication` and that section's governing text differs from `x-12`'s baseline for it
- **THEN** context for `x-12` includes a notice that `runstate.publication` changed, with the diff command

### Requirement: Closed beads are not reopened automatically
Architecture changes SHALL NOT reopen closed beads. When a closed bead's cited governing content changes, maintenance SHALL report it as an impact for triage.

#### Scenario: Closed bead's contract changes
- **WHEN** a closed bead cites a section whose governing text changes
- **THEN** the bead stays closed and the change appears as an indirect impact finding

### Requirement: Semantic review packages
`openspec-arch maintain --package <area|id>` SHALL produce a bounded review package for an agent containing diffs, governing content, dependencies, related documents, requirements, citing code and beads, and the instructions for reporting findings. Findings reported back SHALL be recorded as proposals, never as accepted architecture or blocking dependencies.

#### Scenario: Package for an area
- **WHEN** a review package is produced for `runstate`
- **THEN** it stays within the context budget and states which content was omitted

#### Scenario: Agent reports a contradiction
- **WHEN** an agent reports a contradiction between two sections from a package
- **THEN** it is recorded as a proposed finding and does not change either section's authority
