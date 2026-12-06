# architecture-freshness Specification

## Purpose

Tracks whether each governing relationship has been reviewed against the current text of both sides, so that changes to governing content produce bounded, explicit review obligations instead of silent drift.

## Requirements

### Requirement: Markdown-aware fingerprints
A fingerprint SHALL be computed over a canonical rendering of the parsed Markdown slice. Whitespace runs, paragraph line wrapping, list bullet characters, list numbering style, emphasis marker characters and table cell padding SHALL NOT affect it. Words, punctuation, list nesting and order, ordered versus unordered lists, table structure and code block content SHALL affect it.

#### Scenario: Rewrapped paragraph
- **WHEN** a governing paragraph is rewrapped to a different line width with no word changed
- **THEN** its fingerprint is unchanged

#### Scenario: Code block indentation
- **WHEN** indentation inside a fenced code block in a governing slice changes
- **THEN** its fingerprint changes

#### Scenario: List nesting
- **WHEN** a nested list item is moved up one nesting level without other edits
- **THEN** the fingerprint changes

### Requirement: Fingerprint scope
A section's governing fingerprint SHALL cover its governing slice and the set of IDs in its `requires`, independent of their order. The section's own ID SHALL be excluded. A spec requirement's fingerprint SHALL cover its whole block including scenarios.

#### Scenario: Requires reordered
- **WHEN** a section's `requires` list is reordered
- **THEN** its fingerprint is unchanged

#### Scenario: Requires entry added
- **WHEN** an ID is added to a section's `requires`
- **THEN** its fingerprint changes

### Requirement: Versioned normalization
Each fingerprint stored in a record SHALL carry the normalizer version that produced it. When the current normalizer version differs from a record's, the tool SHALL recompute with the recorded version where supported, or report the relationship as unverifiable, never as suspect.

#### Scenario: Normalizer upgraded
- **WHEN** records carry `normalizer: 1` and the tool uses normalizer 2
- **THEN** no relationship is reported suspect solely because of the version change

### Requirement: Per-relationship review records
Review records SHALL be stored per consumer in `openspec/.arch/reviews/<consumer-id>.yaml`, or `openspec/changes/<c>/.arch/reviews/<consumer-id>.yaml` for a change's proposed content. Each dependency entry SHALL record the consumer and dependency fingerprints at that review, the slice kind, outcome, reason, reviewer, time and commit.

#### Scenario: Dependencies reviewed at different times
- **WHEN** a consumer's dependency on `a` is reviewed, the consumer is edited, and then its dependency on `b` is reviewed
- **THEN** the entry for `a` still holds the consumer fingerprint from its own review and is suspect, and the entry for `b` is current

### Requirement: Computed suspicion
A relationship SHALL be suspect when the current fingerprint of either the consumer or the dependency differs from that relationship's record, and unreviewed when no record exists. Suspicion SHALL be computed on demand and never stored.

#### Scenario: Dependency governing text changes
- **WHEN** the governing slice of `runstate.publication` changes
- **THEN** every recorded relationship depending on it becomes suspect

#### Scenario: Detail-only change
- **WHEN** only the `### Design` part of `runstate.publication` changes
- **THEN** consumers depending on its contract slice are not suspect

### Requirement: Principle changes create one triage obligation
IDs configured as principles in `openspec/arch.yaml` SHALL be exempt from per-consumer suspicion. When a principle's governing fingerprint differs from its last triage record, the tool SHALL report one triage obligation for that principle listing its consumers, and consumers SHALL NOT be reported suspect because of it. Recording the triage SHALL clear the obligation.

#### Scenario: Principle reworded
- **WHEN** the governing slice of principle `principles.single-writer`, cited by 40 documents, changes
- **THEN** status reports one triage obligation for `principles.single-writer` listing 40 consumers, and none of the 40 is reported suspect because of it

#### Scenario: Triage selects affected consumers
- **WHEN** the triage is recorded naming three consumers as affected
- **THEN** the triage obligation clears and those three relationships are reported suspect

### Requirement: Editing is not reviewing
Editing a consumer or dependency SHALL NOT create, update or refresh any review record. Only the `review` operation SHALL write review records.

#### Scenario: Consumer edited after dependency change
- **WHEN** a suspect consumer document is edited
- **THEN** its relationships remain suspect until reviewed

### Requirement: Review operation
`openspec-arch review <id>` SHALL present, for each suspect or unreviewed relationship, the previous and current dependency text or diff, the dependency path, and associated specs and beads. It SHALL record one of the outcomes revised, unchanged, deferred (with a linked bead) or escalated, with a reason and reviewer identity.

#### Scenario: Deferred review
- **WHEN** a review is recorded as deferred with bead `x-12`
- **THEN** the record stores outcome `deferred` and obligation `x-12`, and the relationship is reported as deferred, not current

### Requirement: Stale-write protection
Before writing a review record, the tool SHALL re-read the fingerprints and the record file, and SHALL refuse to write if either changed since the review was presented.

#### Scenario: Concurrent change during review
- **WHEN** another process modifies the dependency's governing slice after the review was presented and before it is recorded
- **THEN** the review is refused with a message to review again, and the record is unchanged

### Requirement: Deterministic record serialization
Record files SHALL be written with a format version, a fixed key order and dependencies sorted by ID, so that equal content produces identical bytes and unrelated reviews touch different lines.

#### Scenario: Re-recording identical review
- **WHEN** a review is recorded twice with identical content
- **THEN** the record file bytes are identical

### Requirement: Indirect impact
For a chain where C depends on B and B depends on A, a change to A SHALL make B's relationship suspect and report C as an indirect impact with its dependency path. C SHALL become directly suspect only when B's governing fingerprint changes. Cycles SHALL be reported, not looped.

#### Scenario: Upstream change, downstream contract unchanged
- **WHEN** A's governing slice changes and B's governing slice does not
- **THEN** B's relationship to A is suspect and C is listed as indirect impact via B, not as suspect

### Requirement: Tracked instruction consumers
Files enrolled in `openspec/arch.yaml` as instruction consumers (for example `AGENTS.md`, `CLAUDE.md`, skills, module READMEs) SHALL be scanned for citations and treated as consumers of the cited IDs for freshness.

#### Scenario: Instruction file cites a changed principle
- **WHEN** enrolled `CLAUDE.md` cites `§principles.no-ir-in-libraries` in a review-tracked block and that principle changes
- **THEN** the relationship from `CLAUDE.md` is reported in impact output
