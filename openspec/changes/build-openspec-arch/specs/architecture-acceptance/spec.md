# Spec Delta

## Purpose

Separates proposed, accepted and unaccepted architecture, so that proposals can be committed and discussed freely while governing text becomes authoritative only through an explicit, recorded acceptance.

## ADDED Requirements

### Requirement: Computed authority
The authority of an ID SHALL be computed: proposed when it comes from a change overlay; accepted when it is in `openspec/architecture/` and its governing fingerprint matches its acceptance record directly or through editorial entries; unaccepted otherwise. Authority SHALL NOT be read from document metadata.

#### Scenario: Governing text edited directly
- **WHEN** the governing slice of accepted `runstate.publication` is edited in `openspec/architecture/` without an acceptance or editorial entry
- **THEN** `runstate.publication` is reported unaccepted

### Requirement: Overlays
A change SHALL propose new or revised architecture as files under `openspec/changes/<c>/architecture/` at the same relative path and with the same IDs as the accepted text they replace. Each overlay replacing existing text SHALL record a `base` fingerprint covering all of the accepted content it replaces, governing and explanatory.

#### Scenario: Proposal committed for discussion
- **WHEN** an agent commits an overlay for `runstate.publication` in change `c1`
- **THEN** commit and CI checks do not fail because of its governing content being unaccepted

### Requirement: Overlay isolation
Context and review resolved for change `c` SHALL apply only `c`'s overlays on top of accepted architecture. Resolution without a change SHALL use accepted architecture only, with a notice naming changes that propose revisions to the IDs shown. One change's overlays SHALL never be visible in another change's resolution.

#### Scenario: Two changes revise one ID
- **WHEN** changes `c1` and `c2` both overlay `runstate.publication`
- **THEN** context for `c1` shows `c1`'s text, context for `c2` shows `c2`'s text, and context without a change shows the accepted text with a notice naming `c1` and `c2`

### Requirement: Stale overlay base
When the accepted content an overlay replaces no longer matches its `base`, validation SHALL report the overlay as needing a rebase, and `accept` SHALL refuse to promote it until its `base` matches.

#### Scenario: Detail edited after overlay was written
- **WHEN** the explanatory `### Design` text of accepted `runstate.publication` changes after change `c1` wrote its overlay
- **THEN** `c1`'s overlay is reported as needing a rebase and accepting it is refused

#### Scenario: Competing proposal accepted first
- **WHEN** `c2`'s overlay of `runstate.publication` is accepted
- **THEN** `c1`'s overlay of the same ID is reported as needing a rebase

### Requirement: Interactive acceptance
`openspec-arch accept <id>… [--change <c>] --decision <source>` SHALL run only when standard input and output are an interactive terminal; otherwise it SHALL exit non-zero without changes. It SHALL show the governing diff against the accepted text, the decision source and affected consumers, and SHALL proceed only on explicit confirmation.

#### Scenario: Agent shell without a terminal
- **WHEN** `accept` runs with standard input not attached to a terminal
- **THEN** it exits non-zero with a message that acceptance requires an interactive terminal, and nothing changes

#### Scenario: Declined confirmation
- **WHEN** the user answers no at the confirmation prompt
- **THEN** nothing changes

### Requirement: Acceptance safeguard is documented honestly
The tool's documentation and `accept` help text SHALL state that terminal-only acceptance protects against good-faith agent mistakes and is not a security boundary.

#### Scenario: Help text
- **WHEN** a user runs `openspec-arch accept --help`
- **THEN** the output states that the terminal requirement is a workflow safeguard, not a security boundary

### Requirement: Transactional acceptance
Accepting overlays SHALL promote them into `openspec/architecture/`, remove them from the change, validate the result and write acceptance records as one operation. If any step fails, architecture files, overlays and records SHALL be left exactly as before.

#### Scenario: Validation fails after promotion
- **WHEN** promoting an overlay would introduce a duplicate ID
- **THEN** `accept` reports the error and the architecture tree, the overlay and all records are byte-identical to before

### Requirement: Acceptance records
Acceptance SHALL write `openspec/.arch/acceptance/<id>.yaml` holding the accepted fingerprint, normalizer version, decision source, approver, method (`terminal` or `imported-baseline`), time and any provenance. Records SHALL hold the latest acceptance only.

#### Scenario: Accepted section
- **WHEN** `runstate.publication` is accepted with decision `sd-scripts-syv.77`
- **THEN** its acceptance record holds the current governing fingerprint, `decision: sd-scripts-syv.77` and `method: terminal`

### Requirement: Change-scoped reviews carried over
When an overlay is accepted, review records stored in the change for its IDs SHALL move to `openspec/.arch/reviews/` only where their recorded fingerprints match the promoted text; others SHALL be discarded.

#### Scenario: Review made against final overlay text
- **WHEN** a consumer review in change `c1` matches the overlay text that is accepted
- **THEN** after acceptance the review appears in `openspec/.arch/reviews/` and the relationship is current

### Requirement: Editorial entries
`openspec-arch editorial <id> --reason <text>` SHALL append an entry linking the previous accepted or editorial fingerprint to the current one, with reason and author, and SHALL be allowed without a terminal. Editorial entries SHALL NOT update any review record.

#### Scenario: Agent rewords a guarantee
- **WHEN** an agent rewords a governing bullet and records an editorial entry
- **THEN** the ID is reported accepted, its consumers' relationships are suspect, and the review of each shows the editorial reason

### Requirement: Unseen editorial entries are surfaced
Editorial entries SHALL be reported by `prime` and `status` until the maintainer marks them seen through an interactive terminal operation.

#### Scenario: Editorial entry pending
- **WHEN** an agent has recorded an editorial entry that has not been marked seen
- **THEN** `prime` lists it

### Requirement: Archive gate
Before a change is archived, the tool SHALL report every overlay remaining in it, and the archive check SHALL fail until each is accepted, withdrawn with `openspec-arch withdraw --change <c> <id>`, or reconciled.

#### Scenario: Archiving with a pending overlay
- **WHEN** the archive check runs for change `c1` which still has an overlay of `runstate.publication`
- **THEN** the check fails, naming the overlay and the three ways to resolve it
